import {
  Injectable,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service.js';
import { SessionsService } from '../sessions/sessions.service.js';

@Injectable()
export class GroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  async create(sessionId: string, userId: string, name: string) {
    await this.sessions.findOne(sessionId, userId); // throws 403/404 nếu không owner
    return this.prisma.group.create({ data: { name, sessionId } });
  }

  async update(id: string, userId: string, name: string) {
    const group = await this.prisma.group.findUnique({
      where: { id },
      include: { session: true },
    });
    if (!group) throw new NotFoundException('Group not found');
    if (group.session.userId !== userId) throw new ForbiddenException();
    return this.prisma.group.update({ where: { id }, data: { name } });
  }

  async remove(id: string, userId: string) {
    const group = await this.prisma.group.findUnique({
      where: { id },
      include: { session: true },
    });
    if (!group) throw new NotFoundException('Group not found');
    if (group.session.userId !== userId) throw new ForbiddenException();
    await this.prisma.group.delete({ where: { id } });
  }

  async split(groupId: string, userId: string) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
      include: { session: true },
    });
    if (!group) throw new NotFoundException('Group not found');
    if (group.session.userId !== userId) throw new ForbiddenException();

    const rows = await this.prisma.$queryRaw<
      { id: string; title: string; vector: string }[]
    >`SELECT id, title, embedding::text AS vector FROM "Tab" WHERE "groupId" = ${groupId} AND embedding IS NOT NULL`;

    const createdGroups: { id: string }[] = [];
    let mode: 'ai' | 'keyword' = 'keyword';

    if (rows.length >= 2) {
      try {
        const vectors: number[][] = rows.map((r) =>
          JSON.parse(`[${r.vector.replace(/^\[|\]$/g, '')}]`),
        );
        const titles: string[] = rows.map((r) => r.title);

        const aiUrl = this.config.get<string>('AI_SERVICE_URL') ?? 'http://localhost:8000';
        const { data } = await firstValueFrom(
          this.http.post<{ labels: number[]; names: string[] }>(`${aiUrl}/cluster`, {
            vectors,
            titles,
          }),
        );
        if (!Array.isArray(data.labels) || data.labels.length !== rows.length) {
          throw new Error('cluster trả dữ liệu không hợp lệ');
        }
        const distinct = [...new Set(data.labels)];
        const clusterIds = distinct.filter((lb) => lb > 0);
        if (
          clusterIds.length > 0 &&
          (!Array.isArray(data.names) || data.names.length < distinct.length)
        ) {
          throw new Error('cluster trả names không khớp số cụm');
        }

        let seq = (await this.prisma.group.count({
          where: { sessionId: group.sessionId },
        })) ?? 0;
        for (const j of clusterIds) {
          const moved = rows.filter((_, i) => data.labels[i] === j);
          if (moved.length === 0) continue;
          seq += 1;
          const created = await this.prisma.group.create({
            data: { name: data.names?.[j] || `Tach ${seq}`, sessionId: group.sessionId },
          });
          createdGroups.push(created);
          for (const { id } of moved) {
            await this.prisma.tab.update({ where: { id }, data: { groupId: created.id } });
          }
        }
      } catch {
        // ai-service lỗi / dữ liệu không hợp lệ → fallback keyword local
      }
    }

    if (createdGroups.length === 0) {
      const fallback = await this.splitByKeyword(groupId);
      const created = await this.prisma.group.create({
        data: {
          name:
            fallback.groupName ||
            `Tach ${(await this.prisma.group.count({
              where: { sessionId: group.sessionId },
            })) + 1}`,
          sessionId: group.sessionId,
        },
      });
      createdGroups.push(created);
      for (const { id } of fallback.targets) {
        await this.prisma.tab.update({ where: { id }, data: { groupId: created.id } });
      }
    } else {
      mode = 'ai';
    }

    return {
      session: await this.sessions.findOne(group.sessionId, userId),
      mode,
      groupsCreated: createdGroups.length,
    };
  }

  private async splitByKeyword(groupId: string) {
    const tabs = await this.prisma.tab.findMany({
      where: { groupId },
      select: { id: true, title: true },
    });
    if (tabs.length < 2) {
      throw new ConflictException('Không đủ tab để tách (cần ≥ 2)');
    }

    const stop = new Set([
      'the', 'and', 'for', 'with', 'this', 'that', 'from', 'how', 'what', 'why',
      'when', 'where', 'your', 'you', 'our', 'not', 'are', 'was', 'get', 'use',
      'how', 'top', 'guide', 'docs', 'schema',
    ]);
    const freq = new Map<string, number>();
    for (const t of tabs) {
      for (const tok of t.title.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
        if (tok.length >= 3 && !stop.has(tok)) freq.set(tok, (freq.get(tok) ?? 0) + 1);
      }
    }

    let key = '';
    let best = 0;
    for (const [token, count] of freq) {
      if (count > best) {
        best = count;
        key = token;
      }
    }

    let moved: { id: string; title: string }[] = [];
    if (key) {
      moved = tabs.filter((t) => t.title.toLowerCase().includes(key));
    }
    if (moved.length === 0 || moved.length >= tabs.length) {
      moved = tabs.slice(Math.ceil(tabs.length / 2));
      key = '';
    }

    return { targets: moved, groupName: key || null };
  }
}
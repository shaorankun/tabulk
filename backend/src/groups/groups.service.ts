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

    if (rows.length < 2) {
      throw new ConflictException('Không đủ tab có embedding để tách (cần ≥ 2)');
    }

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

    const moveIds = rows.filter((_, i) => data.labels[i] === 1).map((r) => r.id);
    const groupName = data.names[1] || `Tach ${(await this.prisma.group.count({
      where: { sessionId: group.sessionId },
    })) + 1}`;

    const created = await this.prisma.group.create({
      data: { name: groupName, sessionId: group.sessionId },
    });

    for (const id of moveIds) {
      await this.prisma.tab.update({ where: { id }, data: { groupId: created.id } });
    }

    return this.sessions.findOne(group.sessionId, userId);
  }
}
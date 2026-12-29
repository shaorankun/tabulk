import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { Tab } from '@prisma/client';
import { firstValueFrom } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service.js';
import { SessionsService } from '../sessions/sessions.service.js';
import {
  GroupDeletePayload,
  OperationsService,
  TabSnapshot,
} from '../operations/operations.service.js';

@Injectable()
export class GroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly http: HttpService,
    private readonly config: ConfigService,
    private readonly operations: OperationsService,
  ) {}

  async create(sessionId: string, userId: string, name: string) {
    await this.sessions.assertOwner(sessionId, userId); // throws 403/404 if not the owner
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
    await this.prisma.$transaction(async (tx) => {
      const group = await tx.group.findUnique({
        where: { id },
        include: {
          session: true,
          tabs: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] },
        },
      });
      if (!group) throw new NotFoundException('Group not found');
      if (group.session.userId !== userId) throw new ForbiddenException();

      await tx.group.delete({ where: { id } });
      await this.operations.log(tx, {
        userId,
        kind: 'group-delete',
        payload: {
          groupId: group.id,
          sessionId: group.sessionId,
          groupName: group.name,
          groupCreatedAt: group.createdAt.toISOString(),
          tabs: group.tabs.map((t) => this.snapshotTab(t)),
        } satisfies GroupDeletePayload,
      });
    });
  }

  async reorder(id: string, userId: string, tabIds: string[]) {
    await this.prisma.$transaction(async (tx) => {
      const group = await tx.group.findUnique({
        where: { id },
        include: { session: true, tabs: { select: { id: true } } },
      });
      if (!group) throw new NotFoundException('Group not found');
      if (group.session.userId !== userId) throw new ForbiddenException();

      // A permutation of exactly this group's tabs, or nothing at all: a client that
      // saw a stale list must not be able to drop or duplicate a row (TO4).
      const current = group.tabs.map((t) => t.id);
      const unique = new Set(tabIds).size === tabIds.length;
      const belong = tabIds.every((tid) => current.includes(tid));
      if (!unique || !belong || tabIds.length !== current.length) {
        throw new BadRequestException('order-mismatch');
      }

      // updateMany cannot set a different value per row; groups are small (hundreds at
      // worst) and this runs inside one transaction.
      for (let i = 0; i < tabIds.length; i++) {
        await tx.tab.update({ where: { id: tabIds[i] }, data: { position: i } });
      }
    });
  }

  private snapshotTab(t: Tab): TabSnapshot {
    return {
      id: t.id,
      title: t.title,
      url: t.url,
      favIconUrl: t.favIconUrl,
      lastAccessedAt: t.lastAccessedAt ? t.lastAccessedAt.toISOString() : null,
      accessCount: t.accessCount,
      position: t.position,
      createdAt: t.createdAt.toISOString(),
    };
  }

  async split(groupId: string, userId: string) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
      include: { session: true },
    });
    if (!group) throw new NotFoundException('Group not found');
    if (group.session.userId !== userId) throw new ForbiddenException();

    const aiEnabled = this.config.get<string>('AI_ENABLED') !== 'false';
    const aiUrl = this.config.get<string>('AI_SERVICE_URL')?.trim();

    // AI clustering runs OUTSIDE the database transaction (P5-D4).
    type AiCluster = { label: number; rows: { id: string; title: string }[] };
    let aiClusters: AiCluster[] | null = null;
    let names: string[] = [];
    if (aiEnabled && aiUrl) {
      const rows = await this.prisma.$queryRaw<
        { id: string; title: string; vector: string }[]
      >`SELECT id, title, embedding::text AS vector FROM "Tab" WHERE "groupId" = ${groupId} AND embedding IS NOT NULL`;

      if (rows.length >= 2) {
        try {
          const vectors: number[][] = rows.map((r) =>
            JSON.parse(`[${r.vector.replace(/^\[|\]$/g, '')}]`),
          );
          const titles: string[] = rows.map((r) => r.title);

          const internalKey = this.config.get<string>('INTERNAL_API_KEY') ?? '';
          const { data } = await firstValueFrom(
            this.http.post<{ labels: number[]; names: string[] }>(
              `${aiUrl}/cluster`,
              { vectors, titles },
              { headers: { 'x-internal-key': internalKey } },
            ),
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
          aiClusters = clusterIds.map((j) => ({
            label: j,
            rows: rows.filter((_, i) => data.labels[i] === j),
          }));
          names = data.names ?? [];
        } catch {
          aiClusters = null; // ai-service error / invalid payload → keyword fallback
        }
      }
    }

    // Decide the plan first (read-only), then commit it and the log row in one transaction.
    type PlanGroup = { name: string; tabIds: string[] };
    let plan: { mode: 'ai' | 'keyword'; groups: PlanGroup[] };
    let seq =
      (await this.prisma.group.count({
        where: { sessionId: group.sessionId },
      })) ?? 0;

    if (aiClusters && aiClusters.length > 0) {
      plan = {
        mode: 'ai',
        groups: aiClusters.map((c) => {
          seq += 1;
          // ai-service names are indexed by the raw cluster label (names[0]
          // names the untouched cluster), so read names[c.label], not the
          // array position.
          return { name: names[c.label] || `Tach ${seq}`, tabIds: c.rows.map((r) => r.id) };
        }),
      };
    } else {
      // splitByKeyword is read-only and may throw ConflictException (needs ≥ 2 tabs).
      const fallback = await this.splitByKeyword(groupId);
      plan = {
        mode: 'keyword',
        groups: [
          {
            name: fallback.groupName || `Tach ${seq + 1}`,
            tabIds: fallback.targets.map((t) => t.id),
          },
        ],
      };
    }

    const createdGroups: { id: string; name: string }[] = [];
    const tabMoves: { tabId: string; toGroupId: string }[] = [];
    await this.prisma.$transaction(async (tx) => {
      for (const g of plan.groups) {
        const created = await tx.group.create({
          data: { name: g.name, sessionId: group.sessionId },
        });
        createdGroups.push({ id: created.id, name: created.name });
        for (const tabId of g.tabIds) {
          await tx.tab.update({ where: { id: tabId }, data: { groupId: created.id } });
          tabMoves.push({ tabId, toGroupId: created.id });
        }
      }
      await this.operations.log(tx, {
        userId,
        kind: 'split',
        payload: {
          originalGroupId: groupId,
          sessionId: group.sessionId,
          createdGroups,
          tabMoves,
        },
      });
    });

    return {
      session: await this.sessions.findOne(group.sessionId, userId),
      mode: plan.mode,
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
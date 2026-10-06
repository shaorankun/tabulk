import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service.js';
import { SessionsService } from '../sessions/sessions.service.js';

export interface SyncTabInput {
  title: string;
  url: string;
  favIconUrl?: string;
  /** Chrome tab group title. Absent for an ungrouped tab. */
  groupTitle?: string;
  /** ISO timestamp of when Chrome last used the tab. Drives the stale sweep. */
  lastAccessedAt?: string;
}

@Injectable()
export class SyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    @InjectQueue('embed-jobs') private readonly embedQueue: Queue,
  ) {}

  async syncTabs(sessionId: string, userId: string, tabs: SyncTabInput[]) {
    await this.sessions.findOne(sessionId, userId); // 403 if not the owner

    const existingGroups = await this.prisma.group.findMany({
      where: { sessionId },
      include: { tabs: true },
    });
    const existingByUrl = new Map<
      string,
      { id: string; title: string; groupId: string; groupName: string }
    >();
    for (const g of existingGroups) {
      for (const t of g.tabs)
        existingByUrl.set(t.url, { id: t.id, title: t.title, groupId: t.groupId, groupName: g.name });
    }

    const seen = new Set<string>();
    const toAdd = tabs.filter((t) => {
      if (existingByUrl.has(t.url) || seen.has(t.url)) return false;
      seen.add(t.url);
      return true;
    });
    const duplicates = tabs.length - toAdd.length;

    const created: { id: string; title: string; url: string }[] = [];
    const refreshed = tabs.filter((t) => existingByUrl.has(t.url));

    await this.prisma.$transaction(async (tx) => {
      // A group is identified by its name inside one session. Two sessions may
      // each have a "Research"; that is not a collision.
      const cache = new Map<string, { id: string }>(
        existingGroups.map((g) => [g.name, { id: g.id }]),
      );
      const resolveGroup = async (name: string): Promise<{ id: string }> => {
        const hit = cache.get(name);
        if (hit) return hit;
        const found = await tx.group.findFirst({ where: { sessionId, name } });
        const group = found ?? (await tx.group.create({ data: { sessionId, name } }));
        cache.set(name, group);
        return group;
      };

      // A tab whose Chrome group title names a different group has moved in
      // Chrome: file it into the group of that name. No groupTitle is no
      // information, not a move to Synced, so a failed group read never scatters.
      for (const t of refreshed) {
        const saved = existingByUrl.get(t.url)!;
        const target = t.groupTitle;
        if (target && target !== saved.groupName) {
          await tx.tab.update({
            where: { id: saved.id },
            data: { groupId: (await resolveGroup(target)).id },
          });
        }
      }
      // upsert-light: the URL already exists → update title/favIconUrl (do not create a new row)
      for (const t of refreshed) {
        const saved = existingByUrl.get(t.url)!;
        const metadataChanged = saved.title !== t.title || t.favIconUrl !== undefined;
        // Every tab present in the capture counts as one access, even when its
        // title did not change — that is the point of accessCount.
        await tx.tab.update({
          where: { id: saved.id },
          data: {
            ...(metadataChanged ? { title: t.title, favIconUrl: t.favIconUrl ?? null } : {}),
            ...(t.lastAccessedAt ? { lastAccessedAt: new Date(t.lastAccessedAt) } : {}),
            accessCount: { increment: 1 },
          },
        });
      }
      for (const t of toAdd) {
        const group = await resolveGroup(t.groupTitle || 'Synced');
        const tab = await tx.tab.create({
          // Explicit shape, not {...t}: groupTitle is not a column on Tab and
          // Prisma rejects the unknown field.
          data: {
            title: t.title,
            url: t.url,
            favIconUrl: t.favIconUrl ?? null,
            groupId: group.id,
            lastAccessedAt: t.lastAccessedAt ? new Date(t.lastAccessedAt) : null,
            accessCount: 1,
          },
        });
        created.push(tab);
      }
    });
    if (created.length > 0) {
      await Promise.all(
        created.map((t) => this.embedQueue.add('embed', { tabId: t.id, title: t.title, url: t.url })),
      );
    }

    const total = new Set([...existingByUrl.keys(), ...created.map((t) => t.url)]).size;
    return { added: created.length, duplicates, total };
  }
}
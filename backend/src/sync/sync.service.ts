import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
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
  private readonly logger = new Logger(SyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    @InjectQueue('embed-jobs') private readonly embedQueue: Queue,
  ) {}

  async syncTabs(sessionId: string, userId: string, tabs: SyncTabInput[]) {
    await this.sessions.assertOwner(sessionId, userId); // 403 if not the owner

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
      const maxPosition = new Map<string, number>();
      for (const g of existingGroups) {
        for (const t of g.tabs) {
          const cur = maxPosition.get(g.id) ?? -1;
          if (t.position > cur) maxPosition.set(g.id, t.position);
        }
      }
      const nextPosition = (groupId: string): number => {
        const next = (maxPosition.get(groupId) ?? -1) + 1;
        maxPosition.set(groupId, next);
        return next;
      };
      const resolveGroup = async (name: string): Promise<{ id: string }> => {
        const hit = cache.get(name);
        if (hit) return hit;
        const found = await tx.group.findFirst({ where: { sessionId, name } });
        const group = found ?? (await tx.group.create({ data: { sessionId, name } }));
        cache.set(name, group);
        return group;
      };
      const renumber = async (groupId: string) => {
        const rows = await tx.tab.findMany({
          where: { groupId },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true },
        });
        for (let i = 0; i < rows.length; i++) {
          await tx.tab.update({ where: { id: rows[i].id }, data: { position: i } });
        }
        maxPosition.set(groupId, rows.length - 1);
      };

      // A tab whose Chrome group title names a different group has moved in
      // Chrome: file it at the end of that group. No groupTitle is no
      // information, not a move to Synced, so a failed group read never scatters.
      const emptied = new Set<string>();
      for (const t of refreshed) {
        const saved = existingByUrl.get(t.url)!;
        const target = t.groupTitle;
        if (target && target !== saved.groupName) {
          const targetGroup = await resolveGroup(target);
          await tx.tab.update({
            where: { id: saved.id },
            data: { groupId: targetGroup.id, position: nextPosition(targetGroup.id) },
          });
          emptied.add(saved.groupId);
        }
      }
      for (const groupId of emptied) await renumber(groupId);
      // upsert-light: the URL already exists → update title/favIconUrl (do not create a new row)
      for (const t of refreshed) {
        const saved = existingByUrl.get(t.url)!;
        // Position is deliberately untouched (TO3): a manual order survives every capture.
        // Every tab present in the capture counts as one access, even when its
        // title did not change — that is the point of accessCount.
        // Only write favIconUrl when explicitly provided so title-only refreshes never wipe it.
        await tx.tab.update({
          where: { id: saved.id },
          data: {
            ...(saved.title !== t.title ? { title: t.title } : {}),
            ...(t.favIconUrl !== undefined ? { favIconUrl: t.favIconUrl } : {}),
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
            position: nextPosition(group.id),
            lastAccessedAt: t.lastAccessedAt ? new Date(t.lastAccessedAt) : null,
            accessCount: 1,
          },
        });
        created.push(tab);
      }
    });
    if (created.length > 0) {
      try {
        await this.embedQueue.addBulk(
          created.map((t) => ({
            name: 'embed',
            data: { tabId: t.id, title: t.title, url: t.url },
          })),
        );
      } catch (e) {
        this.logger.warn(
          `Failed to enqueue ${created.length} embed job(s) for session ${sessionId}: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }

    const total = new Set([...existingByUrl.keys(), ...created.map((t) => t.url)]).size;
    return { added: created.length, duplicates, total };
  }
}
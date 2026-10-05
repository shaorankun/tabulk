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
    const existingByUrl = new Map<string, { id: string; title: string }>();
    for (const g of existingGroups) {
      for (const t of g.tabs) existingByUrl.set(t.url, { id: t.id, title: t.title });
    }

    const seen = new Set<string>();
    const toAdd = tabs.filter((t) => {
      if (existingByUrl.has(t.url) || seen.has(t.url)) return false;
      seen.add(t.url);
      return true;
    });
    const duplicates = tabs.length - toAdd.length;

    let syncGroup: { id: string } | null = existingGroups.find((g) => g.name === 'Synced') ?? null;
    const created: { id: string; title: string; url: string }[] = [];
    const refreshed = tabs.filter((t) => existingByUrl.has(t.url));

    await this.prisma.$transaction(async (tx) => {
      // upsert-light: the URL already exists → update title/favIconUrl (do not create a new row)
      for (const t of refreshed) {
        const saved = existingByUrl.get(t.url)!;
        if (saved.title !== t.title || t.favIconUrl !== undefined) {
          await tx.tab.update({
            where: { id: saved.id },
            data: { title: t.title, favIconUrl: t.favIconUrl ?? null },
          });
        }
      }
      if (toAdd.length > 0) {
        if (!syncGroup) syncGroup = await tx.group.create({ data: { name: 'Synced', sessionId } });
        for (const t of toAdd) {
          // The wire tab carries groupTitle, which is not a Tab column - so the fields are
          // listed rather than spread, otherwise Prisma rejects the unknown argument.
          const tab = await tx.tab.create({
            data: {
              title: t.title,
              url: t.url,
              favIconUrl: t.favIconUrl ?? null,
              groupId: syncGroup!.id,
            },
          });
          created.push(tab);
        }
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
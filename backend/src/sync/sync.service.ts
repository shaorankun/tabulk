import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service.js';
import { SessionsService } from '../sessions/sessions.service.js';

@Injectable()
export class SyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    @InjectQueue('embed-jobs') private readonly embedQueue: Queue,
  ) {}

  async syncTabs(sessionId: string, userId: string, tabs: { title: string; url: string }[]) {
    await this.sessions.findOne(sessionId, userId); // 403 nếu không owner

    // Transaction: xóa groups/tabs cũ → tạo group Synced → insert tabs mới
    await this.prisma.$transaction(async (tx) => {
      await tx.group.deleteMany({ where: { sessionId } });
      const group = await tx.group.create({ data: { name: 'Synced', sessionId } });
      if (tabs.length > 0) {
        await tx.tab.createMany({
          data: tabs.map((t) => ({ ...t, groupId: group.id })),
        });
      }
    });

    // Sau transaction: push embed job cho toàn bộ tabs mới (fire and forget)
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      include: { groups: { include: { tabs: true } } },
    });
    const newTabs = session!.groups.flatMap((g) => g.tabs);
    await Promise.all(
      newTabs.map((t) => this.embedQueue.add('embed', { tabId: t.id, title: t.title, url: t.url })),
    );

    return { synced: newTabs.length };
  }
}
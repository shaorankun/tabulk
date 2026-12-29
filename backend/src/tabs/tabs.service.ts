import {
  Injectable,
  Logger,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { PrismaService } from '../prisma/prisma.service.js';
import { OperationsService } from '../operations/operations.service.js';

@Injectable()
export class TabsService {
  private readonly logger = new Logger(TabsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('embed-jobs') private readonly embedQueue: Queue,
    private readonly operations: OperationsService,
  ) {}

  async create(groupId: string, userId: string, title: string, url: string) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
      include: { session: true },
    });
    if (!group) throw new NotFoundException('Group not found');
    if (group.session.userId !== userId) throw new ForbiddenException();

    // Append, never insert: creation has no position information, and a concurrent
    // create can therefore land on the same number - the read's createdAt/id tie-break
    // keeps the order total anyway (TO1).
    const last = await this.prisma.tab.aggregate({
      where: { groupId },
      _max: { position: true },
    });
    const tab = await this.prisma.tab.create({
      data: { title, url, groupId, position: (last._max.position ?? -1) + 1 },
    });
    try {
      await this.embedQueue.add('embed', { tabId: tab.id, title, url });
    } catch (e) {
      this.logger.warn(
        `Failed to enqueue embed job for tab ${tab.id}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    return tab;
  }

  async remove(id: string, userId: string, source = 'user') {
    const tab = await this.prisma.tab.findUnique({
      where: { id },
      include: { group: { include: { session: true } } },
    });
    if (!tab) throw new NotFoundException('Tab not found');
    if (tab.group.session.userId !== userId) throw new ForbiddenException();

    if (source === 'cleanup') {
      // Grace-period cleanup removes tabs the user closed in Chrome long ago; no
      // log row, so an undo can never resurrect a tab that is closed in Chrome
      // and create a phantom mismatch between backend state and Chrome (P5-D3).
      await this.prisma.tab.delete({ where: { id } });
      return;
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.tab.delete({ where: { id } });
      await this.operations.log(tx, {
        userId,
        kind: 'tab-delete',
        payload: {
          tabId: tab.id,
          groupId: tab.groupId,
          sessionId: tab.group.sessionId,
          title: tab.title,
          url: tab.url,
          favIconUrl: tab.favIconUrl,
          lastAccessedAt: tab.lastAccessedAt ? tab.lastAccessedAt.toISOString() : null,
          accessCount: tab.accessCount,
          position: tab.position,
        },
      });
    });
  }

  async move(id: string, userId: string, targetGroupId?: string, position?: number) {
    const tab = await this.prisma.tab.findUnique({
      where: { id },
      include: { group: { include: { session: true } } },
    });
    if (!tab) throw new NotFoundException('Tab not found');
    if (tab.group.session.userId !== userId) throw new ForbiddenException();

    const targetId = targetGroupId ?? tab.groupId;
    const target = await this.prisma.group.findUnique({
      where: { id: targetId },
      include: { session: true },
    });
    if (!target) throw new NotFoundException('Group not found');
    if (target.session.userId !== userId) throw new ForbiddenException();
    if (target.sessionId !== tab.group.sessionId) {
      throw new ConflictException('Cannot move tab across sessions');
    }

    return this.prisma.$transaction(async (tx) => {
      const order = [
        { position: 'asc' as const },
        { createdAt: 'asc' as const },
        { id: 'asc' as const },
      ];
      const sourceIds = (
        await tx.tab.findMany({
          where: { groupId: tab.groupId },
          orderBy: order,
          select: { id: true },
        })
      )
        .map((t) => t.id)
        .filter((tid) => tid !== id);
      const targetIds =
        targetId === tab.groupId
          ? [...sourceIds]
          : (
              await tx.tab.findMany({
                where: { groupId: targetId },
                orderBy: order,
                select: { id: true },
              })
            ).map((t) => t.id);

      const at = Math.min(Math.max(position ?? targetIds.length, 0), targetIds.length);
      targetIds.splice(at, 0, id);

      await tx.tab.update({ where: { id }, data: { groupId: targetId } });
      for (let i = 0; i < targetIds.length; i++) {
        await tx.tab.update({ where: { id: targetIds[i] }, data: { position: i } });
      }
      if (targetId !== tab.groupId) {
        for (let i = 0; i < sourceIds.length; i++) {
          await tx.tab.update({ where: { id: sourceIds[i] }, data: { position: i } });
        }
      }
      return tx.tab.findUniqueOrThrow({ where: { id } });
    });
  }
}
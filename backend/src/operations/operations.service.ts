import { Injectable, NotFoundException, ForbiddenException, ConflictException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bullmq';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateOperationDto } from './dto/create-operation.dto.js';

type TabDeletePayload = {
  tabId: string;
  groupId: string | null;
  sessionId: string;
  title: string;
  url: string;
  favIconUrl: string | null;
  lastAccessedAt: string | null;
  accessCount: number | null;
};

type SplitPayload = {
  originalGroupId: string;
  sessionId: string;
  createdGroups: { id: string; name: string }[];
  tabMoves: { tabId: string; toGroupId: string }[];
};

type UndoPayload = {
  targetOperationId: string;
  targetKind: 'tab-delete' | 'split';
  redoPayload: TabDeletePayload | SplitPayload;
};

@Injectable()
export class OperationsService {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('embed-jobs') private readonly embedQueue: Queue,
  ) {}

  async log(tx: Prisma.TransactionClient, data: CreateOperationDto) {
    return tx.operationLog.create({
      data: {
        userId: data.userId,
        kind: data.kind,
        payload: data.payload,
      },
    });
  }

  async findAll(userId: string, limit = 20) {
    // Opportunistic retention (P5-D9): no scheduler, the history poll IS the
    // tick. Fire-and-forget so a slow prune never blocks the listing, and a
    // prune error never fails a read.
    void this.pruneOldOperations().catch(() => {});
    const take = Math.min(Math.max(limit, 1), 100);
    return this.prisma.operationLog.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take,
    });
  }

  async pruneOldOperations(retentionDays = 30) {
    const olderThan = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
    const result = await this.prisma.operationLog.deleteMany({
      where: { createdAt: { lt: olderThan } },
    });
    return result.count;
  }

  async undo(id: string, userId: string) {
    const op = await this.prisma.operationLog.findUnique({ where: { id } });
    if (!op) throw new NotFoundException('Operation not found');
    if (op.userId !== userId) throw new ForbiddenException();

    if (op.kind === 'tab-delete') {
      const payload = op.payload as TabDeletePayload;
      const resolved = await this.resolveTabRestoreTarget(payload); // P5-D8, throws 409

      const result = await this.prisma.$transaction(async (tx) => {
        // Atomic guard (P5-D5): flips undone, and a count of 0 means someone else
        // already undid it → 409 and the whole transaction aborts.
        const guard = await tx.operationLog.updateMany({
          where: { id, undone: false },
          data: { undone: true, undoneAt: new Date() },
        });
        if (guard.count === 0) {
          throw new ConflictException('Operation has already been undone');
        }

        const restoredTab = await tx.tab.create({
          data: {
            id: payload.tabId,
            title: payload.title,
            url: payload.url,
            favIconUrl: payload.favIconUrl ?? null,
            groupId: resolved.targetGroupId,
            lastAccessedAt: payload.lastAccessedAt ? new Date(payload.lastAccessedAt) : null,
            accessCount: payload.accessCount ?? 0,
          },
        });

        const undoOp = await tx.operationLog.create({
          data: {
            userId,
            kind: 'undo',
            payload: this.undoPayload(op.id, op.kind, payload),
          },
        });
        return { restoredTab, undoOp };
      });

      // Fire and forget, after commit — the same pattern as TabsService.create.
      await this.embedQueue.add('embed', {
        tabId: result.restoredTab.id,
        title: result.restoredTab.title,
        url: result.restoredTab.url,
      });

      return {
        ok: true,
        undoneOperationId: id,
        undoOperationId: result.undoOp.id,
        kind: 'tab-delete',
      };
    }

    if (op.kind === 'split') {
      const payload = op.payload as SplitPayload;
      const originalGroup = await this.prisma.group.findUnique({
        where: { id: payload.originalGroupId },
      });
      if (!originalGroup) {
        throw new ConflictException('Cannot undo split: original group was deleted');
      }

      const result = await this.prisma.$transaction(async (tx) => {
        const guard = await tx.operationLog.updateMany({
          where: { id, undone: false },
          data: { undone: true, undoneAt: new Date() },
        });
        if (guard.count === 0) {
          throw new ConflictException('Operation has already been undone');
        }

        for (const move of payload.tabMoves) {
          await tx.tab.updateMany({
            where: { id: move.tabId },
            data: { groupId: payload.originalGroupId },
          });
        }

        // P5-D7: a created group that gained other tabs would be cascade-deleted by
        // group.delete — refuse the undo instead of performing silent data loss.
        for (const created of payload.createdGroups) {
          const stillThere = await tx.tab.count({ where: { groupId: created.id } });
          if (stillThere > 0) {
            throw new ConflictException('Cannot undo split: a created group now contains other tabs');
          }
          await tx.group.delete({ where: { id: created.id } });
        }

        const undoOp = await tx.operationLog.create({
          data: { userId, kind: 'undo', payload: this.undoPayload(op.id, op.kind, payload) },
        });
        return { undoOp };
      });

      return { ok: true, undoneOperationId: id, undoOperationId: result.undoOp.id, kind: 'split' };
    }

    if (op.kind === 'undo') {
      // Redo (P5-D6): an undo row's inverse re-applies the forward mutation of the
      // operation that owns the payload — always available as op.payload.redoPayload.
      const forward = op.payload as UndoPayload;
      const next = await this.prisma.$transaction(async (tx) => {
        const guard = await tx.operationLog.updateMany({
          where: { id, undone: false },
          data: { undone: true, undoneAt: new Date() },
        });
        if (guard.count === 0) {
          throw new ConflictException('Operation has already been undone');
        }

        if (forward.targetKind === 'tab-delete') {
          const p = forward.redoPayload as TabDeletePayload;
          await tx.tab.deleteMany({ where: { id: p.tabId } }); // best-effort: the tab may be gone
        } else if (forward.targetKind === 'split') {
          const p = forward.redoPayload as SplitPayload;
          const originalGroup = await this.prisma.group.findUnique({
            where: { id: p.originalGroupId },
          });
          if (!originalGroup) {
            throw new ConflictException('Cannot undo split: original group was deleted');
          }
          for (const created of p.createdGroups) {
            await tx.group.create({
              data: { id: created.id, name: created.name, sessionId: p.sessionId },
            });
          }
          for (const move of p.tabMoves) {
            await tx.tab.updateMany({ where: { id: move.tabId }, data: { groupId: move.toGroupId } });
          }
        }

        const undoOp = await tx.operationLog.create({
          data: {
            userId,
            kind: 'undo',
            payload: this.undoPayload(op.id, forward.targetKind, forward.redoPayload),
          },
        });
        return { undoOp };
      });

      // The response kind reports the owner kind (tab-delete/split), not 'undo',
      // so the client sees what mutation actually re-ran.
      return { ok: true, undoneOperationId: id, undoOperationId: next.undoOp.id, kind: forward.targetKind };
    }

    throw new NotFoundException(`Operation kind not handled: ${op.kind}`);
  }

  private async resolveTabRestoreTarget(
    payload: TabDeletePayload,
  ): Promise<{ targetGroupId: string }> {
    const group = await this.prisma.group.findUnique({
      where: { id: payload.groupId ?? '' },
      include: { session: true },
    });
    if (group) return { targetGroupId: group.id };

    const session = await this.prisma.session.findUnique({
      where: { id: payload.sessionId },
      include: { groups: true },
    });
    if (!session) {
      throw new ConflictException('Cannot restore tab: parent session was deleted');
    }
    if (session.groups.length === 0) {
      const newGroup = await this.prisma.group.create({
        data: { name: 'Restored', sessionId: session.id },
      });
      return { targetGroupId: newGroup.id };
    }
    return { targetGroupId: session.groups[0].id };
  }

  // Every undo row carries the OWNER operation's forward payload (P5-D6) so the
  // toggle rule holds at any chain depth: undoing an 'undo' row re-applies it forward.
  private undoPayload(targetOperationId: string, targetKind: string, forwardPayload: Prisma.JsonValue) {
    return {
      targetOperationId,
      targetKind,
      redoPayload: forwardPayload,
    };
  }
}
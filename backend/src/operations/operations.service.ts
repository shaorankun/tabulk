import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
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
  position?: number;
};

export type TabSnapshot = {
  id: string;
  title: string;
  url: string;
  favIconUrl: string | null;
  lastAccessedAt: string | null;
  accessCount: number;
  createdAt: string;
  position?: number;
};

export type GroupDeletePayload = {
  groupId: string;
  sessionId: string;
  groupName: string;
  groupCreatedAt: string;
  tabs: TabSnapshot[];
};

export type SessionDeletePayload = {
  sessionId: string;
  sessionName: string;
  sessionCreatedAt: string;
  groups: { id: string; name: string; createdAt: string; tabs: TabSnapshot[] }[];
};

type SplitPayload = {
  originalGroupId: string;
  sessionId: string;
  createdGroups: { id: string; name: string }[];
  tabMoves: { tabId: string; toGroupId: string }[];
};

type UndoPayload = {
  targetOperationId: string;
  targetKind: 'tab-delete' | 'split' | 'group-delete' | 'session-delete';
  redoPayload: TabDeletePayload | SplitPayload | GroupDeletePayload | SessionDeletePayload;
  direction: 'forward' | 'inverse';
};

@Injectable()
export class OperationsService {
  private readonly logger = new Logger(OperationsService.name);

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

    if (
      op.kind === 'tab-delete' ||
      op.kind === 'split' ||
      op.kind === 'group-delete' ||
      op.kind === 'session-delete'
    ) {
      // A forward row is undone by applying the inverse of the mutation it owns.
      return this.applyInverse(op.id, op.kind, op.payload, userId);
    }

    // An undo row is undone by applying the OPPOSITE of the direction it recorded
    // (P5-D6): an 'inverse' row (the state after an undo) re-applies forward, a
    // 'forward' row (the state after a redo) re-inverts. The direction therefore
    // alternates I, F, I, F at any chain depth, and the row written below records
    // the opposite direction for the next toggle.
    const forward = op.payload as UndoPayload;
    return forward.direction === 'inverse'
      ? this.applyForward(op.id, forward.targetKind, forward.redoPayload, userId)
      : this.applyInverse(op.id, forward.targetKind, forward.redoPayload, userId);
  }

  // Applies the INVERSE of the owner mutation: tab-delete restores the tab, split
  // moves the tabs back into the original group and deletes the created groups.
  // Logs the undo row with direction 'inverse' (P5-D6).
  private async applyInverse(
    id: string,
    kind: 'tab-delete' | 'split' | 'group-delete' | 'session-delete',
    payload: Prisma.JsonValue,
    userId: string,
  ) {
    if (kind === 'tab-delete') {
      const p = payload as TabDeletePayload;
      // Resolve the restore target on the read-only path first (P5-D8, throws 409
      // for a deleted session). Any group it needs to create is created INSIDE the
      // tx below, so a 409 or a failed tx never leaves an orphaned `Restored` group.
      const resolved = await this.resolveTabRestoreTarget(p);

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

        const targetGroupId =
          'restoredSessionId' in resolved
            ? (
                await tx.group.create({
                  data: { name: 'Restored', sessionId: resolved.restoredSessionId },
                })
              ).id
            : resolved.targetGroupId;

        const restoredTab = await tx.tab.create({
          data: {
            id: p.tabId,
            title: p.title,
            url: p.url,
            favIconUrl: p.favIconUrl ?? null,
            groupId: targetGroupId,
            lastAccessedAt: p.lastAccessedAt ? new Date(p.lastAccessedAt) : null,
            accessCount: p.accessCount ?? 0,
            position: p.position ?? 0,
          },
        });

        const order = [
          { position: 'asc' as const },
          { createdAt: 'asc' as const },
          { id: 'asc' as const },
        ];
        // Positions are stored values and may have holes (a split or an earlier delete leaves
        // them sparse), while this list is compacted - so the insert index counts the rows that
        // sort before the recorded position instead of using that position as an index.
        const siblings = await tx.tab.findMany({
          where: { groupId: targetGroupId, id: { not: p.tabId } },
          orderBy: order,
          select: { id: true, position: true },
        });
        const at = siblings.filter((r) => r.position < (p.position ?? 0)).length;
        const ordered = siblings.map((r) => r.id);
        ordered.splice(at, 0, p.tabId);
        for (let i = 0; i < ordered.length; i++) {
          await tx.tab.update({ where: { id: ordered[i] }, data: { position: i } });
        }

        const undoOp = await tx.operationLog.create({
          data: { userId, kind: 'undo', payload: this.undoPayload(id, kind, payload, 'inverse') },
        });
        return { restoredTab, undoOp };
      });

      // Fire and forget, after commit — the same pattern as TabsService.create.
      try {
        await this.embedQueue.add('embed', {
          tabId: result.restoredTab.id,
          title: result.restoredTab.title,
          url: result.restoredTab.url,
        });
      } catch (e) {
        this.logger.warn(
          `Failed to enqueue embed job for restored tab ${result.restoredTab.id}: ${e instanceof Error ? e.message : String(e)}`,
        );
      }

      return { ok: true, undoneOperationId: id, undoOperationId: result.undoOp.id, kind: 'tab-delete' };
    }

    if (kind === 'group-delete') {
      const p = payload as GroupDeletePayload;
      // Pre-transaction parent check (P5g-D4): restoring into a deleted session
      // would violate the FK, so refuse before any write happens. Mirrors the
      // tab-delete "parent session was deleted" 409 (P5-D8).
      const session = await this.prisma.session.findUnique({ where: { id: p.sessionId } });
      if (!session) {
        throw new ConflictException('Cannot restore group: its session no longer exists');
      }

      const { undoOp } = await this.prisma.$transaction(async (tx) => {
        const guard = await tx.operationLog.updateMany({
          where: { id, undone: false },
          data: { undone: true, undoneAt: new Date() },
        });
        if (guard.count === 0) {
          throw new ConflictException('Operation has already been undone');
        }

        await tx.group.create({
          data: {
            id: p.groupId,
            name: p.groupName,
            sessionId: p.sessionId,
            createdAt: new Date(p.groupCreatedAt),
          },
        });
        for (const [i, t] of p.tabs.entries()) {
          await tx.tab.create({ data: this.tabCreateData(t, p.groupId, i) });
        }

        return {
          undoOp: await tx.operationLog.create({
            data: { userId, kind: 'undo', payload: this.undoPayload(id, kind, payload, 'inverse') },
          }),
        };
      });

      // Fire and forget, after commit — one embed job per restored tab (P5g-D5).
      await this.enqueueEmbeds(p.tabs);

      return { ok: true, undoneOperationId: id, undoOperationId: undoOp.id, kind: 'group-delete' };
    }

    if (kind === 'session-delete') {
      const p = payload as SessionDeletePayload;
      // No parent check (P5g-D4): a session's parent is the User, and the log row
      // cascades away with a deleted user, so the owner always exists here.
      const { undoOp } = await this.prisma.$transaction(async (tx) => {
        const guard = await tx.operationLog.updateMany({
          where: { id, undone: false },
          data: { undone: true, undoneAt: new Date() },
        });
        if (guard.count === 0) {
          throw new ConflictException('Operation has already been undone');
        }

        // Insertion order matters: session, then each group, then each group's tabs.
        await tx.session.create({
          data: {
            id: p.sessionId,
            name: p.sessionName,
            userId,
            createdAt: new Date(p.sessionCreatedAt),
          },
        });
        for (const g of p.groups) {
          await tx.group.create({
            data: {
              id: g.id,
              name: g.name,
              sessionId: p.sessionId,
              createdAt: new Date(g.createdAt),
            },
          });
          for (const [i, t] of g.tabs.entries()) {
            await tx.tab.create({ data: this.tabCreateData(t, g.id, i) });
          }
        }

        return {
          undoOp: await tx.operationLog.create({
            data: { userId, kind: 'undo', payload: this.undoPayload(id, kind, payload, 'inverse') },
          }),
        };
      });

      await this.enqueueEmbeds(p.groups.flatMap((g) => g.tabs));

      return { ok: true, undoneOperationId: id, undoOperationId: undoOp.id, kind: 'session-delete' };
    }

    const p = payload as SplitPayload;
    const result = await this.prisma.$transaction(async (tx) => {
      const guard = await tx.operationLog.updateMany({
        where: { id, undone: false },
        data: { undone: true, undoneAt: new Date() },
      });
      if (guard.count === 0) {
        throw new ConflictException('Operation has already been undone');
      }

      // The original-group check runs INSIDE the tx via the tx client, so there is
      // no window between the read and the foreign-key writes (P5-D8).
      const originalGroup = await tx.group.findUnique({ where: { id: p.originalGroupId } });
      if (!originalGroup) {
        throw new ConflictException('Cannot undo split: original group was deleted');
      }

      for (const move of p.tabMoves) {
        await tx.tab.updateMany({ where: { id: move.tabId }, data: { groupId: p.originalGroupId } });
      }

      // P5-D7: a created group that gained other tabs would be cascade-deleted by
      // group.delete — refuse the undo instead of performing silent data loss.
      for (const created of p.createdGroups) {
        const stillThere = await tx.tab.count({ where: { groupId: created.id } });
        if (stillThere > 0) {
          throw new ConflictException('Cannot undo split: a created group now contains other tabs');
        }
        await tx.group.deleteMany({ where: { id: created.id } });
      }

      const undoOp = await tx.operationLog.create({
        data: { userId, kind: 'undo', payload: this.undoPayload(id, kind, payload, 'inverse') },
      });
      return { undoOp };
    });

    return { ok: true, undoneOperationId: id, undoOperationId: result.undoOp.id, kind: 'split' };
  }

  // Applies the FORWARD mutation again (redo, P5-D6): a deleted tab is removed
  // again (best-effort), a split re-creates its groups and re-applies the moves.
  // Logs the undo row with direction 'forward'.
  private async applyForward(
    id: string,
    kind: 'tab-delete' | 'split' | 'group-delete' | 'session-delete',
    payload: Prisma.JsonValue,
    userId: string,
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const guard = await tx.operationLog.updateMany({
        where: { id, undone: false },
        data: { undone: true, undoneAt: new Date() },
      });
      if (guard.count === 0) {
        throw new ConflictException('Operation has already been undone');
      }

      if (kind === 'tab-delete') {
        const p = payload as TabDeletePayload;
        await tx.tab.deleteMany({ where: { id: p.tabId } }); // best-effort: the tab may be gone
      } else if (kind === 'group-delete') {
        // Best-effort cascade re-delete (P5g-D6): the group may already be gone.
        const p = payload as GroupDeletePayload;
        await tx.group.deleteMany({ where: { id: p.groupId } });
      } else if (kind === 'session-delete') {
        // Best-effort cascade re-delete (P5g-D6): the session may already be gone.
        const p = payload as SessionDeletePayload;
        await tx.session.deleteMany({ where: { id: p.sessionId } });
      } else {
        const p = payload as SplitPayload;
        const originalGroup = await tx.group.findUnique({ where: { id: p.originalGroupId } });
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
          payload: this.undoPayload(id, kind, payload, 'forward'),
        },
      });
      return { undoOp };
    });

    // The response kind reports the owner kind (tab-delete/split), not 'undo',
    // so the client sees what mutation actually re-ran.
    return { ok: true, undoneOperationId: id, undoOperationId: result.undoOp.id, kind };
  }

  // Maps a snapshot tab to the create data used by the group/session restore
  // branches. The id and createdAt are preserved (P5g-D3/D7).
  private tabCreateData(t: TabSnapshot, groupId: string, position: number) {
    return {
      id: t.id,
      title: t.title,
      url: t.url,
      favIconUrl: t.favIconUrl,
      groupId,
      position,
      lastAccessedAt: t.lastAccessedAt ? new Date(t.lastAccessedAt) : null,
      accessCount: t.accessCount,
      createdAt: new Date(t.createdAt),
    };
  }

  // Re-enqueues embedding for restored tabs after commit, since the vectors were
  // lost with the cascade. Bulk because a restored group/session can carry many
  // tabs (P5g-D5).
  private async enqueueEmbeds(tabs: TabSnapshot[]) {
    if (tabs.length === 0) return;
    try {
      await this.embedQueue.addBulk(
        tabs.map((t) => ({ name: 'embed', data: { tabId: t.id, title: t.title, url: t.url } })),
      );
    } catch (e) {
      this.logger.warn(
        `Failed to enqueue ${tabs.length} embed job(s) during undo: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  private async resolveTabRestoreTarget(
    payload: TabDeletePayload,
  ): Promise<{ targetGroupId: string } | { restoredSessionId: string }> {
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
      // The `Restored` group is created INSIDE the caller's transaction (after the
      // guard), so a 409 or a failed inverse can never leave an orphaned group.
      return { restoredSessionId: session.id };
    }
    return { targetGroupId: session.groups[0].id };
  }

  // Every undo row carries the OWNER operation's forward payload plus the
  // direction it applies (P5-D6), so the toggle rule holds at any chain depth:
  // undoing the row applies the opposite direction.
  private undoPayload(
    targetOperationId: string,
    targetKind: string,
    forwardPayload: Prisma.JsonValue,
    direction: 'forward' | 'inverse',
  ) {
    return {
      targetOperationId,
      targetKind,
      redoPayload: forwardPayload,
      direction,
    };
  }
}
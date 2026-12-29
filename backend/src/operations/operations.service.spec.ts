import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bull';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { OperationsService } from './operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

describe('OperationsService', () => {
  let service: OperationsService;

  const mockTx = {
    operationLog: { create: vi.fn(), updateMany: vi.fn() },
    tab: {
      create: vi.fn(),
      updateMany: vi.fn(),
      count: vi.fn(),
      deleteMany: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
    },
    group: { create: vi.fn(), delete: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
    session: { create: vi.fn(), deleteMany: vi.fn() },
  };

  const mockPrisma = {
    operationLog: {
      create: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    group: { findUnique: vi.fn(), create: vi.fn() },
    session: { findUnique: vi.fn() },
    tab: { create: vi.fn() },
    $transaction: vi.fn().mockImplementation(
      async (cb: (tx: typeof mockTx) => Promise<unknown>) => cb(mockTx),
    ),
  };

  const embedQueue = { add: vi.fn(), addBulk: vi.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OperationsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: getQueueToken('embed-jobs'), useValue: embedQueue },
      ],
    }).compile();
    service = module.get(OperationsService);
    vi.clearAllMocks();
  });

  describe('log', () => {
    it('creates an OperationLog entry using the provided transaction client', async () => {
      const mockTx = {
        operationLog: {
          create: vi.fn().mockResolvedValue({ id: 'op1', kind: 'tab-delete' }),
        },
      } as any;

      const result = await service.log(mockTx, {
        userId: 'u1',
        kind: 'tab-delete',
        payload: { tabId: 't1' },
      });

      expect(mockTx.operationLog.create).toHaveBeenCalledWith({
        data: { userId: 'u1', kind: 'tab-delete', payload: { tabId: 't1' } },
      });
      expect(result.id).toBe('op1');
    });
  });

  describe('findAll', () => {
    it('returns operations for the user sorted by createdAt DESC with the limit clamp', async () => {
      const rows = [{ id: 'op2', kind: 'tab-delete' }, { id: 'op1', kind: 'split' }];
      mockPrisma.operationLog.findMany.mockResolvedValue(rows);

      await expect(service.findAll('u1')).resolves.toEqual(rows);
      expect(mockPrisma.operationLog.findMany).toHaveBeenCalledWith({
        where: { userId: 'u1' },
        orderBy: { createdAt: 'desc' },
        take: 20,
      });

      await service.findAll('u1', 500);
      expect(mockPrisma.operationLog.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ take: 100 }),
      );

      await service.findAll('u1', 0);
      expect(mockPrisma.operationLog.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ take: 1 }),
      );
    });

    it('isolates by userId', async () => {
      mockPrisma.operationLog.findMany.mockResolvedValue([]);

      await service.findAll('someone-else');

      expect(mockPrisma.operationLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { userId: 'someone-else' } }),
      );
    });

    it('fires the opportunistic prune and swallows its rejection', async () => {
      mockPrisma.operationLog.deleteMany.mockRejectedValueOnce(new Error('prune boom'));
      mockPrisma.operationLog.findMany.mockResolvedValue([]);

      await expect(service.findAll('u1')).resolves.toEqual([]);
      expect(mockPrisma.operationLog.deleteMany).toHaveBeenCalledWith({
        where: { createdAt: { lt: expect.any(Date) } },
      });
    });
  });

  describe('pruneOldOperations', () => {
    it('deletes entries older than the retention period and returns the deleted count', async () => {
      mockPrisma.operationLog.deleteMany.mockResolvedValue({ count: 7 });

      const result = await service.pruneOldOperations(7);

      expect(mockPrisma.operationLog.deleteMany).toHaveBeenCalledWith({
        where: { createdAt: { lt: expect.any(Date) } },
      });
      expect(result).toBe(7);
    });
  });

  describe('undo', () => {
    const op = {
      id: 'op-del-1',
      userId: 'u1',
      kind: 'tab-delete',
      undone: false,
      undoneAt: null as Date | null,
      createdAt: new Date(),
      payload: {
        tabId: 't1',
        groupId: 'g1',
        sessionId: 's1',
        title: 'Prisma schema',
        url: 'https://example.com/schema',
        favIconUrl: 'https://example.com/fav.png',
        lastAccessedAt: '2026-10-01T00:00:00.000Z',
        accessCount: 4,
      },
    };

    beforeEach(() => {
      mockPrisma.operationLog.findUnique.mockResolvedValue(op as any);
      mockPrisma.group.findUnique.mockResolvedValue({ id: 'g1', session: { id: 's1', userId: 'u1' } });
      mockTx.operationLog.updateMany.mockResolvedValue({ count: 1 });
      mockTx.tab.create.mockResolvedValue({
        id: 't1',
        title: 'Prisma schema',
        url: 'https://example.com/schema',
      });
      mockTx.operationLog.create.mockResolvedValue({ id: 'op-undo-1', kind: 'undo' });
    });

    it('undo throws 404 when the operation does not exist', async () => {
      mockPrisma.operationLog.findUnique.mockResolvedValue(null);

      await expect(service.undo('op-del-1', 'u1')).rejects.toMatchObject({ status: 404 });
    });

    it('undo throws 403 when the operation belongs to another user', async () => {
      mockPrisma.operationLog.findUnique.mockResolvedValue({ ...op, userId: 'other' } as any);

      await expect(service.undo('op-del-1', 'u1')).rejects.toMatchObject({ status: 403 });
    });

    it('undo throws 409 when the guard updateMany returns count 0 (already undone)', async () => {
      mockTx.operationLog.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.undo('op-del-1', 'u1')).rejects.toMatchObject({ status: 409 });
      expect(embedQueue.add).not.toHaveBeenCalled();
    });

    it('undo restores the tab with the full payload into the original group and marks it undone', async () => {
      const result = await service.undo('op-del-1', 'u1');

      expect(mockTx.operationLog.updateMany).toHaveBeenCalledWith({
        where: { id: 'op-del-1', undone: false },
        data: { undone: true, undoneAt: expect.any(Date) },
      });
      expect(mockTx.tab.create).toHaveBeenCalledWith({
        data: {
          id: 't1',
          title: 'Prisma schema',
          url: 'https://example.com/schema',
          favIconUrl: 'https://example.com/fav.png',
          groupId: 'g1',
          lastAccessedAt: new Date('2026-10-01T00:00:00.000Z'),
          accessCount: 4,
          position: 0,
        },
      });
      expect(result).toMatchObject({
        ok: true,
        undoneOperationId: 'op-del-1',
        undoOperationId: 'op-undo-1',
        kind: 'tab-delete',
      });
    });

    it('undo splices the tab back by its stored position, not by a compacted index', async () => {
      // A split/delete sequence leaves holes in the stored positions, so the list the inverse
      // reads is shorter than the positions suggest. C sat at 2 between B(1) and D(3).
      mockPrisma.operationLog.findUnique.mockResolvedValue({
        ...op,
        payload: { ...op.payload, position: 2 },
      } as any);
      mockTx.tab.findMany.mockResolvedValue([
        { id: 'b', position: 1 },
        { id: 'd', position: 3 },
      ]);

      await service.undo('op-del-1', 'u1');

      expect(mockTx.tab.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ select: { id: true, position: true } }),
      );
      expect(mockTx.tab.update).toHaveBeenCalledTimes(3);
      expect(mockTx.tab.update).toHaveBeenNthCalledWith(1, {
        where: { id: 'b' },
        data: { position: 0 },
      });
      expect(mockTx.tab.update).toHaveBeenNthCalledWith(2, {
        where: { id: 't1' },
        data: { position: 1 },
      });
      expect(mockTx.tab.update).toHaveBeenNthCalledWith(3, {
        where: { id: 'd' },
        data: { position: 2 },
      });
    });

    it('undo falls back to the first session group when the original group is gone', async () => {
      mockPrisma.group.findUnique.mockResolvedValue(null);
      mockPrisma.session.findUnique.mockResolvedValue({ id: 's1', groups: [{ id: 'g2', name: 'G2' }] });

      await service.undo('op-del-1', 'u1');

      expect(mockTx.tab.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ groupId: 'g2' }) }),
      );
    });

    it('undo creates a Restored group when the session has no groups', async () => {
      mockPrisma.group.findUnique.mockResolvedValue(null);
      mockPrisma.session.findUnique.mockResolvedValue({ id: 's1', groups: [] });
      mockTx.group.create.mockResolvedValue({ id: 'g-r', name: 'Restored', sessionId: 's1' });

      await service.undo('op-del-1', 'u1');

      // The `Restored` group is created INSIDE the transaction (after the guard),
      // not on the read-only resolve path (review: Important, orphaned group).
      expect(mockTx.group.create).toHaveBeenCalledWith({
        data: { name: 'Restored', sessionId: 's1' },
      });
      expect(mockTx.tab.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ groupId: 'g-r' }) }),
      );
    });

    it('undo throws 409 when the parent session was deleted', async () => {
      mockPrisma.group.findUnique.mockResolvedValue(null);
      mockPrisma.session.findUnique.mockResolvedValue(null);

      await expect(service.undo('op-del-1', 'u1')).rejects.toMatchObject({ status: 409 });
    });

    it('undo logs an undo row whose redoPayload is the forward payload and direction inverse', async () => {
      await service.undo('op-del-1', 'u1');

      expect(mockTx.operationLog.create).toHaveBeenCalledWith({
        data: {
          userId: 'u1',
          kind: 'undo',
          payload: {
            targetOperationId: 'op-del-1',
            targetKind: 'tab-delete',
            redoPayload: op.payload,
            direction: 'inverse',
          },
        },
      });
    });

    it('undo(undo row direction forward) restores the tab again and logs the next undo row as inverse', async () => {
      mockPrisma.operationLog.findUnique.mockResolvedValue({
        ...op,
        id: 'op-undo-2',
        kind: 'undo',
        payload: {
          targetOperationId: 'op-undo-1',
          targetKind: 'tab-delete',
          redoPayload: op.payload,
          direction: 'forward',
        },
      } as any);

      const result = await service.undo('op-undo-2', 'u1');

      // Depth 3: a 'forward' undo row must INVERT — restore the tab again — not
      // re-apply a forward mutation (review: Critical, the toggle only worked at
      // depth 1). A delete would show up as deleteMany being called.
      expect(mockTx.tab.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ id: 't1', groupId: 'g1', title: 'Prisma schema' }),
      });
      expect(mockTx.tab.deleteMany).not.toHaveBeenCalled();
      expect(mockTx.operationLog.create).toHaveBeenCalledWith({
        data: {
          userId: 'u1',
          kind: 'undo',
          payload: {
            targetOperationId: 'op-undo-2',
            targetKind: 'tab-delete',
            redoPayload: op.payload,
            direction: 'inverse',
          },
        },
      });
      expect(result).toMatchObject({ ok: true, kind: 'tab-delete' });
    });

    it('undo re-enqueues the embed job after the transaction committed', async () => {
      await service.undo('op-del-1', 'u1');

      expect(embedQueue.add).toHaveBeenCalledWith('embed', {
        tabId: 't1',
        title: 'Prisma schema',
        url: 'https://example.com/schema',
      });
    });

    it('undo(tab-delete) still succeeds when embedQueue.add rejects', async () => {
      embedQueue.add.mockRejectedValueOnce(new Error('Redis down'));
      await expect(service.undo('op-del-1', 'u1')).resolves.toMatchObject({
        ok: true,
        kind: 'tab-delete',
      });
    });
  });

  describe('undo split & redo', () => {
    const splitPayload = {
      originalGroupId: 'g1',
      sessionId: 's1',
      createdGroups: [
        { id: 'g2', name: 'react' },
        { id: 'g3', name: 'vue' },
      ],
      tabMoves: [
        { tabId: 't3', toGroupId: 'g2' },
        { tabId: 't4', toGroupId: 'g2' },
        { tabId: 't5', toGroupId: 'g3' },
        { tabId: 't6', toGroupId: 'g3' },
      ],
    };
    const splitOp = {
      id: 'op-split-1',
      userId: 'u1',
      kind: 'split',
      undone: false,
      undoneAt: null as Date | null,
      createdAt: new Date(),
      payload: splitPayload,
    };

    beforeEach(() => {
      mockPrisma.operationLog.findUnique.mockResolvedValue(splitOp as any);
      mockTx.group.findUnique.mockResolvedValue({ id: 'g1' });
      mockTx.operationLog.updateMany.mockResolvedValue({ count: 1 });
      mockTx.tab.count.mockResolvedValue(0);
      mockTx.group.deleteMany.mockResolvedValue({ count: 1 });
      mockTx.operationLog.create.mockResolvedValue({ id: 'op-undo-2', kind: 'undo' });
    });

    it('undo(split) moves tabs back to originalGroupId and deletes the created groups', async () => {
      const result = await service.undo('op-split-1', 'u1');

      expect(mockTx.operationLog.updateMany).toHaveBeenCalledWith({
        where: { id: 'op-split-1', undone: false },
        data: { undone: true, undoneAt: expect.any(Date) },
      });
      expect(mockTx.tab.updateMany).toHaveBeenCalledWith({
        where: { id: 't3' },
        data: { groupId: 'g1' },
      });
      expect(mockTx.tab.updateMany).toHaveBeenCalledWith({
        where: { id: 't6' },
        data: { groupId: 'g1' },
      });
      expect(mockTx.tab.count).toHaveBeenCalledWith({ where: { groupId: 'g2' } });
      expect(mockTx.tab.count).toHaveBeenCalledWith({ where: { groupId: 'g3' } });
      expect(mockTx.group.deleteMany).toHaveBeenCalledWith({ where: { id: 'g2' } });
      expect(mockTx.group.deleteMany).toHaveBeenCalledWith({ where: { id: 'g3' } });
      expect(result).toMatchObject({
        ok: true,
        undoneOperationId: 'op-split-1',
        undoOperationId: 'op-undo-2',
        kind: 'split',
      });
    });

    it('undo(split) throws 409 when the original group was deleted', async () => {
      mockTx.group.findUnique.mockResolvedValue(null);

      // The original-group check now runs INSIDE the tx (after the guard) so no
      // window remains between the read and the foreign-key writes.
      await expect(service.undo('op-split-1', 'u1')).rejects.toMatchObject({ status: 409 });
      expect(mockTx.operationLog.updateMany).toHaveBeenCalled();
      expect(mockTx.tab.updateMany).not.toHaveBeenCalled();
      expect(mockTx.group.deleteMany).not.toHaveBeenCalled();
    });

    it('undo(split) throws 409 when a created group gained other tabs, and deletes nothing', async () => {
      mockTx.tab.count.mockResolvedValueOnce(2);

      await expect(service.undo('op-split-1', 'u1')).rejects.toMatchObject({ status: 409 });
      expect(mockTx.group.deleteMany).not.toHaveBeenCalled();
    });

    it('undo(split) succeeds when a created group was already deleted', async () => {
      mockTx.group.deleteMany.mockResolvedValue({ count: 0 });
      await expect(service.undo('op-split-1', 'u1')).resolves.toMatchObject({
        ok: true,
        kind: 'split',
      });
    });

    it('undo(undo of split) recreates the created groups with their ids and names, then re-applies the moves', async () => {
      mockTx.group.create
        .mockResolvedValueOnce({ id: 'g2', name: 'react' })
        .mockResolvedValueOnce({ id: 'g3', name: 'vue' });
      mockPrisma.operationLog.findUnique.mockResolvedValue({
        ...splitOp,
        id: 'op-undo-2',
        kind: 'undo',
        payload: {
          targetOperationId: 'op-split-1',
          targetKind: 'split',
          redoPayload: splitPayload,
          direction: 'inverse',
        },
      } as any);

      const result = await service.undo('op-undo-2', 'u1');

      expect(mockTx.group.create).toHaveBeenCalledWith({
        data: { id: 'g2', name: 'react', sessionId: 's1' },
      });
      expect(mockTx.group.create).toHaveBeenCalledWith({
        data: { id: 'g3', name: 'vue', sessionId: 's1' },
      });
      expect(mockTx.tab.updateMany).toHaveBeenCalledWith({
        where: { id: 't4' },
        data: { groupId: 'g2' },
      });
      expect(mockTx.tab.updateMany).toHaveBeenCalledWith({
        where: { id: 't6' },
        data: { groupId: 'g3' },
      });
      // The redo row's own undo row records the opposite direction for the next toggle.
      expect(mockTx.operationLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          kind: 'undo',
          payload: expect.objectContaining({ direction: 'forward' }),
        }),
      });
      expect(result).toMatchObject({
        ok: true,
        undoneOperationId: 'op-undo-2',
        undoOperationId: 'op-undo-2',
        kind: 'split',
      });
    });

    it('undo(undo of tab-delete) deletes the restored tab again and logs another undo row', async () => {
      mockTx.tab.deleteMany.mockResolvedValue({ count: 1 });
      mockPrisma.operationLog.findUnique.mockResolvedValue({
        id: 'op-undo-1',
        userId: 'u1',
        kind: 'undo',
        undone: false,
        undoneAt: null,
        createdAt: new Date(),
        payload: {
          targetOperationId: 'op-del-1',
          targetKind: 'tab-delete',
          redoPayload: {
            tabId: 't1',
            groupId: 'g1',
            sessionId: 's1',
            title: 'Prisma schema',
            url: 'https://example.com/schema',
            favIconUrl: 'https://example.com/fav.png',
            lastAccessedAt: '2026-10-01T00:00:00.000Z',
            accessCount: 4,
          },
          direction: 'inverse',
        },
      } as any);

      const result = await service.undo('op-undo-1', 'u1');

      expect(mockTx.tab.deleteMany).toHaveBeenCalledWith({ where: { id: 't1' } });
      expect(mockTx.operationLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          kind: 'undo',
          payload: expect.objectContaining({ direction: 'forward' }),
        }),
      });
      expect(result).toMatchObject({
        ok: true,
        undoneOperationId: 'op-undo-1',
        kind: 'tab-delete',
      });
    });

    it('undo(undo row direction forward of a split) inverts again at depth 3 without re-running the forward mutation', async () => {
      mockTx.tab.count.mockResolvedValue(0);
      mockPrisma.operationLog.findUnique.mockResolvedValue({
        ...splitOp,
        id: 'op-undo-3',
        kind: 'undo',
        payload: {
          targetOperationId: 'op-undo-2',
          targetKind: 'split',
          redoPayload: splitPayload,
          direction: 'forward',
        },
      } as any);

      const result = await service.undo('op-undo-3', 'u1');

      // Depth 3: a 'forward' undo row must INVERT — move the tabs back and delete
      // the created groups — never re-run the forward `group.create` for ids that
      // already exist again (review: Critical, that path 500'd with P2002).
      expect(mockTx.group.deleteMany).toHaveBeenCalledWith({ where: { id: 'g2' } });
      expect(mockTx.group.deleteMany).toHaveBeenCalledWith({ where: { id: 'g3' } });
      expect(mockTx.group.create).not.toHaveBeenCalled();
      expect(mockTx.tab.updateMany).toHaveBeenCalledWith({
        where: { id: 't3' },
        data: { groupId: 'g1' },
      });
      expect(mockTx.operationLog.create).toHaveBeenCalledWith({
        data: {
          userId: 'u1',
          kind: 'undo',
          payload: {
            targetOperationId: 'op-undo-3',
            targetKind: 'split',
            redoPayload: splitPayload,
            direction: 'inverse',
          },
        },
      });
      expect(result).toMatchObject({ ok: true, kind: 'split' });
    });
  });

  describe('undo group-delete & redo', () => {
    const groupPayload = {
      groupId: 'g1',
      sessionId: 's1',
      groupName: 'G1',
      groupCreatedAt: '2026-10-01T00:00:00.000Z',
      tabs: [
        {
          id: 't1',
          title: 'A',
          url: 'https://a.example.com',
          favIconUrl: null,
          lastAccessedAt: null,
          accessCount: 0,
          createdAt: '2026-10-01T00:00:00.000Z',
        },
      ],
    };
    const groupDeleteOp = {
      id: 'op1',
      userId: 'u1',
      kind: 'group-delete',
      undone: false,
      undoneAt: null as Date | null,
      createdAt: new Date(),
      payload: groupPayload,
    };

    beforeEach(() => {
      mockPrisma.operationLog.findUnique.mockResolvedValue(groupDeleteOp as any);
      mockPrisma.session.findUnique.mockResolvedValue({ id: 's1' });
      mockTx.operationLog.updateMany.mockResolvedValue({ count: 1 });
      mockTx.operationLog.create.mockResolvedValue({ id: 'undo1', kind: 'undo' });
      mockTx.group.create.mockResolvedValue({ id: 'g1', name: 'G1' });
      mockTx.tab.create.mockResolvedValue({ id: 't1' });
      mockTx.group.deleteMany.mockResolvedValue({ count: 1 });
    });

    it('recreates the group and its tabs and re-enqueues embeds', async () => {
      const res = await service.undo('op1', 'u1');

      expect(res).toMatchObject({ ok: true, kind: 'group-delete', undoneOperationId: 'op1' });
      expect(mockPrisma.session.findUnique).toHaveBeenCalledWith({ where: { id: 's1' } });
      expect(mockTx.group.deleteMany).not.toHaveBeenCalled();
      expect(mockTx.group.create).toHaveBeenCalledWith({
        data: {
          id: 'g1',
          name: 'G1',
          sessionId: 's1',
          createdAt: new Date('2026-10-01T00:00:00.000Z'),
        },
      });
      expect(mockTx.tab.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ id: 't1', groupId: 'g1', url: 'https://a.example.com' }),
      });
      expect(embedQueue.addBulk).toHaveBeenCalledWith([
        { name: 'embed', data: { tabId: 't1', title: 'A', url: 'https://a.example.com' } },
      ]);
    });

    it('409s when the parent session is gone and writes nothing', async () => {
      mockPrisma.session.findUnique.mockResolvedValue(null);

      await expect(service.undo('op1', 'u1')).rejects.toBeInstanceOf(ConflictException);
      expect(mockTx.operationLog.updateMany).not.toHaveBeenCalled();
      expect(mockTx.group.create).not.toHaveBeenCalled();
      expect(embedQueue.addBulk).not.toHaveBeenCalled();
    });

    it('redo cascade-deletes the restored group again', async () => {
      mockPrisma.operationLog.findUnique.mockResolvedValue({
        ...groupDeleteOp,
        id: 'undo1',
        kind: 'undo',
        payload: {
          targetOperationId: 'op1',
          targetKind: 'group-delete',
          redoPayload: groupPayload,
          direction: 'inverse',
        },
      } as any);

      const res = await service.undo('undo1', 'u1');

      expect(mockTx.group.deleteMany).toHaveBeenCalledTimes(1);
      expect(mockTx.group.deleteMany).toHaveBeenCalledWith({ where: { id: 'g1' } });
      expect(mockTx.group.create).not.toHaveBeenCalled();
      expect(res).toMatchObject({ ok: true, kind: 'group-delete' });
    });

    it('depth-3 toggle on group-delete: a forward undo row re-creates the group and its tabs again', async () => {
      mockPrisma.operationLog.findUnique.mockResolvedValue({
        ...groupDeleteOp,
        id: 'op-undo-3',
        kind: 'undo',
        payload: {
          targetOperationId: 'op-undo-2',
          targetKind: 'group-delete',
          redoPayload: groupPayload,
          direction: 'forward',
        },
      } as any);

      const res = await service.undo('op-undo-3', 'u1');

      // Depth 3: a 'forward' undo row must INVERT - re-create the group and its tabs -
      // never re-run the forward delete again (the toggle must hold at any chain depth).
      expect(mockTx.group.create).toHaveBeenCalledWith({
        data: {
          id: 'g1',
          name: 'G1',
          sessionId: 's1',
          createdAt: new Date('2026-10-01T00:00:00.000Z'),
        },
      });
      expect(mockTx.tab.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ id: 't1', groupId: 'g1' }),
      });
      expect(mockTx.group.deleteMany).not.toHaveBeenCalled();
      expect(mockTx.operationLog.create).toHaveBeenCalledWith({
        data: {
          userId: 'u1',
          kind: 'undo',
          payload: {
            targetOperationId: 'op-undo-3',
            targetKind: 'group-delete',
            redoPayload: groupPayload,
            direction: 'inverse',
          },
        },
      });
      expect(res).toMatchObject({ ok: true, kind: 'group-delete' });
    });
  });

  describe('undo session-delete & redo', () => {
    const tab = {
      id: 't1',
      title: 'A',
      url: 'https://a.example.com',
      favIconUrl: null,
      lastAccessedAt: null,
      accessCount: 0,
      createdAt: '2026-10-01T00:00:00.000Z',
    };
    const sessionPayload = {
      sessionId: 's1',
      sessionName: 'S1',
      sessionCreatedAt: '2026-10-01T00:00:00.000Z',
      groups: [{ id: 'g1', name: 'G1', createdAt: '2026-10-01T00:00:00.000Z', tabs: [tab] }],
    };
    const sessionDeleteOp = {
      id: 'op1',
      userId: 'u1',
      kind: 'session-delete',
      undone: false,
      undoneAt: null as Date | null,
      createdAt: new Date(),
      payload: sessionPayload,
    };

    beforeEach(() => {
      mockPrisma.operationLog.findUnique.mockResolvedValue(sessionDeleteOp as any);
      mockTx.operationLog.updateMany.mockResolvedValue({ count: 1 });
      mockTx.operationLog.create.mockResolvedValue({ id: 'undo1', kind: 'undo' });
      mockTx.session.create.mockResolvedValue({ id: 's1', name: 'S1' });
      mockTx.group.create.mockResolvedValue({ id: 'g1', name: 'G1' });
      mockTx.tab.create.mockResolvedValue({ id: 't1' });
      mockTx.session.deleteMany.mockResolvedValue({ count: 1 });
    });

    it('recreates the session, groups and tabs and re-enqueues embeds', async () => {
      const res = await service.undo('op1', 'u1');

      expect(res).toMatchObject({ ok: true, kind: 'session-delete', undoneOperationId: 'op1' });
      expect(mockTx.session.create).toHaveBeenCalledWith({
        data: {
          id: 's1',
          name: 'S1',
          userId: 'u1',
          createdAt: new Date('2026-10-01T00:00:00.000Z'),
        },
      });
      expect(mockTx.group.create).toHaveBeenCalledWith({
        data: {
          id: 'g1',
          name: 'G1',
          sessionId: 's1',
          createdAt: new Date('2026-10-01T00:00:00.000Z'),
        },
      });
      expect(mockTx.tab.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ id: 't1', groupId: 'g1', url: 'https://a.example.com' }),
      });
      expect(embedQueue.addBulk).toHaveBeenCalledWith([
        { name: 'embed', data: { tabId: 't1', title: 'A', url: 'https://a.example.com' } },
      ]);
    });

    it('redo cascade-deletes the restored session', async () => {
      mockPrisma.operationLog.findUnique.mockResolvedValue({
        ...sessionDeleteOp,
        id: 'undo1',
        kind: 'undo',
        payload: {
          targetOperationId: 'op1',
          targetKind: 'session-delete',
          redoPayload: sessionPayload,
          direction: 'inverse',
        },
      } as any);

      const res = await service.undo('undo1', 'u1');

      expect(mockTx.session.deleteMany).toHaveBeenCalledWith({ where: { id: 's1' } });
      expect(mockTx.session.create).not.toHaveBeenCalled();
      expect(res).toMatchObject({ ok: true, kind: 'session-delete' });
    });
  });
});
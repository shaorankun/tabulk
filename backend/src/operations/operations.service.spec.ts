import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bull';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { OperationsService } from './operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

describe('OperationsService', () => {
  let service: OperationsService;

  const mockTx = {
    operationLog: { create: vi.fn(), updateMany: vi.fn() },
    tab: { create: vi.fn(), updateMany: vi.fn(), count: vi.fn(), deleteMany: vi.fn() },
    group: { create: vi.fn(), delete: vi.fn() },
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

  const embedQueue = { add: vi.fn() };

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
        },
      });
      expect(result).toMatchObject({
        ok: true,
        undoneOperationId: 'op-del-1',
        undoOperationId: 'op-undo-1',
        kind: 'tab-delete',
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
      mockPrisma.group.create.mockResolvedValue({ id: 'g-r', name: 'Restored', sessionId: 's1' });

      await service.undo('op-del-1', 'u1');

      expect(mockPrisma.group.create).toHaveBeenCalledWith({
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

    it('undo logs an undo row whose redoPayload is the forward payload', async () => {
      await service.undo('op-del-1', 'u1');

      expect(mockTx.operationLog.create).toHaveBeenCalledWith({
        data: {
          userId: 'u1',
          kind: 'undo',
          payload: {
            targetOperationId: 'op-del-1',
            targetKind: 'tab-delete',
            redoPayload: op.payload,
          },
        },
      });
    });

    it('undo re-enqueues the embed job after the transaction committed', async () => {
      await service.undo('op-del-1', 'u1');

      expect(embedQueue.add).toHaveBeenCalledWith('embed', {
        tabId: 't1',
        title: 'Prisma schema',
        url: 'https://example.com/schema',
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
      mockPrisma.group.findUnique.mockResolvedValue({ id: 'g1' });
      mockTx.operationLog.updateMany.mockResolvedValue({ count: 1 });
      mockTx.tab.count.mockResolvedValue(0);
      mockTx.group.delete.mockResolvedValue({ id: 'g2' });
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
      expect(mockTx.group.delete).toHaveBeenCalledWith({ where: { id: 'g2' } });
      expect(mockTx.group.delete).toHaveBeenCalledWith({ where: { id: 'g3' } });
      expect(result).toMatchObject({
        ok: true,
        undoneOperationId: 'op-split-1',
        undoOperationId: 'op-undo-2',
        kind: 'split',
      });
    });

    it('undo(split) throws 409 when the original group was deleted', async () => {
      mockPrisma.group.findUnique.mockResolvedValue(null);

      await expect(service.undo('op-split-1', 'u1')).rejects.toMatchObject({ status: 409 });
      expect(mockTx.operationLog.updateMany).not.toHaveBeenCalled();
    });

    it('undo(split) throws 409 when a created group gained other tabs, and deletes nothing', async () => {
      mockTx.tab.count.mockResolvedValueOnce(2);

      await expect(service.undo('op-split-1', 'u1')).rejects.toMatchObject({ status: 409 });
      expect(mockTx.group.delete).not.toHaveBeenCalled();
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
        },
      } as any);

      const result = await service.undo('op-undo-1', 'u1');

      expect(mockTx.tab.deleteMany).toHaveBeenCalledWith({ where: { id: 't1' } });
      expect(mockTx.operationLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ kind: 'undo' }),
      });
      expect(result).toMatchObject({
        ok: true,
        undoneOperationId: 'op-undo-1',
        kind: 'tab-delete',
      });
    });
  });
});
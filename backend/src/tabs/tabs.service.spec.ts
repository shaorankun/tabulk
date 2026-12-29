import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bull';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TabsService } from './tabs.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OperationsService } from '../operations/operations.service.js';

describe('TabsService', () => {
  let service: TabsService;
  const mockOperations = { log: vi.fn().mockResolvedValue({ id: 'op1' }) };
  const mockPrisma = {
    // Cast because the new tests add members (aggregate/create) that the default fixture
    // does not declare; the mock is not part of the production type surface.
    tab: { findUnique: vi.fn(), delete: vi.fn() } as any,
    $transaction: vi.fn((fn: (tx: any) => unknown) => fn(mockPrisma)),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TabsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: getQueueToken('embed-jobs'), useValue: { add: vi.fn() } },
        { provide: OperationsService, useValue: mockOperations },
      ],
    }).compile();
    service = module.get(TabsService);
    vi.clearAllMocks();
    mockPrisma.tab.findUnique.mockResolvedValue({
      id: 't1',
      title: 'Tab A',
      url: 'https://a.com',
      groupId: 'g1',
      favIconUrl: null,
      lastAccessedAt: null,
      accessCount: 0,
      group: { id: 'g1', sessionId: 's1', session: { userId: 'u1' } },
    });
  });

  it('remove logs tab-delete inside the transaction when source is user', async () => {
    mockPrisma.tab.delete.mockResolvedValue({});
    await service.remove('t1', 'u1');
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mockOperations.log).toHaveBeenCalledWith(
      mockPrisma,
      expect.objectContaining({ kind: 'tab-delete', userId: 'u1' }),
    );
  });

  it('remove does NOT log when source is cleanup', async () => {
    mockPrisma.tab.delete.mockResolvedValue({});
    await service.remove('t1', 'u1', 'cleanup');
    expect(mockOperations.log).not.toHaveBeenCalled();
  });

  it('create appends at max(position) + 1 inside the group', async () => {
    // The spec's mock object has no `group`/`aggregate` members yet; assign them through
    // index access so the file type-checks without widening the fixture for every test.
    (mockPrisma as any).group = {
      findUnique: vi.fn().mockResolvedValue({
        id: 'g1', sessionId: 's1', session: { userId: 'u1' },
      }),
    };
    Object.assign(mockPrisma.tab, {
      aggregate: vi.fn().mockResolvedValue({ _max: { position: 4 } }),
      create: vi.fn().mockResolvedValue({ id: 't-new', position: 5 }),
    });

    await service.create('g1', 'u1', 'New', 'https://new.com');

    expect(mockPrisma.tab.create).toHaveBeenCalledWith({
      data: { title: 'New', url: 'https://new.com', groupId: 'g1', position: 5 },
    });
  });

  it('create starts a group at 0 when it has no tabs yet', async () => {
    (mockPrisma as any).group = {
      findUnique: vi.fn().mockResolvedValue({
        id: 'g1', sessionId: 's1', session: { userId: 'u1' },
      }),
    };
    Object.assign(mockPrisma.tab, {
      aggregate: vi.fn().mockResolvedValue({ _max: { position: null } }),
      create: vi.fn().mockResolvedValue({ id: 't-first', position: 0 }),
    });

    await service.create('g1', 'u1', 'First', 'https://first.com');

    expect(mockPrisma.tab.create).toHaveBeenCalledWith({
      data: { title: 'First', url: 'https://first.com', groupId: 'g1', position: 0 },
    });
  });

  it('move with a position inserts at that index and renumbers both groups', async () => {
    mockPrisma.tab.findUnique.mockResolvedValue({
      id: 't2',
      title: 'Tab B',
      url: 'https://b.com',
      groupId: 'g1',
      group: { id: 'g1', sessionId: 's1', session: { userId: 'u1' } },
    });
    (mockPrisma as any).group = {
      findUnique: vi.fn().mockResolvedValue({ id: 'g2', sessionId: 's1', session: { userId: 'u1' } }),
    };
    Object.assign(mockPrisma.tab, {
      findMany: vi
        .fn()
        .mockResolvedValueOnce([{ id: 't1' }, { id: 't2' }, { id: 't3' }]) // source
        .mockResolvedValueOnce([{ id: 'x1' }, { id: 'x2' }]), // target
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn(),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 't2', position: 1 }),
    });

    const moved = await service.move('t2', 'u1', 'g2', 1);

    const writes = mockPrisma.tab.update.mock.calls.map((c: any[]) => c[0]);
    expect(writes).toContainEqual({ where: { id: 't2' }, data: { groupId: 'g2' } });
    expect(writes).toContainEqual({ where: { id: 'x1' }, data: { position: 0 } });
    expect(writes).toContainEqual({ where: { id: 't2' }, data: { position: 1 } });
    expect(writes).toContainEqual({ where: { id: 'x2' }, data: { position: 2 } });
    expect(writes).toContainEqual({ where: { id: 't1' }, data: { position: 0 } });
    expect(writes).toContainEqual({ where: { id: 't3' }, data: { position: 1 } });
    expect(moved).toEqual({ id: 't2', position: 1 });
  });

  it('create still returns the tab when embedQueue.add rejects', async () => {
    const failingQueue = { add: vi.fn().mockRejectedValue(new Error('Redis down')) };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TabsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: getQueueToken('embed-jobs'), useValue: failingQueue },
        { provide: OperationsService, useValue: mockOperations },
      ],
    }).compile();
    const svc = module.get(TabsService);

    (mockPrisma as any).group = {
      findUnique: vi.fn().mockResolvedValue({
        id: 'g1', sessionId: 's1', session: { userId: 'u1' },
      }),
    };
    Object.assign(mockPrisma.tab, {
      aggregate: vi.fn().mockResolvedValue({ _max: { position: 0 } }),
      create: vi.fn().mockResolvedValue({ id: 't-ok', position: 1 }),
    });

    await expect(svc.create('g1', 'u1', 'Ok', 'https://ok.com')).resolves.toEqual({
      id: 't-ok',
      position: 1,
    });
    expect(failingQueue.add).toHaveBeenCalledTimes(1);
  });
});
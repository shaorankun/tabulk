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
    tab: { findUnique: vi.fn(), delete: vi.fn() },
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
});
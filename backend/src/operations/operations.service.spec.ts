import { Test, TestingModule } from '@nestjs/testing';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { OperationsService } from './operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

describe('OperationsService', () => {
  let service: OperationsService;

  const mockPrisma = {
    operationLog: {
      create: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OperationsService,
        { provide: PrismaService, useValue: mockPrisma },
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
      expect(mockPrisma.operationLog.deleteMany).toHaveBeenCalled();
    });
  });
});
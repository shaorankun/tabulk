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
});
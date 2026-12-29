import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import { CreateTabDto } from '../tabs/dto/tab.dto.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SavingsEventDto } from './dto/create-savings.dto.js';
import { SavingsService } from './savings.service.js';

describe('SavingsService', () => {
  it('uses skipDuplicates for mixed duplicate/new batches and skips reversal for duplicate reopens', async () => {
    const tx = {
      savingsEvent: {
        createMany: vi
          .fn()
          .mockResolvedValueOnce({ count: 0 })
          .mockResolvedValueOnce({ count: 1 }),
        findFirst: vi.fn(),
        update: vi.fn(),
      },
    };
    const prisma = {
      $transaction: vi.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
      savingsEvent: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    } as unknown as PrismaService;

    const service = new SavingsService(prisma);
    const now = new Date().toISOString();
    const res = await service.create('user-1', {
      events: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          kind: 'reopen',
          url: 'https://example.com/',
          domain: 'example.com',
          mb: 0,
          occurredAt: now,
        },
        {
          id: '22222222-2222-4222-8222-222222222222',
          kind: 'close',
          url: 'https://example.com/b',
          domain: 'example.com',
          mb: 90,
          occurredAt: now,
        },
      ],
    });

    expect(res).toEqual({ accepted: 1, duplicates: 1, reversed: 0 });
    expect(tx.savingsEvent.createMany).toHaveBeenCalledTimes(2);
    expect(tx.savingsEvent.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
    expect(tx.savingsEvent.findFirst).not.toHaveBeenCalled();
  });

  it('reverses matching event using the composite (userId, id) primary key', async () => {
    const tx = {
      savingsEvent: {
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
        findFirst: vi.fn().mockResolvedValue({ id: 'target-id' }),
        update: vi.fn().mockResolvedValue({}),
      },
    };
    const prisma = {
      $transaction: vi.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
      savingsEvent: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    } as unknown as PrismaService;

    const service = new SavingsService(prisma);
    const reopenAt = new Date().toISOString();
    const res = await service.create('user-1', {
      events: [
        {
          id: '33333333-3333-4333-8333-333333333333',
          kind: 'reopen',
          url: 'https://example.com/',
          domain: 'example.com',
          mb: 0,
          occurredAt: reopenAt,
        },
      ],
    });

    expect(res).toEqual({ accepted: 1, duplicates: 0, reversed: 1 });
    expect(tx.savingsEvent.findFirst).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        url: 'https://example.com/',
        reversed: false,
        kind: { in: ['close', 'suspend'] },
        occurredAt: { lte: new Date(reopenAt) },
      },
      orderBy: { occurredAt: 'desc' },
    });
    expect(tx.savingsEvent.update).toHaveBeenCalledWith({
      where: { userId_id: { userId: 'user-1', id: 'target-id' } },
      data: { reversed: true },
    });
  });
});

describe('URL DTO validation', () => {
  it('accepts localhost, IP, and https URLs while rejecting missing protocol or javascript schemes', async () => {
    const validUrls = ['http://localhost:3000', 'http://127.0.0.1:5173/app', 'https://example.com'];
    for (const url of validUrls) {
      const savingsDto = plainToInstance(SavingsEventDto, {
        id: '11111111-1111-4111-8111-111111111111',
        kind: 'close',
        url,
        domain: 'example.com',
        mb: 90,
        occurredAt: new Date().toISOString(),
      });
      const tabDto = plainToInstance(CreateTabDto, { title: 'Test', url });
      expect(await validate(savingsDto), url).toHaveLength(0);
      expect(await validate(tabDto), url).toHaveLength(0);
    }

    const invalidUrls = ['example.com', 'javascript:alert(1)'];
    for (const url of invalidUrls) {
      const savingsDto = plainToInstance(SavingsEventDto, {
        id: '11111111-1111-4111-8111-111111111111',
        kind: 'close',
        url,
        domain: 'example.com',
        mb: 90,
        occurredAt: new Date().toISOString(),
      });
      const tabDto = plainToInstance(CreateTabDto, { title: 'Test', url });
      expect((await validate(savingsDto)).length, url).toBeGreaterThan(0);
      expect((await validate(tabDto)).length, url).toBeGreaterThan(0);
    }
  });
});

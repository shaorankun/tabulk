import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SessionsService } from './sessions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OperationsService } from '../operations/operations.service.js';

describe('SessionsService.remove', () => {
  let service: SessionsService;
  let operations: { log: ReturnType<typeof vi.fn> };

  const prisma = {
    session: { findUnique: vi.fn(), delete: vi.fn() },
    $transaction: vi.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(tx)),
  };

  // The transaction client must be a DISTINCT object from prisma: a session
  // deleted through `this.prisma` instead of `tx` is exactly the regression the
  // transaction test exists to catch, and a collapsed mock cannot see it.
  const tx = {
    session: { findUnique: vi.fn(), delete: vi.fn() },
  };

  beforeEach(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        SessionsService,
        { provide: PrismaService, useValue: prisma },
        { provide: OperationsService, useValue: { log: vi.fn().mockResolvedValue(null) } },
      ],
    }).compile();
    service = moduleRef.get(SessionsService);
    operations = moduleRef.get(OperationsService);
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('logs session-delete with every group and tab inside the transaction', async () => {
    const session = {
      id: 's1',
      name: 'S1',
      userId: 'u1',
      createdAt: new Date('2026-10-01T00:00:00.000Z'),
      groups: [
        {
          id: 'g1',
          name: 'G1',
          createdAt: new Date('2026-10-01T00:00:00.000Z'),
          tabs: [
            {
              id: 't1', title: 'A', url: 'https://a.example.com', favIconUrl: null,
              lastAccessedAt: null, accessCount: 0, createdAt: new Date('2026-10-01T00:00:00.000Z'),
            },
          ],
        },
      ],
    };
    tx.session.findUnique.mockResolvedValue(session);
    tx.session.delete.mockResolvedValue({});

    await service.remove('s1', 'u1');

    expect(tx.session.delete).toHaveBeenCalledWith({ where: { id: 's1' } });
    expect(operations.log).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        userId: 'u1',
        kind: 'session-delete',
        payload: {
          sessionId: 's1',
          sessionName: 'S1',
          sessionCreatedAt: '2026-10-01T00:00:00.000Z',
          groups: [
            {
              id: 'g1',
              name: 'G1',
              createdAt: '2026-10-01T00:00:00.000Z',
              tabs: [
                {
                  id: 't1', title: 'A', url: 'https://a.example.com', favIconUrl: null,
                  lastAccessedAt: null, accessCount: 0, createdAt: '2026-10-01T00:00:00.000Z',
                },
              ],
            },
          ],
        },
      }),
    );
  });

  it('throws 404 when the session does not exist', async () => {
    tx.session.findUnique.mockResolvedValue(null);
    await expect(service.remove('s1', 'u1')).rejects.toBeInstanceOf(NotFoundException);
    expect(operations.log).not.toHaveBeenCalled();
  });

  it('throws 403 when not the owner', async () => {
    tx.session.findUnique.mockResolvedValue({ id: 's1', userId: 'other', groups: [] });

    await expect(service.remove('s1', 'u1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.session.delete).not.toHaveBeenCalled();
    expect(operations.log).not.toHaveBeenCalled();
  });
});

describe('SessionsService.exportOne', () => {
  const prisma = { session: { findUnique: vi.fn() } };
  let service: SessionsService;

  beforeEach(async () => {
    vi.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        SessionsService,
        { provide: PrismaService, useValue: prisma },
        { provide: OperationsService, useValue: { log: vi.fn() } },
      ],
    }).compile();
    service = moduleRef.get(SessionsService);
  });

  const row = (groups: unknown[]) => ({
    id: 's1',
    name: 'Work',
    userId: 'u1',
    createdAt: new Date('2026-10-01T00:00:00.000Z'),
    groups,
  });

  it('writes the document in the order the read returns, without ids', async () => {
    prisma.session.findUnique.mockResolvedValue(
      row([
        {
          id: 'g1',
          name: 'Alpha',
          tabs: [
            { id: 't1', url: 'https://a.com/1', title: 'A1', favIconUrl: null },
            { id: 't2', url: 'https://a.com/2', title: 'A2', favIconUrl: 'https://a.com/f.ico' },
          ],
        },
        { id: 'g2', name: 'Empty', tabs: [] },
      ]),
    );

    const doc = await service.exportOne('s1', 'u1');

    expect(doc.format).toBe('tabulk-session');
    expect(doc.version).toBe(1);
    expect(doc.session).toEqual({ name: 'Work' });
    expect(doc.groups).toEqual([
      {
        name: 'Alpha',
        tabs: [
          { url: 'https://a.com/1', title: 'A1', favIconUrl: null },
          { url: 'https://a.com/2', title: 'A2', favIconUrl: 'https://a.com/f.ico' },
        ],
      },
      { name: 'Empty', tabs: [] },
    ]);
    expect(JSON.stringify(doc)).not.toContain('"id"');
    expect(prisma.session.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 's1' },
        include: {
          groups: expect.objectContaining({
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          }),
        },
      }),
    );
  });

  it('404s a missing session and 403s someone else\'s', async () => {
    prisma.session.findUnique.mockResolvedValueOnce(null);
    await expect(service.exportOne('s1', 'u1')).rejects.toBeInstanceOf(NotFoundException);

    prisma.session.findUnique.mockResolvedValueOnce({ ...row([]), userId: 'u2' });
    await expect(service.exportOne('s1', 'u1')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

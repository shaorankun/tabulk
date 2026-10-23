import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SessionsService } from './sessions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OperationsService } from '../operations/operations.service.js';
import { getQueueToken } from '@nestjs/bull';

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
        { provide: getQueueToken('embed-jobs'), useValue: { addBulk: vi.fn() } },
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
        { provide: getQueueToken('embed-jobs'), useValue: { addBulk: vi.fn() } },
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

describe('SessionsService.importOne', () => {
  const prisma = {
    session: { findMany: vi.fn() },
    $transaction: vi.fn(),
  };
  const embedQueue = { addBulk: vi.fn().mockResolvedValue([]) };
  const tx = {
    session: { findMany: vi.fn(), create: vi.fn() },
    group: { create: vi.fn() },
    tab: { create: vi.fn() },
  };
  let service: SessionsService;

  const doc = () => ({
    format: 'tabulk-session',
    version: 1,
    exportedAt: '2026-10-23T00:00:00.000Z',
    session: { name: 'Work' },
    groups: [
      {
        name: 'Alpha',
        tabs: [
          { url: 'https://a.com/1', title: 'A1' },
          { url: 'https://a.com/1', title: 'A1 dup' },
        ],
      },
      { name: 'Beta', tabs: [] },
    ],
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    prisma.$transaction.mockImplementation(async (cb: (client: unknown) => Promise<unknown>) =>
      cb(tx),
    );
    tx.session.findMany.mockResolvedValue([]);
    tx.session.create.mockResolvedValue({ id: 'new1', name: 'Work' });
    tx.group.create.mockImplementation(async ({ data }: any) => ({ id: `g-${data.name}`, ...data }));
    tx.tab.create.mockImplementation(async ({ data }: any) => ({
      id: `t-${data.url}-${data.position}`,
      ...data,
    }));
    const moduleRef = await Test.createTestingModule({
      providers: [
        SessionsService,
        { provide: PrismaService, useValue: prisma },
        { provide: OperationsService, useValue: { log: vi.fn() } },
        { provide: getQueueToken('embed-jobs'), useValue: embedQueue },
      ],
    }).compile();
    service = moduleRef.get(SessionsService);
  });

  it('creates the session, groups and tabs inside one transaction, in file order', async () => {
    const result = await service.importOne('u1', doc());

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ id: 'new1', name: 'Work', groupCount: 2, tabCount: 2 });
    expect(tx.group.create.mock.calls.map((c: any) => c[0].data.name)).toEqual(['Alpha', 'Beta']);
    expect(tx.group.create.mock.calls.map((c: any) => c[0].data.createdAt.getTime())).toEqual([
      expect.any(Number),
      expect.any(Number),
    ]);
    const first = tx.group.create.mock.calls[0][0].data.createdAt.getTime();
    expect(tx.group.create.mock.calls[1][0].data.createdAt.getTime()).toBe(first + 1);
    expect(tx.tab.create.mock.calls.map((c: any) => c[0].data.position)).toEqual([0, 1]);
    expect(tx.tab.create.mock.calls[0][0].data).toMatchObject({
      accessCount: 0,
      lastAccessedAt: expect.any(Date),
    });
    expect(embedQueue.addBulk).toHaveBeenCalledWith([
      {
        name: 'embed',
        data: { tabId: 't-https://a.com/1-0', title: 'A1', url: 'https://a.com/1' },
      },
      {
        name: 'embed',
        data: { tabId: 't-https://a.com/1-1', title: 'A1 dup', url: 'https://a.com/1' },
      },
    ]);
  });

  it('suffixes a name that is already taken, inside the transaction', async () => {
    tx.session.findMany.mockResolvedValue([{ name: 'Work' }, { name: 'Work (2)' }]);
    await service.importOne('u1', doc());
    expect(tx.session.create).toHaveBeenCalledWith({
      data: { name: 'Work (3)', userId: 'u1', createdAt: expect.any(Date) },
    });
  });

  it('maps the two document failures to their stable codes and writes nothing', async () => {
    await expect(service.importOne('u1', { format: 'nope' })).rejects.toMatchObject({
      message: 'invalid-export: format',
    });
    const tabs = Array.from({ length: 20_001 }, () => ({ url: 'https://a.com' }));
    await expect(
      service.importOne('u1', { ...doc(), groups: [{ name: 'g', tabs }] }),
    ).rejects.toMatchObject({ message: 'export-too-large' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { of, throwError } from 'rxjs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GroupsService } from './groups.service.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OperationsService } from '../operations/operations.service.js';

describe('GroupsService', () => {
  let service: GroupsService;
  let http: { post: ReturnType<typeof vi.fn> };
  let operations: { log: ReturnType<typeof vi.fn> };

  const session = { id: 's1', name: 'S1', userId: 'u1', createdAt: new Date(), updatedAt: new Date() };
  const group = {
    id: 'g1', name: 'G1', sessionId: 's1', createdAt: new Date(),
    session,
  };
  const sessionWithGroups = { ...session, groups: [] };

  const prisma = {
    group: { findUnique: vi.fn(), create: vi.fn(), count: vi.fn() },
    tab: { update: vi.fn(), findMany: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(tx)),
  };

  // The transaction client must be a DISTINCT object from prisma: a group
  // created through `this.prisma` instead of `tx` is exactly the regression
  // the transaction test exists to catch, and a collapsed mock cannot see it.
  const tx = {
    group: { findUnique: vi.fn(), create: vi.fn(), count: vi.fn(), delete: vi.fn() },
    tab: { update: vi.fn(), findMany: vi.fn() },
  };

  const sessionsSvc = {
    assertOwner: vi.fn().mockResolvedValue(undefined),
    findOne: vi.fn().mockResolvedValue(sessionWithGroups),
  };

  beforeEach(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        GroupsService,
        { provide: PrismaService, useValue: prisma },
        { provide: SessionsService, useValue: sessionsSvc },
        { provide: HttpService, useValue: { post: vi.fn() } },
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn((key: string) =>
              key === 'INTERNAL_API_KEY' ? 'test-key' : 'http://localhost:8000',
            ),
          },
        },
        { provide: OperationsService, useValue: { log: vi.fn().mockResolvedValue(null) } },
      ],
    }).compile();
    service = moduleRef.get(GroupsService);
    http = moduleRef.get(HttpService);
    operations = moduleRef.get(OperationsService);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.tab.findMany.mockResolvedValue([]);
    prisma.$queryRaw.mockResolvedValue([
      { id: 't1', title: 'Prisma schema', vector: '[0.1,0.0]' },
      { id: 't2', title: 'NestJS helper', vector: '[0.2,0.0]' },
      { id: 't3', title: 'React hooks', vector: '[1.0,1.0]' },
      { id: 't4', title: 'Vue guide', vector: '[1.1,1.0]' },
    ]);
    (http.post as ReturnType<typeof vi.fn>).mockReturnValue(of({ data: { labels: [0, 0, 1, 1], names: ['schema', 'hooks'] } }));
  });

  describe('split', () => {
  it('creates a new group + moves tab label=1, returns session', async () => {
    prisma.group.findUnique.mockResolvedValue(group);
    tx.group.create.mockResolvedValue({ id: 'g2', name: 'hooks', sessionId: 's1' });

    const result = await service.split('g1', 'u1');

    expect(tx.group.create).toHaveBeenCalledWith({
      data: { name: 'hooks', sessionId: 's1' },
    });
    expect(tx.tab.update).toHaveBeenCalledTimes(2);
    expect(http.post).toHaveBeenCalledWith(
      'http://localhost:8000/cluster',
      expect.objectContaining({ vectors: expect.any(Array), titles: expect.any(Array) }),
      { headers: { 'x-internal-key': 'test-key' } },
    );
    expect(result.mode).toBe('ai');
    expect(result.session.id).toBe('s1');
    expect(result.groupsCreated).toBe(1);
  });

  it('< 2 tabs with embeddings → ConflictException', async () => {
    prisma.group.findUnique.mockResolvedValue(group);
    prisma.$queryRaw.mockResolvedValue([{ id: 't1', title: 'x', vector: '[0,0]' }]);
    await expect(service.split('g1', 'u1')).rejects.toMatchObject({
      status: 409,
    });
  });

  it('ai cluster fails (network) → keyword fallback: split on the token most common in titles, does not throw', async () => {
    prisma.group.findUnique.mockResolvedValue(group);
    tx.group.create.mockResolvedValue({ id: 'g2', name: 'youtube', sessionId: 's1' });
    prisma.tab.findMany.mockResolvedValue([
      { id: 't1', title: 'Youtube music', groupId: 'g1' },
      { id: 't2', title: 'Youtube tutorial', groupId: 'g1' },
      { id: 't3', title: 'Prisma schema', groupId: 'g1' },
      { id: 't4', title: 'Prisma docs', groupId: 'g1' },
    ]);
    (http.post as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      throwError(() => new Error('ECONNREFUSED')),
    );

    const result = await service.split('g1', 'u1');

    expect(tx.group.create).toHaveBeenCalledWith({ data: { name: 'youtube', sessionId: 's1' } });
    expect(tx.tab.update).toHaveBeenCalledTimes(2);
    expect(result.mode).toBe('keyword');
    expect(result.session.id).toBe('s1');
  });

  it('nothing embedded + group has 2 tabs → still splits by keyword instead of 409', async () => {
    prisma.group.findUnique.mockResolvedValue(group);
    prisma.$queryRaw.mockResolvedValue([]);
    tx.group.create.mockResolvedValue({ id: 'g2', name: 'prisma', sessionId: 's1' });
    prisma.tab.findMany.mockResolvedValue([
      { id: 't1', title: 'Prisma getting started', groupId: 'g1' },
      { id: 't2', title: 'Prisma relations guide', groupId: 'g1' },
      { id: 't3', title: 'React context', groupId: 'g1' },
    ]);

    const result = await service.split('g1', 'u1');

    expect(tx.group.create).toHaveBeenCalledWith({ data: { name: 'prisma', sessionId: 's1' } });
    expect(tx.tab.update).toHaveBeenCalledTimes(2);
    expect(result.mode).toBe('keyword');
    expect(result.session.id).toBe('s1');
  });

  it('every tab contains the keyword → split in half, named "Tach N"', async () => {
    prisma.group.findUnique.mockResolvedValue(group);
    tx.group.create.mockResolvedValue({ id: 'g2', name: 'Tach 2', sessionId: 's1' });
    prisma.group.count.mockResolvedValue(1);
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.tab.findMany.mockResolvedValue([
      { id: 't1', title: 'React router hooks', groupId: 'g1' },
      { id: 't2', title: 'React state hooks', groupId: 'g1' },
      { id: 't3', title: 'React hooks guide', groupId: 'g1' },
    ]);

    const result = await service.split('g1', 'u1');

    expect(tx.group.create).toHaveBeenCalledWith({ data: { name: 'Tach 2', sessionId: 's1' } });
    expect(result.mode).toBe('keyword');
    expect(result.session.id).toBe('s1');
  });

  it('ai cluster returns invalid data → keyword fallback instead of a 500', async () => {
    prisma.group.findUnique.mockResolvedValue(group);
    tx.group.create.mockResolvedValue({ id: 'g2', name: 'youtube', sessionId: 's1' });
    prisma.tab.findMany.mockResolvedValue([
      { id: 't1', title: 'Youtube music', groupId: 'g1' },
      { id: 't2', title: 'Youtube tutorial', groupId: 'g1' },
      { id: 't3', title: 'Prisma schema', groupId: 'g1' },
      { id: 't4', title: 'Prisma docs', groupId: 'g1' },
    ]);
    (http.post as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      of({ data: { foo: 'bar' } }),
    );

    prisma.$queryRaw.mockResolvedValue([
      { id: 't1', title: 'Youtube music', vector: '[0.1,0.0]' },
      { id: 't2', title: 'Youtube tutorial', vector: '[0.2,0.0]' },
      { id: 't3', title: 'Prisma schema', vector: '[1.0,1.0]' },
      { id: 't4', title: 'Prisma docs', vector: '[1.1,1.0]' },
    ]);

    const result = await service.split('g1', 'u1');

    expect(tx.tab.update).toHaveBeenCalledTimes(2);
    expect(result.mode).toBe('keyword');
    expect(result.session.id).toBe('s1');
  });

  it('ai cluster returns all label 0 → keyword fallback, mode keyword', async () => {
    prisma.group.findUnique.mockResolvedValue(group);
    tx.group.create.mockResolvedValue({ id: 'g2', name: 'prisma', sessionId: 's1' });
    prisma.tab.findMany.mockResolvedValue([
      { id: 't1', title: 'Prisma getting started', groupId: 'g1' },
      { id: 't2', title: 'Prisma relations guide', groupId: 'g1' },
      { id: 't3', title: 'React context', groupId: 'g1' },
    ]);
    (http.post as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      of({ data: { labels: [0, 0, 0], names: ['', ''] } }),
    );

    const result = await service.split('g1', 'u1');

    expect(result.mode).toBe('keyword');
    expect(tx.group.create).toHaveBeenCalledWith({ data: { name: 'prisma', sessionId: 's1' } });
  });

  it('ai cluster succeeds (labels 0/1) → mode ai, moves tab label=1', async () => {
    prisma.group.findUnique.mockResolvedValue(group);
    tx.group.create.mockResolvedValue({ id: 'g2', name: 'hooks', sessionId: 's1' });

    const result = await service.split('g1', 'u1');

    expect(result.mode).toBe('ai');
    expect(tx.tab.update).toHaveBeenCalledTimes(2);
    expect(result.groupsCreated).toBe(1);
  });

  it('ai cluster finds 3 clusters → creates 2 new groups, groupsCreated=2', async () => {
    prisma.group.findUnique.mockResolvedValue(group);
    (http.post as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      of({ data: { labels: [0, 0, 1, 1, 2, 2], names: ['', 'react', 'vue'] } }),
    );
    tx.group.create
      .mockResolvedValueOnce({ id: 'g2', name: 'react', sessionId: 's1' })
      .mockResolvedValueOnce({ id: 'g3', name: 'vue', sessionId: 's1' });
    prisma.$queryRaw.mockResolvedValue([
      { id: 't1', title: 'A', vector: '[0.1,0.0]' },
      { id: 't2', title: 'B', vector: '[0.2,0.0]' },
      { id: 't3', title: 'C', vector: '[1.0,1.0]' },
      { id: 't4', title: 'D', vector: '[1.1,1.0]' },
      { id: 't5', title: 'E', vector: '[2.0,2.0]' },
      { id: 't6', title: 'F', vector: '[2.1,2.0]' },
    ]);

    const result = await service.split('g1', 'u1');

    expect(tx.group.create).toHaveBeenCalledTimes(2);
    expect(tx.group.create).toHaveBeenCalledWith({
      data: { name: 'react', sessionId: 's1' },
    });
    expect(tx.group.create).toHaveBeenCalledWith({
      data: { name: 'vue', sessionId: 's1' },
    });
    expect(tx.tab.update).toHaveBeenCalledTimes(4);
    expect(result.mode).toBe('ai');
    expect(result.groupsCreated).toBe(2);
  });

  it('ai cluster finds 3 clusters but names are missing → keyword fallback, does NOT crash', async () => {
    prisma.group.findUnique.mockResolvedValue(group);
    tx.group.create.mockResolvedValue({ id: 'g2', name: 'youtube', sessionId: 's1' });
    prisma.tab.findMany.mockResolvedValue([
      { id: 't1', title: 'Youtube music', groupId: 'g1' },
      { id: 't2', title: 'Youtube tutorial', groupId: 'g1' },
      { id: 't3', title: 'Prisma schema', groupId: 'g1' },
      { id: 't4', title: 'Prisma docs', groupId: 'g1' },
    ]);
    (http.post as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      of({ data: { labels: [0, 1, 1, 2, 2, 3], names: ['', 'react'] } }),
    );

    const result = await service.split('g1', 'u1');

    expect(result.mode).toBe('keyword');
    expect(result.groupsCreated).toBe(1);
    expect(tx.group.create).toHaveBeenCalledWith({
      data: { name: 'youtube', sessionId: 's1' },
    });
  });

  it('group does not exist → NotFoundException', async () => {
    prisma.group.findUnique.mockResolvedValue(null);
    await expect(service.split('g1', 'u1')).rejects.toMatchObject({
      status: 404,
    });
  });

  it('not the owner → ForbiddenException', async () => {
    prisma.group.findUnique.mockResolvedValue({ ...group, session: { ...session, userId: 'other' } });
    await expect(service.split('g1', 'u1')).rejects.toMatchObject({
      status: 403,
    });
  });

  it('split executes group creations, tab updates, and the operation log inside a single $transaction', async () => {
    prisma.group.findUnique.mockResolvedValue(group);
    const inside: Record<string, boolean> = {};
    let inTx = false;
    prisma.$transaction = vi.fn().mockImplementation(
      async (cb: (tx: unknown) => Promise<unknown>) => {
        inTx = true;
        try {
          return await cb(tx);
        } finally {
          inTx = false;
        }
      },
    );
    tx.group.create.mockImplementation(async () => {
      inside['group.create'] = inTx;
      return { id: 'g2', name: 'hooks', sessionId: 's1' };
    });
    tx.tab.update.mockImplementation(async () => {
      inside['tab.update'] = inTx;
      return { id: 't1' };
    });
    operations.log.mockImplementation(async () => {
      inside['operations.log'] = inTx;
      return null;
    });

    await service.split('g1', 'u1');

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(inside).toEqual({ 'group.create': true, 'tab.update': true, 'operations.log': true });
  });

  it('split logs createdGroups with id and name so a redo can recreate them (P5-D10)', async () => {
    prisma.group.findUnique.mockResolvedValue(group);
    (http.post as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      of({ data: { labels: [0, 0, 1, 1, 2, 2], names: ['', 'react', 'vue'] } }),
    );
    prisma.$queryRaw.mockResolvedValue([
      { id: 't1', title: 'A', vector: '[0.1,0.0]' },
      { id: 't2', title: 'B', vector: '[0.2,0.0]' },
      { id: 't3', title: 'C', vector: '[1.0,1.0]' },
      { id: 't4', title: 'D', vector: '[1.1,1.0]' },
      { id: 't5', title: 'E', vector: '[2.0,2.0]' },
      { id: 't6', title: 'F', vector: '[2.1,2.0]' },
    ]);
    tx.group.create
      .mockResolvedValueOnce({ id: 'g2', name: 'react', sessionId: 's1' })
      .mockResolvedValueOnce({ id: 'g3', name: 'vue', sessionId: 's1' });

    await service.split('g1', 'u1');

    expect(operations.log).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        userId: 'u1',
        kind: 'split',
        payload: expect.objectContaining({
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
        }),
      }),
    );
  });

  });

  describe('remove', () => {
    it('logs group-delete with the full tab snapshot inside the transaction', async () => {
      const group = {
        id: 'g1',
        name: 'G1',
        sessionId: 's1',
        createdAt: new Date('2026-10-01T00:00:00.000Z'),
        session: { id: 's1', userId: 'u1' },
        tabs: [
          {
            id: 't1',
            title: 'A',
            url: 'https://a.example.com',
            favIconUrl: null,
            lastAccessedAt: null,
            accessCount: 0,
            createdAt: new Date('2026-10-01T00:00:00.000Z'),
          },
        ],
      };
      tx.group.findUnique.mockResolvedValue(group);
      tx.group.delete.mockResolvedValue({});

      await service.remove('g1', 'u1');

      expect(tx.group.delete).toHaveBeenCalledWith({ where: { id: 'g1' } });
      expect(operations.log).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          userId: 'u1',
          kind: 'group-delete',
          payload: {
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
          },
        }),
      );
    });

    it('throws 404 when the group does not exist', async () => {
      tx.group.findUnique.mockResolvedValue(null);
      await expect(service.remove('g1', 'u1')).rejects.toThrow(NotFoundException);
      expect(tx.group.delete).not.toHaveBeenCalled();
    });

    it('throws 403 when the caller does not own the session', async () => {
      tx.group.findUnique.mockResolvedValue({
        id: 'g1',
        name: 'G1',
        sessionId: 's1',
        createdAt: new Date(),
        session: { id: 's1', userId: 'someone-else' },
        tabs: [],
      });

      await expect(service.remove('g1', 'u1')).rejects.toBeInstanceOf(ForbiddenException);
      expect(tx.group.delete).not.toHaveBeenCalled();
      expect(operations.log).not.toHaveBeenCalled();
    });
  });

  describe('reorder', () => {
    it('reorder writes 0..n-1 in the requested order', async () => {
      tx.group.findUnique.mockResolvedValue({
        id: 'g1',
        sessionId: 's1',
        session: { userId: 'u1' },
        tabs: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      });
      tx.tab.update.mockResolvedValue({});

      await service.reorder('g1', 'u1', ['c', 'a', 'b']);

      expect(tx.tab.update.mock.calls.map((c: any[]) => c[0])).toEqual([
        { where: { id: 'c' }, data: { position: 0 } },
        { where: { id: 'a' }, data: { position: 1 } },
        { where: { id: 'b' }, data: { position: 2 } },
      ]);
    });

    it('reorder rejects a list that is not a permutation and writes nothing', async () => {
      tx.group.findUnique.mockResolvedValue({
        id: 'g1',
        sessionId: 's1',
        session: { userId: 'u1' },
        tabs: [{ id: 'a' }, { id: 'b' }],
      });

      await expect(service.reorder('g1', 'u1', ['a'])).rejects.toThrow('order-mismatch');
      expect(tx.tab.update).not.toHaveBeenCalled();
    });
  });

  describe('split with AI disabled', () => {
    it('skips embedding query and AI HTTP call immediately when AI_ENABLED=false', async () => {
      const disabledMod: TestingModule = await Test.createTestingModule({
        providers: [
          GroupsService,
          { provide: PrismaService, useValue: prisma },
          { provide: SessionsService, useValue: sessionsSvc },
          { provide: HttpService, useValue: http },
          {
            provide: ConfigService,
            useValue: {
              get: vi.fn((key: string) => {
                if (key === 'AI_ENABLED') return 'false';
                if (key === 'AI_SERVICE_URL') return 'http://localhost:8000';
                return 'test-key';
              }),
            },
          },
          { provide: OperationsService, useValue: operations },
        ],
      }).compile();
      const disabledGroups = disabledMod.get(GroupsService);
      prisma.group.findUnique.mockResolvedValue(group);
      prisma.tab.findMany.mockResolvedValue([
        { id: 't1', title: 'React hooks guide' },
        { id: 't2', title: 'React router guide' },
        { id: 't3', title: 'Prisma ORM' },
      ]);
      tx.group.create.mockResolvedValue({ id: 'g2', name: 'react', sessionId: 's1' });

      const result = await disabledGroups.split('g1', 'u1');

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(http.post).not.toHaveBeenCalled();
      expect(result.mode).toBe('keyword');
    });
  });
});
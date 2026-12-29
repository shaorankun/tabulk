import { describe, expect, it, vi } from 'vitest';
import type { Queue } from 'bullmq';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SessionsService } from '../sessions/sessions.service.js';
import { SyncService } from './sync.service.js';

describe('SyncService', () => {
  const buildService = (opts: { queueError?: Error } = {}) => {
    const tx = {
      group: { findFirst: vi.fn(), create: vi.fn() },
      tab: {
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn().mockResolvedValue({}),
        create: vi.fn().mockImplementation(async ({ data }: { data: { title: string; url: string } }) => ({
          id: `created-${data.url}`,
          title: data.title,
          url: data.url,
        })),
      },
    };
    const prisma = {
      group: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'g1',
            name: 'Synced',
            tabs: [
              {
                id: 't1',
                url: 'https://existing.com',
                title: 'Old Title',
                favIconUrl: 'https://existing.com/fav.ico',
                groupId: 'g1',
                position: 0,
              },
            ],
          },
        ]),
      },
      $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const sessions = {
      assertOwner: vi.fn().mockResolvedValue(undefined),
      findOne: vi.fn(),
    };
    const embedQueue = {
      add: vi.fn(),
      addBulk: opts.queueError
        ? vi.fn().mockRejectedValue(opts.queueError)
        : vi.fn().mockResolvedValue([]),
    };
    const service = new SyncService(
      prisma as unknown as PrismaService,
      sessions as unknown as SessionsService,
      embedQueue as unknown as Queue,
    );
    return { service, tx, prisma, sessions, embedQueue };
  };

  it('uses assertOwner instead of loading the full session via findOne', async () => {
    const { service, sessions } = buildService();
    await service.syncTabs('s1', 'u1', []);
    expect(sessions.assertOwner).toHaveBeenCalledWith('s1', 'u1');
    expect(sessions.findOne).not.toHaveBeenCalled();
  });

  it('preserves stored favIconUrl on title-only updates and updates it when provided', async () => {
    const { service, tx } = buildService();

    await service.syncTabs('s1', 'u1', [
      { title: 'New Title', url: 'https://existing.com' },
    ]);
    expect(tx.tab.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: {
        title: 'New Title',
        accessCount: { increment: 1 },
      },
    });
    expect(tx.tab.update.mock.calls[0][0].data).not.toHaveProperty('favIconUrl');

    tx.tab.update.mockClear();
    await service.syncTabs('s1', 'u1', [
      {
        title: 'New Title',
        url: 'https://existing.com',
        favIconUrl: 'https://existing.com/new.ico',
      },
    ]);
    expect(tx.tab.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: {
        title: 'New Title',
        favIconUrl: 'https://existing.com/new.ico',
        accessCount: { increment: 1 },
      },
    });
  });

  it('enqueues created tabs with addBulk and resolves even if Redis is unavailable', async () => {
    const { service, embedQueue } = buildService({ queueError: new Error('Redis down') });
    const res = await service.syncTabs('s1', 'u1', [
      { title: 'One', url: 'https://one.com' },
      { title: 'Two', url: 'https://two.com' },
    ]);
    expect(res).toEqual({ added: 2, duplicates: 0, total: 3 });
    expect(embedQueue.add).not.toHaveBeenCalled();
    expect(embedQueue.addBulk).toHaveBeenCalledWith([
      { name: 'embed', data: { tabId: 'created-https://one.com', title: 'One', url: 'https://one.com' } },
      { name: 'embed', data: { tabId: 'created-https://two.com', title: 'Two', url: 'https://two.com' } },
    ]);
  });
});

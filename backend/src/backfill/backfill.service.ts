import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service.js';

interface MissingTab {
  id: string;
  title: string;
  url: string;
}

export type RedisClient = {
  type(key: string): Promise<string>;
  zrange(key: string, start: number, stop: number): Promise<string[]>;
  lrange(key: string, start: number, stop: number): Promise<string[]>;
  del(...keys: string[]): Promise<number>;
};

type BullV4Queue = { client: RedisClient };

@Injectable()
export class BackfillService {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('embed-jobs') private readonly embedQueue: Queue,
  ) {}

  // @nestjs/bull injects a bull v4 Queue (not bullmq v6) — the raw redis client is `.client` (ioredis).
  // Cast through a structural type to avoid depending on the `bull` dep (a peer dep of @nestjs/bull, not declared in package.json).
  async queueClient(): Promise<RedisClient> {
    return (this.embedQueue as unknown as BullV4Queue).client;
  }

  // Returns tabs missing an embedding, cursor follows id in ascending order (cuid is sortable).
  async enqueueMissingEmbeds(opts: { batchSize?: number; limit?: number } = {}) {
    const batchSize = opts.batchSize ?? 500;
    const limit = opts.limit;
    let cursor = '';
    let enqueued = 0;

    for (;;) {
      const rows = await this.prisma.$queryRaw<MissingTab[]>`
        SELECT id, title, url FROM "Tab"
        WHERE embedding IS NULL AND id > ${cursor}
        ORDER BY id
        LIMIT ${batchSize}
      `;
      if (rows.length === 0) break;

      const take = limit === undefined ? rows.length : Math.min(rows.length, limit - enqueued);
      if (take <= 0) break;
      const slice = rows.slice(0, take);

      await this.embedQueue.addBulk(
        slice.map((r) => ({
          name: 'embed',
          data: { tabId: r.id, title: r.title, url: r.url },
          // jobId dedup: re-running before the worker has drained must not enqueue a second copy
          // of a job still sitting in the queue (bull v4 skips duplicate jobIds)
          opts: { jobId: `embed-${r.id}` },
        })),
      );
      enqueued += slice.length;

      if (limit !== undefined && enqueued >= limit) break;
      cursor = slice[slice.length - 1].id;
      if (rows.length < batchSize) break;
    }

    return { enqueued };
  }
}
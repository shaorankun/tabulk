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
  llen(key: string): Promise<number>;
  del(key: string): Promise<number>;
};

type BullV4Queue = { client: RedisClient };

@Injectable()
export class BackfillService {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('embed-jobs') private readonly embedQueue: Queue,
  ) {}

  // @nestjs/bull inject bull v4 Queue (không phải bullmq v6) — raw redis là `.client` (ioredis).
  // Cast qua structural type để không phụ thuộc dep `bull` (peer dep của @nestjs/bull, không khai ở package.json).
  async queueClient(): Promise<RedisClient> {
    return (this.embedQueue as unknown as BullV4Queue).client;
  }

  // Trả tabs thiếu embedding, cursor theo id tăng dần (cuid sortable).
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
          // jobId dedup: re-run khi worker chưa drain xong không enqueue lại job đang nằm trong queue (bull v4 bỏ qua jobId trùng)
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
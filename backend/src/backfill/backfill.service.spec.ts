import { Test } from '@nestjs/testing';
import { BackfillService } from './backfill.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { getQueueToken } from '@nestjs/bull';

describe('BackfillService', () => {
  let svc: BackfillService;
  let prisma: { $queryRaw: ReturnType<typeof vi.fn> };
  let queue: { addBulk: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    prisma = { $queryRaw: vi.fn() };
    queue = { addBulk: vi.fn().mockResolvedValue([]) };
    const moduleRef = await Test.createTestingModule({
      providers: [
        BackfillService,
        { provide: PrismaService, useValue: prisma },
        { provide: getQueueToken('embed-jobs'), useValue: queue },
      ],
    }).compile();
    svc = moduleRef.get(BackfillService);
  });

  const row = (id: number, title = `t${id}`) => ({ id: `t${id}`, title, url: `https://x.com/${id}` });

  it('enqueue từng tab thiếu embedding đúng payload worker cần', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([row(1, 'React hooks'), row(2, '"quoted"')]);
    prisma.$queryRaw.mockResolvedValueOnce([]);

    const res = await svc.enqueueMissingEmbeds();

    expect(queue.addBulk).toHaveBeenCalledTimes(1);
    expect(queue.addBulk).toHaveBeenCalledWith([
      { name: 'embed', data: { tabId: 't1', title: 'React hooks', url: 'https://x.com/1' } },
      { name: 'embed', data: { tabId: 't2', title: '"quoted"', url: 'https://x.com/2' } },
    ]);
    expect(res).toEqual({ enqueued: 2 });
  });

  it('cursor tiến theo batch; batch đầy tiếp tục, batch non-full dừng', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([row(1), row(2)]);
    prisma.$queryRaw.mockResolvedValueOnce([row(3)]);

    const res = await svc.enqueueMissingEmbeds({ batchSize: 2 });

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(queue.addBulk).toHaveBeenCalledTimes(2);
    expect(res.enqueued).toBe(3);
  });

  it('dừng đúng ở limit dù chưa hết batch', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([row(1), row(2), row(3)]);
    prisma.$queryRaw.mockResolvedValueOnce([row(4)]);

    const res = await svc.enqueueMissingEmbeds({ batchSize: 3, limit: 4 });

    expect(queue.addBulk).toHaveBeenCalledTimes(2); // 3 + 1
    expect(res.enqueued).toBe(4);
  });

  it('DB trống → không gọi addBulk, trả enqueued 0', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([]);
    const res = await svc.enqueueMissingEmbeds();
    expect(queue.addBulk).not.toHaveBeenCalled();
    expect(res).toEqual({ enqueued: 0 });
  });
});
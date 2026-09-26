# Embed Backfill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enqueue embed jobs for all ~72,972 tabs missing an embedding so the existing compose worker embeds them and split/search use real AI vectors instead of keyword fallback.

**Architecture:** A one-off admin CLI runs inside the backend Nest app context. It scans tabs where `embedding IS NULL` (raw SQL via Prisma `$queryRaw`, cursor-based) and re-uses the **existing** BullMQ `embed-jobs` queue with the exact job shape the worker already consumes (`name: 'embed'`, `data: {tabId, title, url}`) — zero contract change on either side. The compose worker picks the jobs up and the existing callback loop (`POST /internal/vectors/:tabId`) stores vectors.

**Tech Stack:** NestJS, Prisma 5.22 (`$queryRaw` for `Unsupported("vector")` column), BullMQ v6 (`Queue`, `@nestjs/bull`), vitest (backend unit tests).

**Spec:** `docs/superpowers/specs/2026-09-26-embed-pipeline-fix-design.md` (approved). This plan is a follow-up to that spec: worker is now always-on in compose, `INTERNAL_API_KEY` unified, split returns `mode`; the remaining gap is the ~72,972 historical tabs that were never embedded. No new endpoint, no contract change — the backfill just feeds the already-working pipeline.

## Global Constraints

- Queue name must stay `embed-jobs`; job must be `{name: 'embed', data: {tabId, title, url}}` — byte-for-byte what `ai-service/worker.py.parse_job` reads (`fields["name"]`, `json.loads(fields["data"])` then `data["tabId"]`, `data["title"]`, `data["url"]`).
- Do NOT touch `docker-compose.yml`, `worker.py`, `ai-client` contract, extension, or the split/search read path — backfill is feed-only.
- Do not enqueue tabs that already have an embedding (`WHERE embedding IS NULL` only).
- Backend unit tests run via `npm run test` (vitest); full verify = `npm run test` + `npm run test:e2e` + `npm run build` + oxlint.
- Windows/PowerShell repo: scripts run via `C:\Program Files\Git\bin\bash.exe` if shell needed; never invent a dependency the repo doesn't already have (no ts-node/tsx — CLI compiles through `nest build` and runs as `node dist/...`).
- Conventional Commits in Vietnamese style (matches repo history).

## Review Focus

- **Cursor logic under empty/filtered DB:** if `WHERE embedding IS NULL AND id > $cursor` returns 0 rows on the first pass, the loop must stop (no infinite loop, no NULL-cursor crash). A batch shorter than `batchSize` must also terminate.
- **No double-enqueue on re-run:** tabs already embedded (embedding non-NULL) must never be picked up again; a second CLI run should find 0 candidates (`enqueued: 0`).
- **`--limit` semantics:** a small limit (e.g. `--limit 5`) must stop at exactly 5 enqueued across batch boundaries, not enqueue a full extra batch.
- **Job payload integrity:** title/url containing quotes, unicode, or markup must survive `$queryRaw` → `addBulk` (Prisma param binding escapes them; no string interpolation).
- **Stale failed-list references:** after backfill, old job ids in `bull:embed-jobs:failed` are garbage (their hashes were re-enqueued as new jobs). Clearing only the failed LIST (not job hashes) prevents the failed-count from confusing future monitoring.

---

### Task 1: BackfillService — query + enqueue missing tabs

**Files:**
- Create: `backend/src/backfill/backfill.service.ts`
- Create: `backend/src/backfill/backfill.module.ts`
- Modify: `backend/src/app.module.ts` (import `BackfillModule`)
- Test: `backend/src/backfill/backfill.service.spec.ts`

**Interfaces:**
- Consumes: `PrismaService` (global), `@InjectQueue('embed-jobs') Queue` (BullMQ v6, has `addBulk(jobs: {name, data}[]): Promise<Job[]>`).
- Produces: `BackfillService.enqueueMissingEmbeds(opts?: { batchSize?: number; limit?: number }): Promise<{ enqueued: number }>` — used by Task 2 CLI.

- [ ] **Step 1: Write the failing unit test**

```ts
// backend/src/backfill/backfill.service.spec.ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- backfill` in `backend/`
Expected: FAIL — `Cannot find module './backfill.service.js'`

- [ ] **Step 3: Write the implementation**

```ts
// backend/src/backfill/backfill.service.ts
import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service.js';

interface MissingTab {
  id: string;
  title: string;
  url: string;
}

@Injectable()
export class BackfillService {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('embed-jobs') private readonly embedQueue: Queue,
  ) {}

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
        slice.map((r) => ({ name: 'embed', data: { tabId: r.id, title: r.title, url: r.url } })),
      );
      enqueued += slice.length;

      if (limit !== undefined && enqueued >= limit) break;
      cursor = rows[rows.length - 1].id;
      if (rows.length < batchSize) break;
    }

    return { enqueued };
  }
}
```

```ts
// backend/src/backfill/backfill.module.ts
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { BackfillService } from './backfill.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: 'embed-jobs' })],
  providers: [BackfillService],
  exports: [BackfillService],
})
export class BackfillModule {}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- backfill` in `backend/`
Expected: PASS 4 tests

- [ ] **Step 5: Run full unit suite**

Run: `npm run test` in `backend/`
Expected: all pass (14 existing + 4 new = 18)

- [ ] **Step 6: Register module in app.module.ts**

Add `import { BackfillModule } from './backfill/backfill.module.js';` and `BackfillModule` to `imports[]` (after `TabsModule`).

- [ ] **Step 7: Verify build + lint**

Run: `npm run build` and `npx oxlint src/backfill` in `backend/`
Expected: build 0 errors, lint clean

- [ ] **Step 8: Commit**

```bash
git add backend/src/backfill backend/src/app.module.ts
git commit -m "feat(backend): BackfillService enqueue embed cho tab thieu embedding"
```

---

### Task 2: CLI runner — `node dist/...` backfill entry

**Files:**
- Create: `backend/src/backfill/backfill.cli.ts`
- Modify: `backend/package.json` (script `backfill:embed`)
- Test: `backend/src/backfill/backfill.cli.spec.ts`

**Interfaces:**
- Consumes: `BackfillService.enqueueMissingEmbeds(opts)` from Task 1; `NestFactory.createApplicationContext(AppModule)`.
- Produces: npm script `npm run backfill:embed -- --limit 1000` (optional `--batchSize`), prints `{ enqueued }` JSON on completion.

- [ ] **Step 1: Write the failing test**

```ts
// backend/src/backfill/backfill.cli.spec.ts
import { parseArgs } from './backfill.cli.js';

describe('backfill CLI args', () => {
  it('parse limit + batchSize từ argv', () => {
    expect(parseArgs(['--limit', '1000', '--batchSize', '50'])).toEqual({ limit: 1000, batchSize: 50 });
  });
  it('thiếu arg → undefined, không crash', () => {
    expect(parseArgs(['--limit'])).toEqual({ limit: undefined, batchSize: undefined });
    expect(parseArgs([])).toEqual({ limit: undefined, batchSize: undefined });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- backfill.cli` in `backend/`
Expected: FAIL — cannot import `parseArgs` from missing module

- [ ] **Step 3: Write the implementation**

```ts
// backend/src/backfill/backfill.cli.ts
import { BackfillService } from './backfill.service.js';

export function parseArgs(argv: string[]): { limit?: number; batchSize?: number } {
  const read = (name: string) => {
    const i = argv.indexOf(name);
    if (i === -1 || i + 1 >= argv.length) return undefined;
    const n = Number(argv[i + 1]);
    return Number.isFinite(n) ? n : undefined;
  };
  return { limit: read('--limit'), batchSize: read('--batchSize') };
}

async function main() {
  // dynamic import — spec test (backfill.cli.spec.ts) chỉ cần parseArgs,
  // import tĩnh AppModule sẽ boot cả đồ thị Nest khi vitest nạp file này
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../app.module.js');
  const opts = parseArgs(process.argv.slice(2));
  const app = await NestFactory.createApplicationContext(AppModule);
  const svc = app.get(BackfillService);
  const res = await svc.enqueueMissingEmbeds(opts);
  console.log(JSON.stringify(res));
  await app.close();
  process.exit(0);
}

if (process.argv[1]?.endsWith('backfill.cli.js')) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- backfill.cli` in `backend/`
Expected: PASS 2 tests

- [ ] **Step 5: Add npm script**

In `backend/package.json` `scripts`: `"backfill:embed": "node dist/backfill/backfill.cli.js"`

- [ ] **Step 6: Verify build**

Run: `npm run build` in `backend/`
Expected: 0 lỗi; file `dist/backfill/backfill.cli.js` tồn tại.
> Không chạy CLI ở bước này — `createApplicationContext` boot cả DB/Redis; chạy thật để Task 3 (compose gate).

- [ ] **Step 7: Commit**

```bash
git add backend/src/backfill/backfill.cli.ts backend/src/backfill/backfill.cli.spec.ts backend/package.json
git commit -m "feat(backend): CLI backfill embed + npm script backfill:embed"
```

---

### Task 3: Verify backfill e2e trong compose + cleanup failed list

**Files:**
- Modify: `backend/src/backfill/backfill.cli.ts` (add `--cleanup-failed` flag + early-exit main)
- Modify: `backend/src/backfill/backfill.service.ts` (add `queueClient()` helper)
- Modify: `backend/src/backfill/backfill.cli.spec.ts` (add flag parse test)
- Test: `backend/src/backfill/backfill.cli.spec.ts`

**Interfaces:**
- Consumes: redis layout — `bull:embed-jobs:failed` is a LIST of stale job ids (RPUSH'd by worker on retry-exhaust, see `worker.py:_retry_or_fail`); job hashes `bull:embed-jobs:<id>` remain.
- Produces: `--cleanup-failed` clears only the failed LIST (not hashes), returns `{ cleanupFailed: N }` via queue's builtin ioredis connection (`queue.client`).

- [ ] **Step 1: Write the failing test (unit, parseArgs)**

```ts
it('parse cleanup-failed flag', () => {
  expect(parseArgs(['--cleanup-failed'])).toEqual({ cleanupFailed: true, limit: undefined, batchSize: undefined });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- backfill.cli` in `backend/`
Expected: FAIL (flag not parsed)

- [ ] **Step 3: Update parseArgs + add cleanup path in CLI**

```ts
export function parseArgs(argv: string[]): { limit?: number; batchSize?: number; cleanupFailed?: boolean } {
  const read = (name: string) => {
    const i = argv.indexOf(name);
    if (i === -1 || i + 1 >= argv.length) return undefined;
    const n = Number(argv[i + 1]);
    return Number.isFinite(n) ? n : undefined;
  };
  return {
    limit: read('--limit'),
    batchSize: read('--batchSize'),
    // chỉ thêm key khi có flag — giữ 2 test cũ (Task 2) qua khỏi .toEqual vốn không chấp key dư
    ...(argv.includes('--cleanup-failed') ? { cleanupFailed: true } : {}),
  };
}
```

In `main()`, cleanup là early-exit riêng (không chạy enqueue cùng lúc — tránh quit làm ảnh hưởng kết nối queue; reuse queue's own ioredis connection, no new dependency, BullMQ v6 `queue.client`):
```ts
async function main() {
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../app.module.js');
  const opts = parseArgs(process.argv.slice(2));
  const app = await NestFactory.createApplicationContext(AppModule);
  const svc = app.get(BackfillService);

  if (opts.cleanupFailed) {
    const client = await svc.queueClient();
    const failedKey = 'bull:embed-jobs:failed';
    const len = await client.lLen(failedKey);
    await client.del(failedKey);
    console.log(JSON.stringify({ cleanupFailed: len }));
    await app.close();
    process.exit(0);
  }

  const res = await svc.enqueueMissingEmbeds(opts);
  console.log(JSON.stringify(res));
  await app.close();
  process.exit(0);
}
```

Add helper on `BackfillService`:
```ts
async queueClient() {
  return this.embedQueue.client; // Promise<ioredis import('ioredis').Redis> — BullMQ v6 builtin
}
```

> No npm install needed: backend already depends on `bullmq@^6.3.8` (package.json:38) which bundles ioredis; `queue.client` is the documented BullMQ v6 way to get the underlying redis connection. Confirmed `redis` package NOT in backend package.json — do not add it.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm run test -- backfill` + `npm run test` in `backend/`
Expected: PASS (CLI 3 tests, unit 4 tests)

- [ ] **Step 5: Verify full suite before commit**

Run: `npm run test` + `npm run test:e2e` + `npm run build` + `npx oxlint src/backfill` in `backend/`
Expected: all green (unit, e2e 58, build, lint)

- [ ] **Step 6: Commit**

```bash
git add backend/src/backfill
git commit -m "feat(backend): backfill CLI cleanup failed list cũ"
```

- [ ] **Step 7: Chạy backfill thật trong compose (manual gate)**

Backend đang chạy `node dist/main.js` trong container `tab-manager-backend-1` — **cần rebuild image sau khi thêm code**:
1. `docker compose build backend && docker compose up -d backend`
2. Count trước: `SELECT COUNT(*) FILTER (WHERE embedding IS NOT NULL) AS embedded, COUNT(*) AS total FROM "Tab";`
3. Smoke limit nhỏ (qua container, backfill CLI cần REDIS_URL):
   ```
   docker compose exec backend node dist/backfill/backfill.cli.js --limit 20
   ```
   Expected: `{"enqueued":20}`; sau ~60s thì `LLEN bull:embed-jobs:wait` giảm dần và count embedded tăng.
4. Chạy full: `docker compose exec backend node dist/backfill/backfill.cli.js`
   Expected: `{"enqueued":<số còn thiếu>}` (~72,952 sau smoke). Worker embed dần trong nền.
5. Cleanup failed cũ: `docker compose exec backend node dist/backfill/backfill.cli.js --cleanup-failed`
   Expected: `{"cleanupFailed":156}` (hoặc số failed hiện có), sau đó `LLEN bull:embed-jobs:failed` = 0.
6. Verify lại count: embedded tăng đáng kể; không tab nào bị double-enqueue (enqueued lần 2 của cùng tab = 0).

- [ ] **Step 8: Ghi ledger**

Update `.superpowers/sdd/2026-09-26-embed-backfill/progress.md` (hoặc plan-note): số đã backfill, tốc độ worker, thời gian drain. Chỉ ghi số thật từ Step 6.

---

## Self-Review

**1. Spec coverage:** Follow-up của spec pipeline-fix — worker always-on đã xong (Task 5-6 cũ); gap còn lại là backfill tab cũ. Plan này feed pipeline cũ, không mở rộng contract — không yêu cầu mới trong spec, gap đã liệt kê trong backlog. Covered đủ.

**2. Placeholder scan:** Mỗi step đều có code đầy đủ; không có TBD/“add appropriate handling”. Step 7 Task 3 là manual gate, code để chạy. Không placeholder.

**3. Type consistency:** `enqueueMissingEmbeds(opts?: {batchSize?, limit?})` xuất hiện Task 1 (define) và Task 2/3 (consume) — nhất quán. `parseArgs` trả `{limit?, batchSize?, cleanupFailed?}` — Task 2 định nghĩa 2 field, Task 3 thêm field, cả 2 spec sửa đồng bộ. `Queue.addBulk(jobs: {name,data}[])` khớp BullMQ v6. Cleanup dùng `queue.client` (ioredis builtin của BullMQ) — không thêm dependency.

**4. Review Focus:** cursor-dừng → test "batch non-full dừng" + "DB trống" (Task 1); re-run không double-enqueue → query `embedding IS NULL` + gate Step 7.6; `--limit` đúng → test Task 1.3; payload integrity → test Task 1.1 (`"quoted"`); stale failed-list → Task 3. Covered.
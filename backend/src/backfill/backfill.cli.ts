import { BackfillService } from './backfill.service.js';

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

async function main() {
  // dynamic import — spec test (backfill.cli.spec.ts) chỉ cần parseArgs,
  // import tĩnh AppModule sẽ boot cả đồ thị Nest khi vitest nạp file này
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../app.module.js');
  const opts = parseArgs(process.argv.slice(2));
  const app = await NestFactory.createApplicationContext(AppModule);
  const svc = app.get(BackfillService);

  if (opts.cleanupFailed) {
    const client = await svc.queueClient();
    const failedKey = 'bull:embed-jobs:failed';
    const len = await client.llen(failedKey);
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

if (process.argv[1]?.endsWith('backfill.cli.js')) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
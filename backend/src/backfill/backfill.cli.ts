import { BackfillService } from './backfill.service.js';

export function parseArgs(argv: string[]): { limit?: number; batchSize?: number; cleanupFailed?: boolean } {
  const read = (name: string) => {
    const i = argv.indexOf(name);
    if (i === -1 || i + 1 >= argv.length) return undefined;
    const n = Number(argv[i + 1]);
    if (!Number.isInteger(n) || n <= 0) {
      throw new Error(`${name} cần giá trị số nguyên dương, nhận: ${argv[i + 1]}`);
    }
    return n;
  };
  const known = new Set(['--limit', '--batchSize', '--cleanup-failed']);
  for (const a of argv) {
    if (a.startsWith('--') && !known.has(a)) throw new Error(`flag không biết: ${a}`);
  }
  return {
    limit: read('--limit'),
    batchSize: read('--batchSize'),
    // only add the key when the flag is present — keeps the 2 older tests (Task 2) passing
    // since their .toEqual would not accept the extra key
    ...(argv.includes('--cleanup-failed') ? { cleanupFailed: true } : {}),
  };
}

import type { RedisClient } from './backfill.service.js';

export async function cleanupFailed(client: RedisClient): Promise<number> {
  const queuePrefix = 'bull:embed-jobs:';
  const retryPrefix = 'ai-service:retry:embed-jobs:';
  const failedKey = `${queuePrefix}failed`;
  const keyType = await client.type(failedKey);
  let jobIds: string[];
  if (keyType === 'zset') {
    jobIds = await client.zrange(failedKey, 0, -1);
  } else if (keyType === 'list') {
    jobIds = await client.lrange(failedKey, 0, -1);
  } else {
    return 0;
  }

  const keysToDelete = [
    failedKey,
    ...jobIds.flatMap((id) => [`${queuePrefix}${id}`, `${retryPrefix}${id}`]),
  ];
  const CHUNK = 500;
  for (let i = 0; i < keysToDelete.length; i += CHUNK) {
    await client.del(...keysToDelete.slice(i, i + CHUNK));
  }
  return jobIds.length;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  // dynamic import — the spec test (backfill.cli.spec.ts) only needs parseArgs;
  // a static AppModule import would boot the whole Nest graph when vitest loads this file
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../app.module.js');
  const app = await NestFactory.createApplicationContext(AppModule);
  try {
    const svc = app.get(BackfillService);

    if (opts.cleanupFailed) {
      const count = await cleanupFailed(await svc.queueClient());
      console.log(JSON.stringify({ cleanupFailed: count }));
      return;
    }

    const res = await svc.enqueueMissingEmbeds(opts);
    console.log(JSON.stringify(res));
  } finally {
    await app.close();
  }
}

if (process.argv[1]?.endsWith('backfill.cli.js')) {
  main().then(() => {
    process.exitCode = 0;
  }).catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
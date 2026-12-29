import { parseArgs, cleanupFailed } from './backfill.cli.js';

describe('backfill CLI args', () => {
  it('parses limit + batchSize from argv', () => {
    expect(parseArgs(['--limit', '1000', '--batchSize', '50'])).toEqual({ limit: 1000, batchSize: 50 });
  });
  it('missing arg → undefined, no crash', () => {
    expect(parseArgs(['--limit'])).toEqual({ limit: undefined, batchSize: undefined });
    expect(parseArgs([])).toEqual({ limit: undefined, batchSize: undefined });
  });
  it('parses cleanup-failed flag', () => {
    expect(parseArgs(['--cleanup-failed'])).toEqual({ cleanupFailed: true, limit: undefined, batchSize: undefined });
  });
  it('rejects an unknown flag', () => {
    expect(() => parseArgs(['--limitt', '1000'])).toThrow(/flag không biết/);
  });
  it('rejects a non-numeric value (avoids accidentally running the full 74k)', () => {
    expect(() => parseArgs(['--limit', 'abc'])).toThrow(/cần giá trị số/);
  });
  it('rejects zero, negative, and fractional values', () => {
    expect(() => parseArgs(['--limit', '0'])).toThrow(/cần giá trị số/);
    expect(() => parseArgs(['--batchSize', '-5'])).toThrow(/cần giá trị số/);
    expect(() => parseArgs(['--limit', '1.5'])).toThrow(/cần giá trị số/);
  });
});

describe('backfill cleanupFailed', () => {
  it('cleans up ZSET failed keys along with job hashes and retry counters', async () => {
    const client = {
      type: vi.fn().mockResolvedValue('zset'),
      zrange: vi.fn().mockResolvedValue(['embed-t1', 'embed-t2']),
      lrange: vi.fn(),
      del: vi.fn().mockResolvedValue(5),
    };
    const n = await cleanupFailed(client);
    expect(client.type).toHaveBeenCalledWith('bull:embed-jobs:failed');
    expect(client.zrange).toHaveBeenCalledWith('bull:embed-jobs:failed', 0, -1);
    expect(client.del).toHaveBeenCalledWith(
      'bull:embed-jobs:failed',
      'bull:embed-jobs:embed-t1',
      'ai-service:retry:embed-jobs:embed-t1',
      'bull:embed-jobs:embed-t2',
      'ai-service:retry:embed-jobs:embed-t2',
    );
    expect(n).toBe(2);
  });

  it('cleans up legacy LIST failed keys and their job hashes', async () => {
    const client = {
      type: vi.fn().mockResolvedValue('list'),
      zrange: vi.fn(),
      lrange: vi.fn().mockResolvedValue(['embed-t1']),
      del: vi.fn().mockResolvedValue(3),
    };
    const n = await cleanupFailed(client);
    expect(client.lrange).toHaveBeenCalledWith('bull:embed-jobs:failed', 0, -1);
    expect(client.del).toHaveBeenCalledWith(
      'bull:embed-jobs:failed',
      'bull:embed-jobs:embed-t1',
      'ai-service:retry:embed-jobs:embed-t1',
    );
    expect(n).toBe(1);
  });

  it('returns 0 when the failed key does not exist', async () => {
    const client = {
      type: vi.fn().mockResolvedValue('none'),
      zrange: vi.fn(),
      lrange: vi.fn(),
      del: vi.fn(),
    };
    expect(await cleanupFailed(client)).toBe(0);
    expect(client.del).not.toHaveBeenCalled();
  });
});
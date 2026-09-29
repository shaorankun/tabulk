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
});

describe('backfill cleanupFailed', () => {
  it('llen then del the failed list, returns the old count', async () => {
    const client = {
      llen: vi.fn().mockResolvedValue(5),
      del: vi.fn().mockResolvedValue(1),
    };
    const n = await cleanupFailed(client);
    expect(client.llen).toHaveBeenCalledWith('bull:embed-jobs:failed');
    expect(client.del).toHaveBeenCalledWith('bull:embed-jobs:failed');
    expect(n).toBe(5);
  });
});
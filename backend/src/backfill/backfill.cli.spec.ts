import { parseArgs, cleanupFailed } from './backfill.cli.js';

describe('backfill CLI args', () => {
  it('parse limit + batchSize từ argv', () => {
    expect(parseArgs(['--limit', '1000', '--batchSize', '50'])).toEqual({ limit: 1000, batchSize: 50 });
  });
  it('thiếu arg → undefined, không crash', () => {
    expect(parseArgs(['--limit'])).toEqual({ limit: undefined, batchSize: undefined });
    expect(parseArgs([])).toEqual({ limit: undefined, batchSize: undefined });
  });
  it('parse cleanup-failed flag', () => {
    expect(parseArgs(['--cleanup-failed'])).toEqual({ cleanupFailed: true, limit: undefined, batchSize: undefined });
  });
  it('reject flag không biết', () => {
    expect(() => parseArgs(['--limitt', '1000'])).toThrow(/flag không biết/);
  });
  it('reject giá trị không phải số (tránh chạy full 74k vô tình)', () => {
    expect(() => parseArgs(['--limit', 'abc'])).toThrow(/cần giá trị số/);
  });
});

describe('backfill cleanupFailed', () => {
  it('llen rồi del list failed, trả số cũ', async () => {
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
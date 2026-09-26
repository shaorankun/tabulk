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
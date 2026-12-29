import { apiClientFor } from '../shared/apiClient';
import { appendSavings, getSavingsQueue } from '../shared/storage';
import type { SavingsEvent } from '../shared/types';
import { flushSavings, recordReopened, recordSavings } from './savings';

jest.mock('../shared/storage', () => ({
  ...jest.requireActual('../shared/storage'),
  getToken: jest.fn().mockResolvedValue('tok'),
  getSettings: jest.fn().mockResolvedValue({ apiBaseUrl: 'http://localhost:3000' }),
}));
jest.mock('../shared/apiClient', () => ({ apiClientFor: jest.fn() }));

const ev = (id: string, occurredAt = 1): SavingsEvent => ({
  id,
  kind: 'close',
  url: 'https://example.com/',
  domain: 'example.com',
  mb: 90,
  occurredAt,
});

beforeEach(async () => {
  jest.clearAllMocks();
  await chrome.storage.local.clear();
});

test('records a close with the estimate and the bare domain', async () => {
  await recordSavings('close', [{ url: 'https://www.youtube.com/watch?v=1' }]);
  expect(await getSavingsQueue()).toEqual([
    expect.objectContaining({ kind: 'close', domain: 'youtube.com', mb: 320 }),
  ]);
});

test('records the suspended figure when the tab was discarded', async () => {
  await recordSavings('suspend', [{ url: 'https://youtube.com/watch?v=1', discarded: true }]);
  expect((await getSavingsQueue())[0]).toMatchObject({ kind: 'suspend', mb: 40 });
});

test('skips tabs without an http url', async () => {
  await recordSavings('close', [{ url: 'chrome://settings' }, { url: undefined }]);
  expect(await getSavingsQueue()).toEqual([]);
});

test('a reopen carries mb 0', async () => {
  await recordReopened([{ url: 'https://example.com/' }]);
  expect((await getSavingsQueue())[0]).toMatchObject({ kind: 'reopen', mb: 0 });
});

test('flush sends chunks in occurredAt order and removes only sent ids', async () => {
  const postSavings = jest.fn().mockResolvedValue({ accepted: 2, duplicates: 0, reversed: 0 });
  (apiClientFor as jest.Mock).mockReturnValue({ postSavings });
  await appendSavings([ev('b', 2), ev('a', 1)]);
  expect(await flushSavings()).toBe(2);
  expect(postSavings.mock.calls[0][1].map((e: SavingsEvent) => e.id)).toEqual(['a', 'b']);
  expect(await getSavingsQueue()).toEqual([]);
});

test('a failed flush keeps the queue', async () => {
  const postSavings = jest
    .fn()
    .mockRejectedValue(Object.assign(new Error('x'), { kind: 'network' }));
  (apiClientFor as jest.Mock).mockReturnValue({ postSavings });
  await appendSavings([ev('a', 1)]);
  expect(await flushSavings()).toBe(0);
  expect((await getSavingsQueue()).map((e) => e.id)).toEqual(['a']);
});

test('an expired token stops the flush and keeps the queue', async () => {
  const postSavings = jest.fn().mockRejectedValue(Object.assign(new Error('x'), { kind: 'auth' }));
  (apiClientFor as jest.Mock).mockReturnValue({ postSavings });
  await appendSavings([ev('a', 1)]);
  expect(await flushSavings()).toBe(0);
  expect((await getSavingsQueue()).map((e) => e.id)).toEqual(['a']);
});

test('flushes in chunks of 500', async () => {
  const postSavings = jest.fn().mockResolvedValue({ accepted: 500, duplicates: 0, reversed: 0 });
  (apiClientFor as jest.Mock).mockReturnValue({ postSavings });
  const events = Array.from({ length: 501 }, (_v, i) => ev(`e${i}`, i));
  await appendSavings(events);
  expect(await flushSavings()).toBe(501);
  expect(postSavings).toHaveBeenCalledTimes(2);
});

test('drops a single event rejected with HTTP 400 so the queue does not stall', async () => {
  const postSavings = jest
    .fn()
    .mockRejectedValue(Object.assign(new Error('bad url'), { kind: 'server', status: 400 }));
  (apiClientFor as jest.Mock).mockReturnValue({ postSavings });
  await appendSavings([ev('bad', 1)]);
  expect(await flushSavings()).toBe(0);
  expect(await getSavingsQueue()).toEqual([]);
});

test('isolates a 400 poison pill in a mixed batch and delivers the valid event', async () => {
  const badErr = Object.assign(new Error('bad url'), { kind: 'server', status: 400 });
  const postSavings = jest.fn(async (_token: string, batch: SavingsEvent[]) => {
    if (batch.some((item) => item.id === 'bad')) throw badErr;
    return { accepted: batch.length, duplicates: 0, reversed: 0 };
  });
  (apiClientFor as jest.Mock).mockReturnValue({ postSavings });
  await appendSavings([ev('bad', 1), ev('good', 2)]);
  expect(await flushSavings()).toBe(1);
  expect(await getSavingsQueue()).toEqual([]);
});

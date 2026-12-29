import { ensureFlushScheduled, flushIfDirty } from './alarms';

const dispatch = jest.fn().mockResolvedValue({ ok: true, data: {} });
jest.mock('./savings', () => ({ flushSavings: jest.fn().mockResolvedValue(0) }));
jest.mock('../shared/storage', () => ({
  getSettings: jest.fn(),
  getBuffer: jest.fn(),
  getBindings: jest.fn(),
}));

const { getSettings, getBuffer, getBindings } = jest.requireMock('../shared/storage');
const { flushSavings } = jest.requireMock('./savings');

beforeEach(() => {
  jest.clearAllMocks();
  dispatch.mockResolvedValue({ ok: true, data: {} });
  getBindings.mockResolvedValue([]);
});

test('drains SYNC_FLUSH without dirty when the buffer has an item (every mode)', async () => {
  getSettings.mockResolvedValue({ captureMode: 'manual' });
  getBuffer.mockResolvedValue([{ sessionId: 's1', tabs: [], queuedAt: 1 }]);
  await flushIfDirty(dispatch);
  expect(dispatch).toHaveBeenCalledWith({ type: 'SYNC_FLUSH' });
  expect(dispatch).not.toHaveBeenCalledWith({ type: 'CAPTURE_NOW', windowId: expect.anything() });
});

test('sends CAPTURE_NOW then SYNC_FLUSH in auto mode with an empty buffer and dirty', async () => {
  getSettings.mockResolvedValue({ captureMode: 'auto' });
  getBuffer.mockResolvedValue([]);
  getBindings.mockResolvedValue([
    { windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: null },
  ]);
  await flushIfDirty(dispatch);
  expect(dispatch).toHaveBeenCalledWith({ type: 'CAPTURE_NOW', windowId: 1 });
  expect(dispatch).toHaveBeenCalledWith({ type: 'SYNC_FLUSH' });
});

test('captures nothing in auto mode when no binding is dirty', async () => {
  getSettings.mockResolvedValue({ captureMode: 'auto' });
  getBuffer.mockResolvedValue([]);
  getBindings.mockResolvedValue([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
  ]);
  await flushIfDirty(dispatch);
  expect(dispatch).not.toHaveBeenCalledWith({ type: 'CAPTURE_NOW', windowId: expect.anything() });
});

// The dispatcher is a parameter on purpose. It used to be a mocked import of ./handlers,
// which meant the test exercised a module graph that cannot exist in the browser: a
// service worker forbids dynamic import, so the real handler threw on every call while
// this suite stayed green. Injecting it keeps the test on the real graph.
test('the dispatch function is a parameter, not an import of ./handlers', () => {
  expect(flushIfDirty.length).toBe(1);
});

test('flushIfDirty captures every dirty binding, then flushes', async () => {
  getSettings.mockResolvedValue({ captureMode: 'auto', snapshotIntervalSec: 60 });
  getBuffer.mockResolvedValue([]);
  getBindings.mockResolvedValue([
    { windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: null },
    { windowId: 2, sessionId: 's2', dirty: true, lastSyncAt: null },
    { windowId: 3, sessionId: 's3', dirty: false, lastSyncAt: null },
  ]);
  await flushIfDirty(dispatch);
  expect(dispatch.mock.calls.map((c) => c[0])).toEqual([
    { type: 'CAPTURE_NOW', windowId: 1 },
    { type: 'CAPTURE_NOW', windowId: 2 },
    { type: 'SYNC_FLUSH' },
  ]);
});

test('the alarm also flushes the savings queue', async () => {
  getSettings.mockResolvedValue({ captureMode: 'auto' });
  getBuffer.mockResolvedValue([]);
  await flushIfDirty(dispatch);
  expect(flushSavings).toHaveBeenCalled();
});

describe('ensureFlushScheduled', () => {
  beforeEach(() => {
    (chrome.alarms.get as jest.Mock) = jest.fn();
    (chrome.alarms.create as jest.Mock).mockClear();
  });

  test('does not recreate the alarm when the same interval is already scheduled', async () => {
    (chrome.alarms.get as jest.Mock).mockResolvedValueOnce({ name: 'capture-flush', periodInMinutes: 1 });
    await ensureFlushScheduled(60);
    expect(chrome.alarms.create).not.toHaveBeenCalled();
  });

  test('creates the alarm when missing or when periodInMinutes changed', async () => {
    (chrome.alarms.get as jest.Mock).mockResolvedValueOnce(undefined);
    await ensureFlushScheduled(60);
    expect(chrome.alarms.create).toHaveBeenCalledWith('capture-flush', { periodInMinutes: 1 });

    (chrome.alarms.get as jest.Mock).mockResolvedValueOnce({ name: 'capture-flush', periodInMinutes: 1 });
    await ensureFlushScheduled(120);
    expect(chrome.alarms.create).toHaveBeenCalledWith('capture-flush', { periodInMinutes: 2 });
  });
});

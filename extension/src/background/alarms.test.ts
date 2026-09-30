import { flushIfDirty } from './alarms';

const dispatch = jest.fn().mockResolvedValue({ ok: true, data: {} });
jest.mock('../shared/storage', () => ({
  getSettings: jest.fn(),
  getBuffer: jest.fn(),
}));

const { getSettings, getBuffer } = jest.requireMock('../shared/storage');

beforeEach(() => {
  jest.clearAllMocks();
  dispatch.mockResolvedValue({ ok: true, data: {} });
});

test('drains SYNC_FLUSH without dirty when the buffer has an item (every mode)', async () => {
  getSettings.mockResolvedValue({ captureMode: 'manual' });
  getBuffer.mockResolvedValue([{ sessionId: 's1', tabs: [], queuedAt: 1 }]);
  await flushIfDirty(dispatch);
  expect(dispatch).toHaveBeenCalledWith({ type: 'SYNC_FLUSH' });
  expect(dispatch).not.toHaveBeenCalledWith({ type: 'CAPTURE_NOW' });
});

test('sends CAPTURE_NOW then SYNC_FLUSH in auto mode with an empty buffer and dirty', async () => {
  getSettings.mockResolvedValue({ captureMode: 'auto' });
  getBuffer.mockResolvedValue([]);
  dispatch.mockResolvedValueOnce({ ok: true, data: { dirty: true } });
  await flushIfDirty(dispatch);
  expect(dispatch).toHaveBeenCalledWith({ type: 'CAPTURE_NOW' });
  expect(dispatch).toHaveBeenCalledWith({ type: 'SYNC_FLUSH' });
});

test('does nothing in auto mode when not dirty', async () => {
  getSettings.mockResolvedValue({ captureMode: 'auto' });
  getBuffer.mockResolvedValue([]);
  dispatch.mockResolvedValueOnce({ ok: true, data: { dirty: false } });
  await flushIfDirty(dispatch);
  expect(dispatch).not.toHaveBeenCalledWith({ type: 'CAPTURE_NOW' });
  expect(dispatch).not.toHaveBeenCalledWith({ type: 'SYNC_FLUSH' });
});

// The dispatcher is a parameter on purpose. It used to be a mocked import of ./handlers,
// which meant the test exercised a module graph that cannot exist in the browser: a
// service worker forbids dynamic import, so the real handler threw on every call while
// this suite stayed green. Injecting it keeps the test on the real graph.
test('the dispatch function is a parameter, not an import of ./handlers', () => {
  expect(flushIfDirty.length).toBe(1);
});

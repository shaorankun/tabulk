import { flushIfDirty } from './alarms';

const handleMessage = jest.fn().mockResolvedValue({ ok: true, data: {} });
jest.mock('./handlers', () => ({
  handleMessage: (...a: unknown[]) => handleMessage(...a),
}));
jest.mock('../shared/storage', () => ({
  getSettings: jest.fn(),
  getBuffer: jest.fn(),
}));

const { getSettings, getBuffer } = jest.requireMock('../shared/storage');

beforeEach(() => {
  jest.clearAllMocks();
});

test('drains SYNC_FLUSH without dirty when the buffer has an item (every mode)', async () => {
  getSettings.mockResolvedValue({ captureMode: 'manual' });
  getBuffer.mockResolvedValue([{ sessionId: 's1', tabs: [], queuedAt: 1 }]);
  await flushIfDirty();
  expect(handleMessage).toHaveBeenCalledWith({ type: 'SYNC_FLUSH' });
  expect(handleMessage).not.toHaveBeenCalledWith({ type: 'CAPTURE_NOW' });
});

test('sends CAPTURE_NOW then SYNC_FLUSH in auto mode with an empty buffer and dirty', async () => {
  getSettings.mockResolvedValue({ captureMode: 'auto' });
  getBuffer.mockResolvedValue([]);
  handleMessage.mockResolvedValueOnce({ ok: true, data: { dirty: true } });
  await flushIfDirty();
  expect(handleMessage).toHaveBeenCalledWith({ type: 'CAPTURE_NOW' });
  expect(handleMessage).toHaveBeenCalledWith({ type: 'SYNC_FLUSH' });
});

test('does nothing in auto mode when not dirty', async () => {
  getSettings.mockResolvedValue({ captureMode: 'auto' });
  getBuffer.mockResolvedValue([]);
  handleMessage.mockResolvedValueOnce({ ok: true, data: { dirty: false } });
  await flushIfDirty();
  expect(handleMessage).not.toHaveBeenCalledWith({ type: 'CAPTURE_NOW' });
  expect(handleMessage).not.toHaveBeenCalledWith({ type: 'SYNC_FLUSH' });
});
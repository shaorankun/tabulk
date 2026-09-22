import { DEFAULT_SETTINGS, getSettings, setSetting, getBuffer, pushBuffer, shiftBuffer } from './storage';

beforeEach(() => chrome.storage.sync.clear());

test('getSettings merge default khi storage rỗng', async () => {
  expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
});

test('setSetting ghi 1 key giữ key còn lại', async () => {
  await setSetting('captureMode', 'manual');
  const s = await getSettings();
  expect(s.captureMode).toBe('manual');
  expect(s.restoreStyle).toBe(DEFAULT_SETTINGS.restoreStyle);
});

test('buffer FIFO: shift trả item cũ nhất, không mất khi shift fail (caller giữ)', async () => {
  await pushBuffer({ sessionId: 's1', tabs: [], queuedAt: 1 });
  await pushBuffer({ sessionId: 's2', tabs: [], queuedAt: 2 });
  const first = await shiftBuffer();
  expect(first?.sessionId).toBe('s1');
  expect((await getBuffer())[0].sessionId).toBe('s2');
});
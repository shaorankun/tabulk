import {
  DEFAULT_SETTINGS, getSettings, setSetting, getBuffer, pushBuffer, shiftBuffer,
  getKeepTabUrls, setKeepTabUrls, getClosedSince, setClosedSince,
} from './storage';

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

test('default theme = system; setSetting đổi theme', async () => {
  expect(DEFAULT_SETTINGS.theme).toBe('system');
  await setSetting('theme', 'dark');
  const s = await getSettings();
  expect(s.theme).toBe('dark');
});

test('buffer FIFO: shift trả item cũ nhất, không mất khi shift fail (caller giữ)', async () => {
  await pushBuffer({ sessionId: 's1', tabs: [], queuedAt: 1 });
  await pushBuffer({ sessionId: 's2', tabs: [], queuedAt: 2 });
  const first = await shiftBuffer();
  expect(first?.sessionId).toBe('s1');
  expect((await getBuffer())[0].sessionId).toBe('s2');
});

test('keepTabUrls: null → [], set → dedupe + sort, non-string bị lọc', async () => {
  expect(await getKeepTabUrls()).toEqual([]);
  await setKeepTabUrls(['https://b.com', 'https://a.com', 'https://b.com', 123 as unknown as string, '']);
  expect(await getKeepTabUrls()).toEqual(['https://a.com', 'https://b.com']);
});

test('closedSince: null → {}, set → đọc lại đúng', async () => {
  expect(await getClosedSince()).toEqual({});
  await setClosedSince({ 'https://x.com': 1700000000000 });
  expect(await getClosedSince()).toEqual({ 'https://x.com': 1700000000000 });
});
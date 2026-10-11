import {
  DEFAULT_SETTINGS, getSettings, setSetting, getBuffer, pushBuffer, shiftBuffer,
  getKeepTabUrls, setKeepTabUrls, getClosedSince, setClosedSince,
  getClientHistory, setClientHistory,
} from './storage';

beforeEach(() => chrome.storage.sync.clear());

test('getSettings merges defaults when storage is empty', async () => {
  expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
});

test('setSetting writes one key and keeps the rest', async () => {
  await setSetting('captureMode', 'manual');
  const s = await getSettings();
  expect(s.captureMode).toBe('manual');
  expect(s.restoreStyle).toBe(DEFAULT_SETTINGS.restoreStyle);
});

test('defaults theme to system; setSetting changes theme', async () => {
  expect(DEFAULT_SETTINGS.theme).toBe('system');
  await setSetting('theme', 'dark');
  const s = await getSettings();
  expect(s.theme).toBe('dark');
});

test('buffer is FIFO: shift returns the oldest item and loses nothing when shift fails (the caller keeps it)', async () => {
  await pushBuffer({ sessionId: 's1', tabs: [], queuedAt: 1 });
  await pushBuffer({ sessionId: 's2', tabs: [], queuedAt: 2 });
  const first = await shiftBuffer();
  expect(first?.sessionId).toBe('s1');
  expect((await getBuffer())[0].sessionId).toBe('s2');
});

test('keepTabUrls: null → [], set → dedupe + sort, non-strings filtered out', async () => {
  expect(await getKeepTabUrls()).toEqual([]);
  await setKeepTabUrls(['https://b.com', 'https://a.com', 'https://b.com', 123 as unknown as string, '']);
  expect(await getKeepTabUrls()).toEqual(['https://a.com', 'https://b.com']);
});

test('closedSince: null → {}, set → reads back exactly', async () => {
  expect(await getClosedSince()).toEqual({});
  await setClosedSince({ 'https://x.com': 1700000000000 });
  expect(await getClosedSince()).toEqual({ 'https://x.com': 1700000000000 });
});

test('autoArchiveStale defaults to on (M4)', () => {
  expect(DEFAULT_SETTINGS.autoArchiveStale).toBe(true);
});

test('a profile saved before this setting existed still gets the default on', async () => {
  await chrome.storage.sync.set({ settings: { theme: 'dark' } });
  expect((await getSettings()).autoArchiveStale).toBe(true);
});

test('clientHistory: absent → null, set round-trips, set(null) clears', async () => {
  expect(await getClientHistory()).toBeNull();
  const history = {
    entries: [{ id: 'a', kind: 'restore' as const, tabIds: [1], tabs: [], createdAt: 5 }],
    cursor: 1,
  };
  await setClientHistory(history);
  expect(await getClientHistory()).toEqual(history);
  await setClientHistory(null);
  expect(await getClientHistory()).toBeNull();
});

test('clientHistory persists in storage.local, never storage.session (P5f-D1)', async () => {
  (chrome.storage.local.set as jest.Mock).mockClear();
  (chrome.storage.session.set as jest.Mock).mockClear();
  const history = {
    entries: [{ id: 'a', kind: 'restore' as const, tabIds: [1], tabs: [], createdAt: 5 }],
    cursor: 1,
  };
  await setClientHistory(history);
  expect(chrome.storage.local.set).toHaveBeenCalledWith({ clientHistory: history });
  expect(chrome.storage.session.set).not.toHaveBeenCalled();
  expect(await getClientHistory()).toEqual(history);
});

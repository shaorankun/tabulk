import {
  DEFAULT_SETTINGS, getSettings, setSetting, getBuffer, pushBuffer, shiftBuffer,
  removeBufferItem, ACCOUNT_LOCAL_KEYS, clearAccountData, normalizeApiBaseUrl,
  getKeepTabUrls, setKeepTabUrls, getClosedSince, setClosedSince,
  getClientHistory, setClientHistory,
  getBindingForWindow, getBindingForSession, clearAllBindings, getSessionKeep,
  setSessionKeep, seedSessionKeep, getSessionClosedSince, setSessionClosedSince,
  getMaintenanceBySession, setSessionReport, updateBindings,
  appendSavings, dropSavings, getSavingsQueue, SAVINGS_QUEUE_MAX,
  setRestoreCursor, getRestoreCursor,
  removeBindingForWindow, isStateRefreshChange,
} from './storage';
import type { SavingsEvent, WindowBinding } from './types';
beforeEach(async () => {
  await chrome.storage.sync.clear();
  await chrome.storage.local.clear();
  await chrome.storage.session.clear();
});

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

test('suspendBackgroundTabs defaults to on (LS2)', () => {
  expect(DEFAULT_SETTINGS.suspendBackgroundTabs).toBe(true);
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

test('session keep round-trips and leaves other sessions alone', async () => {
  await setSessionKeep('s1', ['https://b.com', 'https://a.com', 'https://b.com']);
  await setSessionKeep('s2', ['https://c.com']);
  expect(await getSessionKeep('s1')).toEqual(['https://a.com', 'https://b.com']);
  expect(await getSessionKeep('s2')).toEqual(['https://c.com']);
});

test('seedSessionKeep intersects the legacy keep set once, then stops seeding', async () => {
  await setKeepTabUrls(['https://a.com', 'https://other.com']);
  await seedSessionKeep('s1', ['https://a.com', 'https://b.com']);
  expect(await getSessionKeep('s1')).toEqual(['https://a.com']);
  await setKeepTabUrls(['https://a.com', 'https://b.com']);
  await seedSessionKeep('s1', ['https://a.com', 'https://b.com']);
  expect(await getSessionKeep('s1')).toEqual(['https://a.com']);
});

test('closedSinceBySession round-trips per session', async () => {
  await setSessionClosedSince('s1', { 'https://a.com': 1 });
  await setSessionClosedSince('s2', { 'https://b.com': 2 });
  expect(await getSessionClosedSince('s1')).toEqual({ 'https://a.com': 1 });
  expect(await getSessionClosedSince('s2')).toEqual({ 'https://b.com': 2 });
  expect(await getSessionClosedSince('s3')).toEqual({});
});

test('maintenanceBySession caps at the ten most recent reports', async () => {
  for (let i = 0; i < 12; i++) {
    await setSessionReport(`s${i}`, {
      duplicates: [], staleTabs: [], staleThresholdDays: 30, generatedAt: i, liveDuplicates: [],
    });
  }
  const map = await getMaintenanceBySession();
  expect(Object.keys(map)).toHaveLength(10);
  expect(map.s0).toBeUndefined();
  expect(map.s1).toBeUndefined();
  expect(map.s11).toBeDefined();
});

test('binding lookups ignore a null sessionId and clearAllBindings empties the store', async () => {
  await chrome.storage.local.set({
    windowBindings: [
      { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
      { windowId: 2, sessionId: null, dirty: false, lastSyncAt: null },
    ],
  });
  expect(await getBindingForWindow(1)).toMatchObject({ sessionId: 's1' });
  expect(await getBindingForSession('s1')).toMatchObject({ windowId: 1 });
  expect(await getBindingForSession('nope')).toBeNull();
  await clearAllBindings();
  expect((await chrome.storage.local.get('windowBindings')).windowBindings).toEqual([]);
});

test('updateBindings serialises concurrent passes so neither write is lost', async () => {
  await chrome.storage.local.set({
    windowBindings: [{ windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null }],
  });
  const add = (windowId: number) => (list: WindowBinding[]) => [
    ...list,
    { windowId, sessionId: `s${windowId}`, dirty: false, lastSyncAt: null },
  ];
  // Two writers moments apart: Chrome fires every tabs.onRemoved of a closing window before
  // windows.onRemoved, and both read-modify-write the same list.
  await Promise.all([updateBindings(add(2)), updateBindings(add(3))]);
  const stored = (await chrome.storage.local.get('windowBindings')).windowBindings as {
    windowId: number;
  }[];
  expect(stored.map((b) => b.windowId)).toEqual([1, 2, 3]);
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

describe('savings queue', () => {
  const ev = (id: string, occurredAt = 1): SavingsEvent => ({
    id,
    kind: 'close',
    url: 'https://example.com/',
    domain: 'example.com',
    mb: 90,
    occurredAt,
  });

  test('appends events in order', async () => {
    await appendSavings([ev('a'), ev('b')]);
    expect((await getSavingsQueue()).map((e) => e.id)).toEqual(['a', 'b']);
  });

  test('caps the queue by dropping the oldest', async () => {
    const many = Array.from({ length: SAVINGS_QUEUE_MAX + 2 }, (_v, i) => ev(`e${i}`));
    await appendSavings(many);
    const queue = await getSavingsQueue();
    expect(queue).toHaveLength(SAVINGS_QUEUE_MAX);
    expect(queue[0].id).toBe('e2');
  });

  test('drop removes exactly the given ids', async () => {
    await appendSavings([ev('a'), ev('b'), ev('c')]);
    await dropSavings(['b']);
    expect((await getSavingsQueue()).map((e) => e.id)).toEqual(['a', 'c']);
  });

  test('concurrent appends do not lose an event', async () => {
    await Promise.all([appendSavings([ev('a')]), appendSavings([ev('b')])]);
    expect((await getSavingsQueue()).map((e) => e.id)).toEqual(['a', 'b']);
  });
});

describe('syncBuffer concurrency and item removal', () => {
  test('concurrent pushBuffer calls do not lose items', async () => {
    await Promise.all([
      pushBuffer({ sessionId: 's1', tabs: [{ title: 'A', url: 'https://a.com' }], queuedAt: 1 }),
      pushBuffer({ sessionId: 's2', tabs: [{ title: 'B', url: 'https://b.com' }], queuedAt: 2 }),
    ]);
    const buf = await getBuffer();
    expect(buf.map((item) => item.sessionId).sort()).toEqual(['s1', 's2']);
  });

  test('removeBufferItem deletes only the matching entry', async () => {
    const first = { sessionId: 's1', tabs: [{ title: 'A', url: 'https://a.com' }], queuedAt: 1 };
    const second = { sessionId: 's2', tabs: [{ title: 'B', url: 'https://b.com' }], queuedAt: 2 };
    await pushBuffer(first);
    await pushBuffer(second);
    await removeBufferItem(first);
    expect(await getBuffer()).toEqual([second]);
  });
});

describe('normalizeApiBaseUrl', () => {
  test.each([
    ['https://api.example.com/', 'https://api.example.com'],
    ['https://api.example.com/v1///', 'https://api.example.com/v1'],
    ['http://localhost:3000/', 'http://localhost:3000'],
    ['http://127.0.0.1:8080', 'http://127.0.0.1:8080'],
    ['http://[::1]:3000/', 'http://[::1]:3000'],
  ])('normalizes %s to %s', (input, expected) => {
    expect(normalizeApiBaseUrl(input)).toBe(expected);
  });

  test.each([
    '',
    '   ',
    null,
    'not-a-url',
    'http://example.com',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'https://user:pass@example.com',
    'https://example.com?a=1',
    'https://example.com#frag',
  ])('rejects %s', (input) => {
    expect(normalizeApiBaseUrl(input)).toBeNull();
  });
});

test('clearAccountData wipes all account-scoped local keys and session cursor, preserving sync settings', async () => {
  await setSetting('lang', 'en');
  await chrome.storage.local.set({
    windowBindings: [{ windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: null }],
    syncBuffer: [{ sessionId: 's1', tabs: [], queuedAt: 1 }],
    savingsQueue: [{ id: 'ev1', kind: 'close', url: 'https://a.com', domain: 'a.com', mb: 50, occurredAt: 1 }],
    clientHistory: { entries: [], cursor: 0 },
    keepBySession: { s1: ['https://a.com'] },
    closedSinceBySession: { s1: { 'https://a.com': 1 } },
    maintenanceBySession: { s1: { duplicates: [], staleTabs: [], staleThresholdDays: 30, generatedAt: 1, liveDuplicates: [] } },
    keepTabUrls: ['https://a.com'],
    closedSince: { 'https://a.com': 1 },
    sessionTouchedAt: 123,
  });
  await setRestoreCursor({
    sessionId: 's1',
    style: 'native',
    windowId: 1,
    groups: [],
    tabCursor: 1,
    total: 3,
    status: 'running',
  });

  await clearAccountData();

  const local = await chrome.storage.local.get([...ACCOUNT_LOCAL_KEYS]);
  expect(local).toEqual({});
  expect(await getRestoreCursor()).toBeNull();
  expect((await getSettings()).lang).toBe('en');
});

test('removeBindingForWindow drops only the targeted window binding', async () => {
  await chrome.storage.local.set({
    windowBindings: [
      { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
      { windowId: 2, sessionId: 's2', dirty: false, lastSyncAt: null },
    ],
  });
  await removeBindingForWindow(1);
  expect((await chrome.storage.local.get('windowBindings')).windowBindings).toEqual([
    { windowId: 2, sessionId: 's2', dirty: false, lastSyncAt: null },
  ]);
});

test('isStateRefreshChange filters to UI-relevant keys and ignores session area', () => {
  expect(isStateRefreshChange({ settings: {} }, 'sync')).toBe(true);
  expect(isStateRefreshChange({ windowBindings: {} }, 'local')).toBe(true);
  expect(isStateRefreshChange({ token: {} }, 'local')).toBe(true);
  expect(isStateRefreshChange({ sessionTouchedAt: {} }, 'local')).toBe(true);
  expect(isStateRefreshChange({ keepBySession: {} }, 'local')).toBe(true);
  expect(isStateRefreshChange({ windowBindings: {} })).toBe(true);
  expect(isStateRefreshChange({ windowBindings: {} }, 'session')).toBe(false);
  expect(isStateRefreshChange({ restoreCursor: {} }, 'session')).toBe(false);
  expect(isStateRefreshChange({ savingsQueue: {} }, 'local')).toBe(false);
  expect(isStateRefreshChange({ syncBuffer: {} }, 'local')).toBe(false);
  expect(isStateRefreshChange({ maintenanceBySession: {} }, 'local')).toBe(false);
  expect(isStateRefreshChange({ clientHistory: {} }, 'local')).toBe(false);
});

import { handleMessage } from './handlers';
import {
  getClientHistory,
  setClientHistory,
  appendSavings,
  getSavingsQueue,
} from '../shared/storage';
import type { SplitResult } from '../shared/apiClient';

jest.mock('../shared/chromeAdapter', () => ({
  chromeAdapter: {
    queryWindowTabs: jest.fn().mockResolvedValue([
      { title: 'a', url: 'https://a.com' },
      { title: 'b', url: 'https://b.com' },
      { title: 'c', url: 'https://c.com' },
    ]),
    // Empty by default so every captured tab stays ungrouped, exactly as before
    // this method existed. Without the method at all, capture.ts throws inside
    // its try/catch and degrades - which is the path the other CAPTURE_NOW tests
    // would silently end up testing instead of the grouped one.
    queryWindowGroups: jest.fn().mockResolvedValue([]),
  },
}));
jest.mock('../shared/apiClient', () => ({
  apiClientFor: jest.fn().mockReturnValue({
    syncMerge: jest.fn().mockResolvedValue({ added: 3, duplicates: 0, total: 3 }),
    getSessions: jest.fn().mockResolvedValue([]),
    getSession: jest.fn().mockResolvedValue({
      id: 's1',
      name: 'S1',
      updatedAt: 0,
      groups: [{ id: 'g', name: 'G', tabs: [] }],
    }),
    moveTab: jest.fn().mockResolvedValue({ id: 't1', title: 'T', url: 'https://t.com', groupId: 'g2' }),
    reorderGroup: jest.fn().mockResolvedValue(undefined),
    deleteTab: jest.fn().mockResolvedValue(undefined),
    getOperations: jest.fn().mockResolvedValue([]),
    undoOperation: jest.fn().mockResolvedValue({ ok: true, kind: 'tab-delete' }),
    splitGroup: jest.fn().mockResolvedValue({
      session: {
        id: 's1', name: 'S1', updatedAt: 0,
        groups: [{ id: 'g1', name: 'G1', tabs: [] }, { id: 'g2', name: 'schema', tabs: [] }],
      },
      mode: 'ai',
    }),
    search: jest.fn().mockResolvedValue([
      { id: 't1', title: 'GitHub', url: 'https://github.com', sessionId: 's1', sessionName: 'S1' },
    ]),
    createSession: jest.fn().mockResolvedValue({ id: 'new1', name: 'Strays' }),
    renameSession: jest.fn().mockResolvedValue({ id: 's1', name: 'S1 rename', updatedAt: 0 }),
    createGroup: jest.fn().mockResolvedValue({ id: 'gx' }),
    renameGroup: jest.fn().mockResolvedValue(undefined),
    deleteGroup: jest.fn().mockResolvedValue(undefined),
    deleteSession: jest.fn().mockResolvedValue(undefined),
    exportSession: jest.fn().mockResolvedValue({ session: { name: 'Work' }, groups: [] }),
    importSession: jest.fn(),
    postSavings: jest.fn().mockResolvedValue({ accepted: 1, duplicates: 0, reversed: 0 }),
    getSavingsSummary: jest.fn().mockResolvedValue({
      totalMb: 0, todayMb: 0, last7Mb: 0, firstEventAt: null, daily: [], topDomains: [],
    }),
  }),
}));
jest.mock('../shared/storage', () => ({
  ...jest.requireActual('../shared/storage'),
  getToken: jest.fn().mockResolvedValue('tok'),
  getBindings: jest.fn().mockResolvedValue([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
  ]),
  getBindingForSession: jest.fn().mockResolvedValue({
    windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null, observedUrls: [],
  }),
  clearToken: jest.fn(),
}));

beforeEach(() => {
  jest.clearAllMocks();
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    { id: 10, url: 'https://a.com' },
    { id: 11, url: 'https://x.com' },
  ]);
  (chrome.windows.getCurrent as jest.Mock).mockResolvedValue({ id: 1 });
  (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 1 });
  (chrome.action as any) = { setBadgeText: jest.fn(), setBadgeBackgroundColor: jest.fn() };
  if (!(chrome.tabs as any).group) (chrome.tabs as any).group = jest.fn().mockResolvedValue(7);
  if (!(chrome as any).tabGroups) (chrome as any).tabGroups = { update: jest.fn().mockResolvedValue({}) };
});

test('CAPTURE_NOW: capture → mergeTabs → apiClient.syncMerge (deletes nothing)', async () => {
  const res = await handleMessage({ type: 'CAPTURE_NOW' });
  expect(res).toEqual({ ok: true, data: { added: 3, duplicates: 0, total: 3 } });
});

describe('a binding write that races a load', () => {
  const storageMocks = () => jest.requireMock('../shared/storage') as any;
  let original: () => Promise<unknown>;

  beforeEach(() => {
    original = storageMocks().getBindings.getMockImplementation();
    storageMocks().getBindings.mockImplementation(async () =>
      ((await chrome.storage.local.get('windowBindings')).windowBindings as unknown[]) ?? []);
  });

  afterEach(async () => {
    storageMocks().getBindings.mockImplementation(original);
    // The handlers now read the store directly too, so no seeded binding may outlive these tests.
    await chrome.storage.local.remove('windowBindings');
  });

  test('a capture that outlives a load never puts the old binding back', async () => {
    await storageMocks().setBindings([
      { windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: null, observedUrls: [] },
    ]);

    const m = (await import('../shared/apiClient')).apiClientFor;
    const client = m('http://localhost:3000');
    let release: (() => void) | undefined;
    (client.getSession as jest.Mock).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ id: 's1', name: 'S1', updatedAt: 0, groups: [{ id: 'g', name: 'G', tabs: [] }] });
        }),
    );

    const capture = handleMessage({ type: 'CAPTURE_NOW' }, 1);
    while (!release) await new Promise((r) => setTimeout(r, 1));

    // The popup's LOAD_SESSION rebinds this window while the capture is still in flight.
    await storageMocks().setBindings([
      { windowId: 1, sessionId: 's2', dirty: false, lastSyncAt: null, observedUrls: [] },
    ]);
    release();
    await capture;

    const stored = (await chrome.storage.local.get('windowBindings')).windowBindings as any[];
    expect(stored).toHaveLength(1);
    expect(stored[0].sessionId).toBe('s2');
    // Only the capture's own read: cleanup and the sweep must not run against the new window.
    expect(client.getSession).toHaveBeenCalledTimes(1);
  });

  test('cleanup for the outgoing session never stamps its observation onto the rebind', async () => {
    await storageMocks().setBindings([
      { windowId: 1, sessionId: 's2', dirty: false, lastSyncAt: null, observedUrls: [] },
    ]);
    // The binding read before the load still names s1 with an empty observation.
    storageMocks().getBindingForSession.mockResolvedValueOnce({
      windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null, observedUrls: [],
    });

    const m = (await import('../shared/apiClient')).apiClientFor;
    const client = m('http://localhost:3000');
    let release: (() => void) | undefined;
    (client.getSession as jest.Mock).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ id: 's1', name: 'S1', updatedAt: 0, groups: [{ id: 'g', name: 'G', tabs: [] }] });
        }),
    );

    const get = handleMessage({ type: 'GET_SESSION', sessionId: 's1' } as any);
    while (!release) await new Promise((r) => setTimeout(r, 1));
    release();
    await get;

    const stored = (await chrome.storage.local.get('windowBindings')).windowBindings as any[];
    expect(stored[0].sessionId).toBe('s2');
    expect(stored[0].observedUrls).toEqual([]);
  });
});

test('GET_STATE loads the real sessions from apiClient.getSessions when a token is present', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSessions as jest.Mock).mockResolvedValueOnce([
    { id: 's1', name: 'S1', updatedAt: 1700000000000 },
  ]);
  const res = await handleMessage({ type: 'GET_STATE' });
  expect(res.ok).toBe(true);
  expect((res as any).data.sessions).toEqual([
    { id: 's1', name: 'S1', updatedAt: 1700000000000 },
  ]);
});

test('GET_STATE groupCount = the groupCount of the session bound to the current window', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSessions as jest.Mock).mockResolvedValueOnce([
    { id: 's1', name: 'S1', updatedAt: 1700000000000, tabCount: 2, groupCount: 3 },
    { id: 's2', name: 'S2', updatedAt: 1700000000000, tabCount: 5, groupCount: 1 },
  ]);
  const { getBindings } = jest.requireMock('../shared/storage');
  (getBindings as jest.Mock).mockResolvedValueOnce([{ windowId: 1, sessionId: 's2', dirty: false, lastSyncAt: null }]);
  const res = await handleMessage({ type: 'GET_STATE' });
  expect(res.ok).toBe(true);
  expect((res as any).data.groupCount).toBe(1);
});

test('SESSION_SAVE_WINDOW creates a session and binds the window to it', async () => {
  await chrome.storage.local.remove('windowBindings');
  const res = await handleMessage({ type: 'SESSION_SAVE_WINDOW' }, 1);
  expect((res as any).data.sessionId).toBe('new1');
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  expect(client.createSession).toHaveBeenCalledWith('tok', expect.stringMatching(/^Window /));
  expect(client.syncMerge).toHaveBeenCalledWith('tok', 'new1', expect.any(Array));
  const stored = (await chrome.storage.local.get('windowBindings')).windowBindings;
  expect(stored).toEqual([
    expect.objectContaining({ windowId: 1, sessionId: 'new1', dirty: false }),
  ]);
});

test('SESSION_SAVE_WINDOW replaces the binding the window already had', async () => {
  await chrome.storage.local.set({
    windowBindings: [{ windowId: 1, sessionId: 'old', dirty: true, lastSyncAt: 42 }],
  });
  const res = await handleMessage({ type: 'SESSION_SAVE_WINDOW' });
  expect(res.ok).toBe(true);
  const stored = (await chrome.storage.local.get('windowBindings')).windowBindings;
  expect(stored).toEqual([
    expect.objectContaining({ windowId: 1, sessionId: 'new1', dirty: false }),
  ]);
});

test('SESSION_SAVE_WINDOW refuses a window with no tabs and binds nothing', async () => {
  await chrome.storage.local.clear();
  const { chromeAdapter } = jest.requireMock('../shared/chromeAdapter');
  (chromeAdapter.queryWindowTabs as jest.Mock).mockResolvedValueOnce([]);
  const res = await handleMessage({ type: 'SESSION_SAVE_WINDOW' });
  expect(res).toEqual({ ok: false, error: 'no-tabs' });
  const stored = (await chrome.storage.local.get('windowBindings')).windowBindings;
  expect(stored).toBeUndefined();
});

test('GET_STATE does not fail when getSessions hits a network error → sessions: []', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSessions as jest.Mock).mockRejectedValueOnce({ kind: 'network' });
  const res = await handleMessage({ type: 'GET_STATE' });
  expect(res.ok).toBe(true);
  expect((res as any).data.sessions).toEqual([]);
});

test('GET_STATE clears the token and treats it as logged-out when getSessions returns an auth error', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSessions as jest.Mock).mockRejectedValueOnce({ kind: 'auth' });
  const { clearToken } = jest.requireMock('../shared/storage');
  const res = await handleMessage({ type: 'GET_STATE' });
  expect(res.ok).toBe(true);
  expect((res as any).data.tokenPresent).toBe(false);
  expect(clearToken).toHaveBeenCalled();
});

test('GET_STATE returns open urls per loaded session, not per url', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 10, url: 'https://a.com' }]);
  const res = await handleMessage({ type: 'GET_STATE' });
  expect(res.ok).toBe(true);
  expect((res as any).data.openUrlsBySession).toEqual({ s1: ['https://a.com'] });
});

test('unknown type → {ok:false,error}', async () => {
  const res = await handleMessage({ type: 'NOPE' } as any);
  expect(res).toEqual({ ok: false, error: 'unknown message' });
});

test('AUTH_LOGOUT deletes the token, clears all account-scoped data, and clears the badge', async () => {
  const {
    pushBuffer,
    getBuffer,
    clearToken,
    setSetting,
    getSettings,
    setRestoreCursor,
    getRestoreCursor,
    ACCOUNT_LOCAL_KEYS,
  } = jest.requireMock('../shared/storage');
  await setSetting('theme', 'dark');
  await pushBuffer({ sessionId: 's1', tabs: [{ title: 'queued', url: 'https://q.com' }], queuedAt: 1 });
  await appendSavings([{ id: 'ev-logout', kind: 'close', url: 'https://q.com', domain: 'q.com', mb: 50, occurredAt: 1 }]);
  await setClientHistory({ entries: [], cursor: 0 });
  await chrome.storage.local.set({
    windowBindings: [{ windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: null }],
    keepBySession: { s1: ['https://q.com'] },
    closedSinceBySession: { s1: { 'https://q.com': 1 } },
    maintenanceBySession: { s1: { duplicates: [], staleTabs: [], staleThresholdDays: 30, generatedAt: 1, liveDuplicates: [] } },
    keepTabUrls: ['https://q.com'],
    closedSince: { 'https://q.com': 1 },
    sessionTouchedAt: 99,
  });
  await setRestoreCursor({
    sessionId: 's1',
    style: 'native',
    windowId: 1,
    groups: [],
    tabCursor: 1,
    total: 2,
    status: 'running',
  });

  const res = await handleMessage({ type: 'AUTH_LOGOUT' });
  expect(res.ok).toBe(true);
  expect(clearToken).toHaveBeenCalled();
  expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '' });
  expect(await getBuffer()).toEqual([]);
  expect(await getSavingsQueue()).toEqual([]);
  expect(await getClientHistory()).toBeNull();
  expect(await getRestoreCursor()).toBeNull();
  expect(await chrome.storage.local.get([...ACCOUNT_LOCAL_KEYS])).toEqual({});
  expect((await getSettings()).theme).toBe('dark');
  await chrome.storage.sync.clear();
});

describe('SET_SETTING apiBaseUrl', () => {
  afterEach(async () => {
    await chrome.storage.sync.clear();
    await chrome.storage.local.clear();
  });

  test('rejects insecure non-localhost URL without saving', async () => {
    const { getSettings } = jest.requireMock('../shared/storage');
    const res = await handleMessage({ type: 'SET_SETTING', key: 'apiBaseUrl', value: 'http://evil.example.com' });
    expect(res).toEqual({ ok: false, error: 'invalid-api-url' });
    expect((await getSettings()).apiBaseUrl).toBe('https://tabulk-api.onrender.com');
  });

  test('normalizes trailing slash on same origin without clearing token', async () => {
    const { getSettings, clearToken } = jest.requireMock('../shared/storage');
    const res = await handleMessage({ type: 'SET_SETTING', key: 'apiBaseUrl', value: 'https://tabulk-api.onrender.com/' });
    expect(res.ok).toBe(true);
    expect((await getSettings()).apiBaseUrl).toBe('https://tabulk-api.onrender.com');
    expect(clearToken).not.toHaveBeenCalled();
  });

  test('changing origin normalizes URL and clears token and account data', async () => {
    const { getSettings, clearToken, pushBuffer, getBuffer } = jest.requireMock('../shared/storage');
    await pushBuffer({ sessionId: 's1', tabs: [{ title: 'A', url: 'https://a.com' }], queuedAt: 1 });
    const res = await handleMessage({ type: 'SET_SETTING', key: 'apiBaseUrl', value: 'https://api.tabulk.dev/' });
    expect(res.ok).toBe(true);
    expect((await getSettings()).apiBaseUrl).toBe('https://api.tabulk.dev');
    expect(clearToken).toHaveBeenCalled();
    expect(await getBuffer()).toEqual([]);
  });
});

test('SET_SETTING snapshotIntervalSec → scheduleFlush creates a new alarm', async () => {
  (chrome.alarms.create as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'SET_SETTING', key: 'snapshotIntervalSec', value: 120 });
  expect(res.ok).toBe(true);
  expect(chrome.alarms.create).toHaveBeenCalledWith(
    'capture-flush',
    expect.objectContaining({ periodInMinutes: 2 }),
  );
});

test("RESTORE restores into the session's bound window without creating a new one", async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue({
    id: 's1',
    name: 'S1',
    updatedAt: 0,
    groups: [{ id: 'g', name: 'G', tabs: [{ id: 't', title: 'r1', url: 'https://r1.com' }] }],
  });
  const { getBindingForSession } = jest.requireMock('../shared/storage');
  (getBindingForSession as jest.Mock).mockResolvedValueOnce({
    windowId: 5, sessionId: 's1', dirty: false, lastSyncAt: null,
  });
  (chrome.windows.create as jest.Mock).mockClear();
  (chrome.tabs.create as jest.Mock).mockResolvedValue({ id: 100 });
  const res = await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'all' });
  expect(res.ok).toBe(true);
  expect(chrome.windows.create).not.toHaveBeenCalled();
  expect(chrome.tabs.create).toHaveBeenCalledWith(
    expect.objectContaining({ windowId: 5, url: 'https://r1.com' }),
  );
});

test('RESTORE opens in the binding window even when another window is focused', async () => {
  (chrome.windows.getCurrent as jest.Mock).mockResolvedValue({ id: 9 });
  (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 1 });
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['a']));
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 100 });
  const res = await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'all' });
  expect(res.ok).toBe(true);
  expect(chrome.tabs.create).toHaveBeenCalledWith({ windowId: 1, url: 'https://a.com', active: false });
  expect(chrome.windows.getCurrent).not.toHaveBeenCalled();
});

test('FOCUS_WINDOW focuses a live window and reports a dead one', async () => {
  (chrome.windows as any).get = jest.fn().mockResolvedValueOnce({ id: 4 });
  expect(await handleMessage({ type: 'FOCUS_WINDOW', windowId: 4 })).toEqual({ ok: true });
  expect(chrome.windows.update).toHaveBeenCalledWith(4, { focused: true });

  (chrome.windows as any).get = jest.fn().mockRejectedValueOnce(new Error('No window'));
  expect(await handleMessage({ type: 'FOCUS_WINDOW', windowId: 4 })).toEqual({
    ok: false,
    error: 'window-gone',
  });
});

test('a restore cursor for another window is discarded', async () => {
  await chrome.storage.session.set({
    restoreCursor: {
      sessionId: 's1', style: 'native', windowId: 9, groups: [], tabCursor: 0, total: 0,
      status: 'running',
    },
  });
  (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 1 });
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['a']));
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 100 });
  const res = await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'all' });
  expect(res.ok).toBe(true);
  // Resuming the stale cursor would have restored its (empty) groups and created nothing.
  expect(chrome.tabs.create).toHaveBeenCalledWith({ windowId: 1, url: 'https://a.com', active: false });
});

test('RESTORE_TABS: opening a closed tab → writes sessionTouchedAt so the manager refreshes openUrls (dot lights up again)', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 1, windowId: 5, url: 'https://a.com' }]);
  (chrome.tabs.create as jest.Mock).mockResolvedValue({ id: 200 });
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({
    type: 'RESTORE_TABS', urls: ['https://a.com', 'https://r1.com'], sessionId: 's1',
  });
  expect(res).toEqual({ ok: true, data: { opened: 1 } });
  expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://r1.com' }));
  expect(chrome.tabs.create).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'https://a.com' }));
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('RESTORE resuming from a live running cursor does not create a new window', async () => {
  const { setRestoreCursor } = jest.requireMock('../shared/storage');
  const plan = {
    backendGroupId: 'g',
    name: 'G',
    colorIndex: 0,
    urls: ['https://r1.com', 'https://r2.com', 'https://r3.com'],
    titles: ['r1', 'r2', 'r3'],
  };
  await setRestoreCursor({
    sessionId: 's1',
    style: 'flat',
    windowId: 7,
    groups: [plan],
    tabCursor: 2,
    total: 3,
    status: 'running',
  });
  (chrome.windows.create as jest.Mock).mockClear();
  (chrome.windows.create as jest.Mock).mockResolvedValue({ id: 9 });
  (chrome.windows.get as jest.Mock).mockResolvedValue({ id: 7 });
  // The cursor is only resumable when it belongs to the session's bound window (Task 8).
  (jest.requireMock('../shared/storage').getBindingForSession as jest.Mock).mockResolvedValueOnce({
    windowId: 7, sessionId: 's1', dirty: false, lastSyncAt: null,
  });
  (chrome.tabs.create as jest.Mock).mockResolvedValue({ id: 100 });
  const getSession = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000')
    .getSession;
  (getSession as jest.Mock).mockResolvedValue({
    id: 's1',
    name: 'S1',
    updatedAt: 0,
    groups: [{ id: 'g', name: 'G', tabs: plan.urls.map((u) => ({ id: u, title: u, url: u })) }],
  });
  const res = await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'all' });
  expect(res.ok).toBe(true);
  expect(chrome.windows.create).not.toHaveBeenCalled();
  expect(chrome.tabs.create).toHaveBeenCalledWith(
    expect.objectContaining({ windowId: 7, url: 'https://r3.com' }),
  );
});

test('TAB_MOVE calls apiClient.moveTab(token, id, groupId)', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  const res = await handleMessage({ type: 'TAB_MOVE', id: 't1', groupId: 'g2' });
  expect(res).toEqual({ ok: true, data: { id: 't1', title: 'T', url: 'https://t.com', groupId: 'g2' } });
  expect(client.moveTab).toHaveBeenCalledWith('tok', 't1', 'g2', undefined);
});

test('TAB_MOVE forwards the optional position', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.moveTab as jest.Mock).mockResolvedValueOnce({ id: 't1', groupId: 'g2', position: 1 });

  await handleMessage({ type: 'TAB_MOVE', id: 't1', groupId: 'g2', position: 1 });

  expect(client.moveTab).toHaveBeenCalledWith('tok', 't1', 'g2', 1);
});

test('GROUP_ORDER sends the id list and marks the session for a refetch', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.reorderGroup as jest.Mock).mockResolvedValueOnce(undefined);
  (chrome.storage.local.set as jest.Mock).mockClear();

  const res = await handleMessage({ type: 'GROUP_ORDER', groupId: 'g1', tabIds: ['b', 'a'] });

  expect(client.reorderGroup).toHaveBeenCalledWith('tok', 'g1', ['b', 'a']);
  expect(res).toEqual({ ok: true });
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('GROUP_ORDER still marks the session for a refetch when the backend rejects the order', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.reorderGroup as jest.Mock).mockRejectedValueOnce(new Error('order-mismatch'));
  (chrome.storage.local.set as jest.Mock).mockClear();

  const res = await handleMessage({ type: 'GROUP_ORDER', groupId: 'g1', tabIds: ['a', 'b'] });

  expect(res).toEqual({ ok: false, error: 'order-mismatch' });
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('TAB_DELETE calls apiClient.deleteTab and writes sessionTouchedAt (triggers a manager re-fetch)', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'TAB_DELETE', id: 't1' });
  expect(res.ok).toBe(true);
  expect(client.deleteTab).toHaveBeenCalledWith('tok', 't1');
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('TAB_DELETE closes the open copy in the loaded session window (W18)', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    { id: 11, url: 'https://t.com', windowId: 1 },
    { id: 12, url: 'https://other.com', windowId: 1 },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear();
  const res = await handleMessage({
    type: 'TAB_DELETE', id: 't1', sessionId: 's1', url: 'https://t.com',
  });
  expect(res).toMatchObject({ ok: true, data: { closed: 1 } });
  expect(chrome.tabs.remove).toHaveBeenCalledWith([11]);
});

test('TAB_DELETE leaves live tabs alone when the session is not loaded (W18)', async () => {
  const storage = await import('../shared/storage');
  // loadedBinding reads getBindingForSession, not the whole binding list.
  (storage.getBindingForSession as jest.Mock).mockResolvedValue(undefined);
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    { id: 11, url: 'https://t.com', windowId: 1 },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear();
  try {
    const res = await handleMessage({
      type: 'TAB_DELETE', id: 't1', sessionId: 's2', url: 'https://t.com',
    });
    expect(res.ok).toBe(true);
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
  } finally {
    (storage.getBindingForSession as jest.Mock).mockResolvedValue({
      windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null, observedUrls: [],
    });
  }
});

test('GROUP_DELETE closes the open tabs of that group in the loaded window (W18)', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    { id: 11, url: 'https://a.com', windowId: 1 },
    { id: 12, url: 'https://b.com', windowId: 1 },
    { id: 13, url: 'https://c.com', windowId: 1 },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear();
  const res = await handleMessage({
    type: 'GROUP_DELETE', id: 'g1', sessionId: 's1', urls: ['https://a.com', 'https://b.com'],
  });
  expect(res).toMatchObject({ ok: true, data: { closed: 2 } });
  expect(chrome.tabs.remove).toHaveBeenCalledWith([11, 12]);
});

test('TAB_MOVE calls apiClient.moveTab(token, id, groupId) and writes sessionTouchedAt', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'TAB_MOVE', id: 't1', groupId: 'g2' });
  expect(res).toEqual({ ok: true, data: { id: 't1', title: 'T', url: 'https://t.com', groupId: 'g2' } });
  expect(client.moveTab).toHaveBeenCalledWith('tok', 't1', 'g2', undefined);
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('GROUP_SPLIT calls apiClient.splitGroup and returns { session, mode }', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  const split: SplitResult = {
    session: { id: 's1', name: 'S', updatedAt: 0, groups: [] },
    mode: 'ai',
    groupsCreated: 2,
  };
  (client.splitGroup as jest.Mock).mockResolvedValueOnce(split);
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'GROUP_SPLIT', sessionId: 's1', groupId: 'g1' });
  expect(res).toEqual({ ok: true, data: split });
  expect(res.ok).toBe(true);
  if (res.ok) expect((res.data as SplitResult).groupsCreated).toBe(2);
  expect(client.splitGroup).toHaveBeenCalledWith('tok', 's1', 'g1');
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('SEARCH forwards q and the optional filters to the apiClient', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  const res = await handleMessage({
    type: 'SEARCH',
    q: 'git',
    sessionId: 's1',
    since: '2026-10-01T00:00:00.000Z',
  });
  expect(client.search).toHaveBeenCalledWith('tok', {
    q: 'git',
    sessionId: 's1',
    since: '2026-10-01T00:00:00.000Z',
    until: undefined,
  });
  expect(res).toEqual({ ok: true, data: [{ id: 't1', title: 'GitHub', url: 'https://github.com', sessionId: 's1', sessionName: 'S1' }] });

  jest.clearAllMocks();
  await handleMessage({ type: 'SEARCH', q: 'git' });
  expect(client.search).toHaveBeenCalledWith('tok', { q: 'git', sessionId: undefined, since: undefined, until: undefined });
});

test('SESSION_RENAME calls apiClient.renameSession(token, id, name) and writes sessionTouchedAt', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'SESSION_RENAME', id: 's1', name: 'S1 rename' });
  expect(res.ok).toBe(true);
  expect(client.renameSession).toHaveBeenCalledWith('tok', 's1', 'S1 rename');
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('GROUP_CREATE/RENAME/DELETE write sessionTouchedAt so the UI refreshes', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (chrome.storage.local.set as jest.Mock).mockClear();

  await handleMessage({ type: 'GROUP_CREATE', sessionId: 's1', name: 'Gx' });
  await handleMessage({ type: 'GROUP_RENAME', id: 'g1', name: 'G1 rename' });
  await handleMessage({ type: 'GROUP_DELETE', id: 'g1' });

  expect(client.createGroup).toHaveBeenCalledWith('tok', 's1', 'Gx');
  expect(client.renameGroup).toHaveBeenCalledWith('tok', 'g1', 'G1 rename');
  expect(client.deleteGroup).toHaveBeenCalledWith('tok', 'g1');
  expect(chrome.storage.local.set).toHaveBeenCalledTimes(3);
  for (const c of (chrome.storage.local.set as jest.Mock).mock.calls) {
    expect(c[0]).toEqual(expect.objectContaining({ sessionTouchedAt: expect.any(Number) }));
  }
});

test('OPEN_MANAGER opens the manager page in a new tab', async () => {
  (chrome.tabs.create as jest.Mock).mockResolvedValue({ id: 200 });
  (chrome.runtime.getURL as jest.Mock).mockReturnValue('chrome-extension://abc/src/manager/index.html');
  const res = await handleMessage({ type: 'OPEN_MANAGER' });
  expect(res.ok).toBe(true);
  expect(chrome.tabs.create).toHaveBeenCalledWith({
    url: expect.stringContaining('src/manager/index.html'),
  });
});

test('TAB_KEEP writes the session keep set, not the global one', async () => {
  await chrome.storage.local.set({ keepBySession: { s1: [] } });
  const res = await handleMessage({
    type: 'TAB_KEEP', url: 'https://x.com', keep: true, sessionId: 's1',
  });
  expect(res.ok).toBe(true);
  expect((await chrome.storage.local.get('keepBySession')).keepBySession.s1).toEqual(['https://x.com']);
});

test('TAB_KEEP keep=false removes the url from the session keep set', async () => {
  await chrome.storage.local.set({ keepBySession: { s1: ['https://x.com'] } });
  const res = await handleMessage({
    type: 'TAB_KEEP', url: 'https://x.com', keep: false, sessionId: 's1',
  });
  expect(res.ok).toBe(true);
  expect((await chrome.storage.local.get('keepBySession')).keepBySession.s1).toEqual([]);
});

test('TAB_CLOSE_KEEP closes only in the session window', async () => {
  await chrome.storage.local.set({ keepBySession: { s1: [] } });
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 1, url: 'https://target.com' },
    { id: 2, url: 'https://other.com' },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear();
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({
    type: 'TAB_CLOSE_KEEP', url: 'https://target.com', sessionId: 's1',
  });
  expect(res).toEqual({ ok: true, data: { closed: 1 } });
  expect(chrome.tabs.query).toHaveBeenCalledWith({ windowId: 1 });
  expect((await chrome.storage.local.get('keepBySession')).keepBySession.s1).toContain(
    'https://target.com',
  );
  expect(chrome.tabs.remove).toHaveBeenCalledWith([1]);
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('TAB_CLOSE_KEEP needs no token (the tab closed successfully, it only sets keep)', async () => {
  await chrome.storage.local.set({ keepBySession: { s1: [] } });
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([]);
  const res = await handleMessage({
    type: 'TAB_CLOSE_KEEP', url: 'https://x.com', sessionId: 's1',
  });
  expect(res).toEqual({ ok: true, data: { closed: 0 } });
});

test('TAB_CLOSE_KEEP: tabs.remove rejects → still ok:true, keep set and sessionTouchedAt written', async () => {
  await chrome.storage.local.set({ keepBySession: { s1: [] } });
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([{ id: 1, url: 'https://target.com' }]);
  (chrome.tabs.remove as jest.Mock).mockClear();
  (chrome.tabs.remove as jest.Mock).mockRejectedValueOnce(new Error('tab closed itself'));
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({
    type: 'TAB_CLOSE_KEEP', url: 'https://target.com', sessionId: 's1',
  });
  expect(res.ok).toBe(true);
  expect((await chrome.storage.local.get('keepBySession')).keepBySession.s1).toContain(
    'https://target.com',
  );
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('GET_STATE returns keep urls per session', async () => {
  await chrome.storage.local.set({ keepBySession: { s1: ['https://b.com', 'https://a.com'] } });
  const res = await handleMessage({ type: 'GET_STATE' });
  expect((res as any).data.keepBySession.s1).toEqual(['https://b.com', 'https://a.com']);
});

function sessionWithTabs(ids: string[]) {
  return {
    id: 's1', name: 'S1', updatedAt: 0,
    groups: [{ id: 'g', name: 'G', tabs: ids.map((id, i) => ({ id, title: `t${i}`, url: `https://${id}.com` })) }],
  };
}

test('CAPTURE_NOW: after sync, a tab closed past the grace period is deleted + sessionTouchedAt', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['open', 'old', 'new']));
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    { id: 1, url: 'https://open.com' },
  ]);
  await chrome.storage.local.set({
    keepBySession: { s1: [] },
    closedSinceBySession: { s1: { 'https://old.com': Date.now() - 121_000 } },
  });
  const { getBindings } = jest.requireMock('../shared/storage');
  (getBindings as jest.Mock).mockResolvedValueOnce([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null, observedUrls: ['https://old.com'] },
  ]);
  (client.deleteTab as jest.Mock).mockClear();
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'CAPTURE_NOW' });
  expect(res.ok).toBe(true);
  expect(client.deleteTab).toHaveBeenCalledWith('tok', 'old', 'cleanup');
  expect(client.deleteTab).not.toHaveBeenCalledWith('tok', 'open');
  expect(client.deleteTab).not.toHaveBeenCalledWith('tok', 'new');
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('CAPTURE_NOW: a newly closed tab (< grace) is not deleted, only closedSince is written', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['open', 'new']));
  (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 1, url: 'https://open.com' }]);
  await chrome.storage.local.set({ keepBySession: { s1: [] }, closedSinceBySession: { s1: {} } });
  const { getBindings } = jest.requireMock('../shared/storage');
  (getBindings as jest.Mock).mockResolvedValueOnce([
    {
      windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null,
      observedUrls: ['https://open.com', 'https://new.com'],
    },
  ]);
  (client.deleteTab as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'CAPTURE_NOW' });
  expect(res.ok).toBe(true);
  expect(client.deleteTab).not.toHaveBeenCalled();
  const cs = (await chrome.storage.local.get('closedSinceBySession')).closedSinceBySession;
  expect(cs.s1['https://new.com']).toEqual(expect.any(Number));
});

test('CAPTURE_NOW: sync adds new tabs but deletes none → sessionTouchedAt is still written so the manager refreshes', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['open']));
  (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 1, url: 'https://open.com' }]);
  await chrome.storage.local.set({ keepBySession: { s1: [] }, closedSinceBySession: { s1: {} } });
  (client.deleteTab as jest.Mock).mockClear();
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'CAPTURE_NOW' });
  expect(res.ok).toBe(true);
  expect(client.deleteTab).not.toHaveBeenCalled();
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('GET_SESSION maps a 404 to the stable session-not-found code, not the backend prose (W20)', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockRejectedValueOnce(
    Object.assign(new Error('Session not found'), { kind: 'server', status: 404 }),
  );

  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 'gone' });
  expect(res).toEqual({ ok: false, error: 'session-not-found' });
  // The failure is not a report-worthy sweep either: no cleanup ran against a missing session.
  expect(client.deleteTab).not.toHaveBeenCalled();
});

test('GET_SESSION: a tab closed past the grace period is deleted as soon as the manager opens', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['old']));
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  await chrome.storage.local.set({
    keepBySession: { s1: [] },
    closedSinceBySession: { s1: { 'https://old.com': Date.now() - 121_000 } },
  });
  const { getBindingForSession } = jest.requireMock('../shared/storage');
  (getBindingForSession as jest.Mock).mockResolvedValueOnce({
    windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null, observedUrls: ['https://old.com'],
  });
  (client.deleteTab as jest.Mock).mockClear();
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(client.deleteTab).toHaveBeenCalledWith('tok', 'old', 'cleanup');
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('getSession with a kept tab returns keep: the tab is NOT deleted even past the grace period', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['keep']));
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  await chrome.storage.local.set({
    keepBySession: { s1: ['https://keep.com'] },
    closedSinceBySession: { s1: { 'https://keep.com': Date.now() - 500_000 } },
  });
  const { getBindingForSession } = jest.requireMock('../shared/storage');
  (getBindingForSession as jest.Mock).mockResolvedValueOnce({
    windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null, observedUrls: ['https://keep.com'],
  });
  (client.deleteTab as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(client.deleteTab).not.toHaveBeenCalled();
});

test('GET_SESSION does not clean a dormant session', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['old']));
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  await chrome.storage.local.set({
    closedSinceBySession: { s1: { 'https://old.com': Date.now() - 121_000 } },
  });
  const { getBindingForSession } = jest.requireMock('../shared/storage');
  (getBindingForSession as jest.Mock).mockResolvedValueOnce(null);
  (client.deleteTab as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(client.deleteTab).not.toHaveBeenCalled();
});

test('deleteTab rejects → CAPTURE_NOW is still ok (sync does not fail), it retries next time', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['old']));
  (client.deleteTab as jest.Mock)
    .mockRejectedValueOnce({ kind: 'network' });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  await chrome.storage.local.set({
    keepBySession: { s1: [] },
    closedSinceBySession: { s1: { 'https://old.com': Date.now() - 121_000 } },
  });
  const { getBindings } = jest.requireMock('../shared/storage');
  (getBindings as jest.Mock).mockResolvedValueOnce([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null, observedUrls: ['https://old.com'] },
  ]);
  const res = await handleMessage({ type: 'CAPTURE_NOW' });
  expect(res.ok).toBe(true);
});

/**
 * ACTIVATE_TAB: the manager sends a backend tab's URL, never a chrome tab id, because the id
 * in the database is not the id Chrome assigned. Matching on the URL is the only bridge, so
 * these pin the two places that can go wrong: picking the wrong one of several identical
 * URLs, and reporting success for a tab that is not there any more.
 */
describe('ACTIVATE_TAB', () => {
  beforeEach(() => {
    (chrome.tabs.update as jest.Mock).mockResolvedValue({});
    (chrome.windows.update as jest.Mock).mockResolvedValue({});
  });

  test('an open tab becomes active and its window comes to the front', async () => {
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      { id: 10, url: 'https://a.com', active: false, windowId: 1 },
      { id: 11, url: 'https://target.com', active: false, windowId: 7 },
    ]);
    const res = await handleMessage({ type: 'ACTIVATE_TAB', url: 'https://target.com', sessionId: 's1' });
    expect(res).toEqual({ ok: true });
    expect(chrome.tabs.update).toHaveBeenCalledWith(11, { active: true });
    // tabs.update({active}) does NOT focus the window - the docs say so explicitly - so a
    // click that only called it would light the tab in a window still behind the manager.
    expect(chrome.windows.update).toHaveBeenCalledWith(7, { focused: true });
  });

  test('the tab already active in its window wins over an earlier duplicate', async () => {
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      { id: 10, url: 'https://mail.com', active: false, windowId: 1 },
      { id: 11, url: 'https://mail.com', active: true, windowId: 2 },
    ]);
    await handleMessage({ type: 'ACTIVATE_TAB', url: 'https://mail.com', sessionId: 's1' });
    expect(chrome.tabs.update).toHaveBeenCalledWith(11, { active: true });
    expect(chrome.windows.update).toHaveBeenCalledWith(2, { focused: true });
  });

  test('no match -> tab-not-open, and nothing is activated or focused', async () => {
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      { id: 10, url: 'https://a.com', active: true, windowId: 1 },
    ]);
    const res = await handleMessage({ type: 'ACTIVATE_TAB', url: 'https://gone.com', sessionId: 's1' });
    expect(res).toEqual({ ok: false, error: 'tab-not-open' });
    expect(chrome.tabs.update).not.toHaveBeenCalled();
    expect(chrome.windows.update).not.toHaveBeenCalled();
  });

  test('a non-http tab is never activated even on an exact url match', async () => {
    // Capture only ever stores http(s) urls, so a stored tab can never legitimately be a
    // chrome:// page - but an exact match would happily jump the user into Settings.
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      { id: 10, url: 'chrome://settings', active: false, windowId: 1 },
    ]);
    const res = await handleMessage({ type: 'ACTIVATE_TAB', url: 'chrome://settings', sessionId: 's1' });
    expect(res).toEqual({ ok: false, error: 'tab-not-open' });
  });

  test('a match with no tab id is skipped rather than calling update(undefined)', async () => {
    // Tab.id is optional per the API: a tab can be returned without one.
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      { url: 'https://a.com', active: true, windowId: 1 },
      { id: 12, url: 'https://a.com', active: false, windowId: 1 },
    ]);
    const res = await handleMessage({ type: 'ACTIVATE_TAB', url: 'https://a.com', sessionId: 's1' });
    expect(res).toEqual({ ok: true });
    expect(chrome.tabs.update).toHaveBeenCalledWith(12, { active: true });
  });

  test('ACTIVATE_TAB only searches the session window', async () => {
    (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
      { id: 10, url: 'https://target.com', active: false, windowId: 1 },
    ]);
    const res = await handleMessage({
      type: 'ACTIVATE_TAB', url: 'https://target.com', sessionId: 's1',
    });
    expect(res).toEqual({ ok: true });
    expect(chrome.tabs.query).toHaveBeenCalledWith({ windowId: 1 });
  });

  test('ACTIVATE_TAB on a dormant session is refused', async () => {
    const { getBindingForSession } = jest.requireMock('../shared/storage');
    (getBindingForSession as jest.Mock).mockResolvedValueOnce(null);
    const res = await handleMessage({
      type: 'ACTIVATE_TAB', url: 'https://a.com', sessionId: 's1',
    });
    expect(res).toEqual({ ok: false, error: 'session-not-loaded' });
  });
});

test('CAPTURE_NOW delivers a tab whose Chrome group changed to the backend', async () => {
  // The tab is already known to the backend under group 'Old' and Chrome now
  // reports it in group 10 'Docs', with title and favicon unchanged. That is a
  // pure move: merge.ts has to put it in the third bucket and handlers.ts has to
  // forward it, or the move is silently dropped and every CAPTURE_NOW reports a
  // healthy duplicate.
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  const ca = (await import('../shared/chromeAdapter')).chromeAdapter;
  (ca.queryWindowTabs as jest.Mock).mockResolvedValueOnce([
    { title: 'a', url: 'https://a.com', groupId: 10 },
  ]);
  (ca.queryWindowGroups as jest.Mock).mockResolvedValueOnce([{ id: 10, title: 'Docs' }]);
  (client.getSession as jest.Mock).mockResolvedValueOnce({
    id: 's1',
    name: 'S1',
    updatedAt: 0,
    groups: [{ id: 'g', name: 'Old', tabs: [{ id: 't1', title: 'a', url: 'https://a.com' }] }],
  });
  (client.syncMerge as jest.Mock).mockClear();

  const res = await handleMessage({ type: 'CAPTURE_NOW' });
  // Only the delivery is asserted here. res.data is whatever syncMerge resolved
  // to, and that client is mocked, so asserting on it would pin the mock.
  expect(res.ok).toBe(true);

  const calls = (client.syncMerge as jest.Mock).mock.calls;
  expect(calls).toHaveLength(1);
  expect(calls[0][0]).toBe('tok');
  expect(calls[0][1]).toBe('s1');
  // Exactly one tab delivered, carrying the Chrome group title: the move is in
  // the payload and the tab was not also counted as an add or a refresh.
  expect(calls[0][2]).toHaveLength(1);
  expect(calls[0][2][0]).toMatchObject({ url: 'https://a.com', groupTitle: 'Docs' });
});

/**
 * Offline buffer: a move computed during a capture has to survive the failure that
 * made the capture queue, or the grouping is silently lost for every tab the user
 * moved while the network was down. These pin both halves of the round trip: what
 * goes into the buffer, and what the flush alarm sends back out of it.
 *
 * chrome.storage.local serialises, so an absent key stays absent across the round
 * trip while mockStorage would keep it in memory. Every buffer seed below is pushed
 * through JSON on purpose — no test here may pass on a key the browser drops.
 */
describe('offline buffer', () => {
  /** pushBuffer takes one item, and the JSON round trip is what the real storage does. */
  const queue = (tabs: unknown[]) =>
    jest.requireMock('../shared/storage').pushBuffer(
      JSON.parse(JSON.stringify({ sessionId: 's1', tabs, queuedAt: 1 })),
    );
  const client = () =>
    jest.requireMock('../shared/apiClient').apiClientFor('http://localhost:3000');

  beforeEach(async () => {
    // The mock storage area is module state shared by the whole file, so each test
    // that reads the buffer starts from an empty one.
    await jest.requireMock('../shared/storage').replaceBuffer([]);
  });

  test('CAPTURE_NOW queues a moved tab with its groupTitle when the sync is offline', async () => {
    const { chromeAdapter } = jest.requireMock('../shared/chromeAdapter');
    (chromeAdapter.queryWindowTabs as jest.Mock).mockResolvedValue([
      { title: 'A', url: 'https://a.com', groupId: -1 },
      { title: 'B', url: 'https://b.com', groupId: 7 },
    ]);
    (chromeAdapter.queryWindowGroups as jest.Mock).mockResolvedValue([
      { id: 7, title: 'Docs' },
    ]);

    const c = client();
    // The session already holds b.com inside a differently named group, so the
    // only thing to send for it is a move.
    (c.getSession as jest.Mock).mockResolvedValue({
      id: 's1',
      name: 'S1',
      updatedAt: 0,
      groups: [{ id: 'g', name: 'Old', tabs: [{ url: 'https://b.com', title: 'B' }] }],
    });
    (c.syncMerge as jest.Mock).mockRejectedValue({ kind: 'network' });

    const res = await handleMessage({ type: 'CAPTURE_NOW' });
    expect(res).toEqual({ ok: false, error: 'queued-offline' });

    const buf = await jest.requireMock('../shared/storage').getBuffer();
    const moved = buf[0].tabs.find((t: any) => t.url === 'https://b.com');
    expect(moved.groupTitle).toBe('Docs');
  });

  test('CAPTURE_NOW queues the same moved tab when the sync fails with an auth error, and drops the token', async () => {
    const { chromeAdapter } = jest.requireMock('../shared/chromeAdapter');
    (chromeAdapter.queryWindowTabs as jest.Mock).mockResolvedValue([
      { title: 'A', url: 'https://a.com', groupId: -1 },
      { title: 'B', url: 'https://b.com', groupId: 7 },
    ]);
    (chromeAdapter.queryWindowGroups as jest.Mock).mockResolvedValue([{ id: 7, title: 'Docs' }]);

    const c = client();
    (c.getSession as jest.Mock).mockResolvedValue({
      id: 's1',
      name: 'S1',
      updatedAt: 0,
      groups: [{ id: 'g', name: 'Old', tabs: [{ url: 'https://b.com', title: 'B' }] }],
    });
    (c.syncMerge as jest.Mock).mockRejectedValue({ kind: 'auth' });
    const { clearToken, getBuffer } = jest.requireMock('../shared/storage');

    const res = await handleMessage({ type: 'CAPTURE_NOW' });
    expect(res).toEqual({ ok: false, error: 'session-expired' });
    expect(clearToken).toHaveBeenCalled();
    // The ungrouped add still queues as well — the move is the new part.
    const buf = await getBuffer();
    expect(buf[0].tabs).toEqual([
      { title: 'A', url: 'https://a.com' },
      expect.objectContaining({ url: 'https://b.com', groupTitle: 'Docs' }),
    ]);
  });

  test('SYNC_FLUSH delivers a buffered tab whose Chrome group changed', async () => {
    await queue([{ title: 'B', url: 'https://b.com', groupTitle: 'Docs' }]);
    const c = client();
    // The backend still holds b.com in a differently named group, so the replay has
    // to recognise the move and send the tab with the Chrome group title.
    (c.getSession as jest.Mock).mockResolvedValue({
      id: 's1',
      name: 'S1',
      updatedAt: 0,
      groups: [{ id: 'g', name: 'Old', tabs: [{ id: 't1', url: 'https://b.com', title: 'B' }] }],
    });
    // Restored because the offline test above leaves syncMerge rejecting.
    (c.syncMerge as jest.Mock).mockResolvedValue({ added: 0, duplicates: 0, total: 1 });

    const res = await handleMessage({ type: 'SYNC_FLUSH' });
    expect(res).toEqual({ ok: true, data: { flushed: 1 } });

    const calls = (c.syncMerge as jest.Mock).mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe('tok');
    expect(calls[0][1]).toBe('s1');
    expect(calls[0][2]).toEqual([{ title: 'B', url: 'https://b.com', groupTitle: 'Docs' }]);
    expect(await jest.requireMock('../shared/storage').getBuffer()).toEqual([]);
  });

  test('SYNC_FLUSH sends no move for a buffered tab already in its named group', async () => {
    // Same url, same title, and the Chrome group title is the backend group name: a
    // duplicate, so the replay sends nothing. This is what the groupName on the
    // flush existing mapping buys — without it the comparison can never match, so
    // every replay resends the tab as a redundant move.
    await queue([{ title: 'B', url: 'https://b.com', groupTitle: 'Docs' }]);
    const c = client();
    (c.getSession as jest.Mock).mockResolvedValue({
      id: 's1',
      name: 'S1',
      updatedAt: 0,
      groups: [{ id: 'g', name: 'Docs', tabs: [{ id: 't1', url: 'https://b.com', title: 'B' }] }],
    });
    (c.syncMerge as jest.Mock).mockResolvedValue({ added: 0, duplicates: 0, total: 0 });

    const res = await handleMessage({ type: 'SYNC_FLUSH' });
    expect(res).toEqual({ ok: true, data: { flushed: 1 } });
    const calls = (c.syncMerge as jest.Mock).mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0][2]).toEqual([]);
  });

  test('SYNC_FLUSH: a buffered tab with no groupTitle → no move, the tab stays where the backend has it', async () => {
    // The capture could not read the Chrome groups, or the tab was ungrouped. An
    // absent groupTitle means no information, never move it to Synced, so a replay
    // must leave the tab exactly where the backend already has it.
    await queue([{ title: 'B', url: 'https://b.com' }]);
    const c = client();
    (c.getSession as jest.Mock).mockResolvedValue({
      id: 's1',
      name: 'S1',
      updatedAt: 0,
      groups: [{ id: 'g', name: 'Old', tabs: [{ id: 't1', url: 'https://b.com', title: 'B' }] }],
    });
    (c.syncMerge as jest.Mock).mockResolvedValue({ added: 0, duplicates: 0, total: 0 });

    const res = await handleMessage({ type: 'SYNC_FLUSH' });
    expect(res).toEqual({ ok: true, data: { flushed: 1 } });
    const calls = (c.syncMerge as jest.Mock).mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0][2]).toEqual([]);
  });

  test('SYNC_FLUSH preserves a concurrent pushBuffer arriving during syncMerge', async () => {
    const { pushBuffer, getBuffer } = jest.requireMock('../shared/storage');
    await pushBuffer({ sessionId: 's1', tabs: [{ title: 'First', url: 'https://first.com' }], queuedAt: 1 });
    const concurrentItem = { sessionId: 's2', tabs: [{ title: 'Second', url: 'https://second.com' }], queuedAt: 2 };
    const c = client();
    (c.getSession as jest.Mock).mockResolvedValue({
      id: 's1',
      name: 'S1',
      updatedAt: 0,
      groups: [{ id: 'g', name: 'G', tabs: [] }],
    });
    let pushOnce = false;
    (c.syncMerge as jest.Mock).mockImplementationOnce(async () => {
      if (!pushOnce) {
        pushOnce = true;
        await pushBuffer(concurrentItem);
      }
      return { added: 1, duplicates: 0, total: 1 };
    });
    (c.getSession as jest.Mock).mockResolvedValueOnce({
      id: 's1',
      name: 'S1',
      updatedAt: 0,
      groups: [{ id: 'g', name: 'G', tabs: [] }],
    });
    (c.getSession as jest.Mock).mockResolvedValueOnce({
      id: 's2',
      name: 'S2',
      updatedAt: 0,
      groups: [{ id: 'g2', name: 'G', tabs: [] }],
    });
    (c.syncMerge as jest.Mock).mockResolvedValueOnce({ added: 1, duplicates: 0, total: 1 });

    const res = await handleMessage({ type: 'SYNC_FLUSH' });
    expect(res).toEqual({ ok: true, data: { flushed: 2 } });
    expect(await getBuffer()).toEqual([]);
    expect((c.syncMerge as jest.Mock).mock.calls.map((call: any[]) => call[1])).toEqual(['s1', 's2']);
  });

  test('SYNC_FLUSH drops a permanent 404 item and continues flushing newer items', async () => {
    const { pushBuffer, getBuffer } = jest.requireMock('../shared/storage');
    await pushBuffer({ sessionId: 'deleted', tabs: [{ title: 'Gone', url: 'https://gone.com' }], queuedAt: 1 });
    await pushBuffer({ sessionId: 's2', tabs: [{ title: 'Valid', url: 'https://valid.com' }], queuedAt: 2 });
    const c = client();
    (c.getSession as jest.Mock)
      .mockRejectedValueOnce({ kind: 'server', status: 404 })
      .mockResolvedValueOnce({ id: 's2', name: 'S2', updatedAt: 0, groups: [{ id: 'g', name: 'G', tabs: [] }] });
    (c.syncMerge as jest.Mock).mockResolvedValueOnce({ added: 1, duplicates: 0, total: 1 });

    const res = await handleMessage({ type: 'SYNC_FLUSH' });
    expect(res).toEqual({ ok: true, data: { flushed: 1 } });
    expect(await getBuffer()).toEqual([]);
  });

  test.each([503, 429])('SYNC_FLUSH retains item for retry on HTTP %i', async (status) => {
    const { pushBuffer, getBuffer } = jest.requireMock('../shared/storage');
    await pushBuffer({ sessionId: 's1', tabs: [{ title: 'Retry', url: 'https://retry.com' }], queuedAt: 1 });
    const c = client();
    (c.getSession as jest.Mock).mockRejectedValueOnce({ kind: 'server', status });

    const res = await handleMessage({ type: 'SYNC_FLUSH' });
    expect(res).toEqual({ ok: true, data: { flushed: 0 } });
    expect(await getBuffer()).toHaveLength(1);
  });
});

test('CAPTURE_NOW stores the report under the session id', async () => {
  await chrome.storage.local.remove('maintenanceBySession');
  const res = await handleMessage({ type: 'CAPTURE_NOW' });
  expect(res.ok).toBe(true);
  const stored = (await chrome.storage.local.get('maintenanceBySession')).maintenanceBySession;
  expect(stored.s1).toMatchObject({
    duplicates: expect.any(Array),
    staleTabs: expect.any(Array),
    liveDuplicates: expect.any(Array),
  });
  expect(typeof stored.s1.generatedAt).toBe('number');
});

test('GET_SESSION stores the report under the session id', async () => {
  await chrome.storage.local.remove('maintenanceBySession');
  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  const stored = (await chrome.storage.local.get('maintenanceBySession')).maintenanceBySession;
  expect(stored.s1).toMatchObject({
    duplicates: expect.any(Array),
    staleTabs: expect.any(Array),
    liveDuplicates: expect.any(Array),
  });
  expect(typeof stored.s1.generatedAt).toBe('number');
});

test('TAB_CLOSE_DUPES: keeps the active copy even when it is older, closes the rest (M3)', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 1, url: 'https://same.com', active: false, lastAccessed: 999, windowId: 1, groupId: -1 },
    { id: 2, url: 'https://same.com', active: true, lastAccessed: 1, windowId: 1, groupId: -1 },
    { id: 3, url: 'https://other.com', active: true, lastAccessed: 50, windowId: 1, groupId: -1 },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear();
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'TAB_CLOSE_DUPES', url: 'https://same.com', sessionId: 's1' });
  expect(res).toEqual({ ok: true, data: { closed: 1 } });
  expect(chrome.tabs.remove).toHaveBeenCalledWith([1]);
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('TAB_CLOSE_DUPES with fewer than two copies closes nothing but still refreshes', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 1, url: 'https://same.com', active: true, lastAccessed: 1, windowId: 1, groupId: -1 },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'TAB_CLOSE_DUPES', url: 'https://same.com', sessionId: 's1' });
  expect(res).toEqual({ ok: true, data: { closed: 0 } });
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('TAB_CLOSE_DUPES: tabs.remove rejecting still answers ok and still touches the session', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 1, url: 'https://same.com', active: false, lastAccessed: 1, windowId: 1, groupId: -1 },
    { id: 2, url: 'https://same.com', active: false, lastAccessed: 2, windowId: 1, groupId: -1 },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear().mockRejectedValueOnce(new Error('gone'));
  const res = await handleMessage({ type: 'TAB_CLOSE_DUPES', url: 'https://same.com', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('the sweep adds liveDuplicates: exact-url copies across windows, keeper active (M5)', async () => {
  await chrome.storage.local.remove('maintenanceBySession');
  // Plain mockResolvedValue, not Once: GET_SESSION queries twice (cleanup, then the
  // sweep) and both must see the same window. beforeEach resets this default per test.
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    { id: 1, url: 'https://same.example.com', title: 'A', active: true, lastAccessed: 10, windowId: 1, groupId: -1 },
    { id: 2, url: 'https://same.example.com', title: 'B', active: false, lastAccessed: 9, windowId: 2, groupId: -1 },
    { id: 3, url: 'https://unique.example.com', title: 'C', active: false, lastAccessed: 8, windowId: 1, groupId: -1 },
  ]);
  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  const stored = await chrome.storage.local.get('maintenanceBySession');
  expect(stored.maintenanceBySession.s1.liveDuplicates).toHaveLength(1);
  expect(stored.maintenanceBySession.s1.liveDuplicates[0]).toMatchObject({
    url: 'https://same.example.com',
    keep: expect.objectContaining({ id: 1 }),
    close: [expect.objectContaining({ id: 2 })],
  });
});

test('the live query failing still writes a row-only report (P3 behaviour never regresses)', async () => {
  await chrome.storage.local.remove('maintenanceBySession');
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  // Two queued Onces, not one: GET_SESSION fetches the session for its own response
  // and again inside the sweep. Queueing (instead of a plain mockResolvedValue) keeps
  // the factory default untouched for the tests that run after this one.
  const staleSession = {
    id: 's1',
    name: 'S1',
    updatedAt: 0,
    groups: [{ id: 'g', name: 'G', tabs: [{
      id: 't1',
      title: 'Old',
      url: 'https://old.example.com',
      groupId: 'g1',
      lastAccessedAt: new Date(Date.now() - 60 * 86_400_000).toISOString(),
    }] }],
  };
  (client.getSession as jest.Mock)
    .mockResolvedValueOnce(staleSession)
    .mockResolvedValueOnce(staleSession);
  // cleanupSession queries first and must succeed; the sweep's own live query is
  // second - that is the call the inner guard has to survive. Two queued Onces make
  // the rejection land on the sweep, not on cleanup. The call-count pin is what keeps
  // this test red before the live half exists: without it the report's placeholder
  // liveDuplicates ([]) already matches and the test would pass against old code.
  (chrome.tabs.query as jest.Mock)
    .mockResolvedValueOnce([{ id: 9, url: 'https://open.example.com' }])
    .mockRejectedValueOnce(new Error('query exploded'));
  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(chrome.tabs.query).toHaveBeenCalledTimes(2);
  const stored = await chrome.storage.local.get('maintenanceBySession');
  expect(stored.maintenanceBySession.s1.liveDuplicates).toEqual([]);
  expect(stored.maintenanceBySession.s1.staleTabs.map((t: { id: string }) => t.id)).toEqual(['t1']);
});

const staleSession = (url: string) => ({
  id: 's1',
  name: 'S1',
  updatedAt: 0,
  groups: [{ id: 'g', name: 'G', tabs: [{
    id: 't1',
    title: 'Old tab',
    url,
    groupId: 'g1',
    lastAccessedAt: new Date(Date.now() - 60 * 86_400_000).toISOString(),
  }] }],
});

const liveTab = (id: number, url: string, over: Record<string, unknown> = {}) => ({
  id, url, title: `Live ${id}`, active: false, lastAccessed: 1,
  windowId: 1, groupId: -1, ...over,
});

/**
 * Queue BOTH of GET_SESSION's getSession calls (its own response and the sweep's
 * re-fetch) with the same payload - one Once would let the sweep see the factory
 * default (no stale rows) and the archive stage would never run.
 */
function queueStaleSession(client: { getSession: unknown }, url: string) {
  const s = staleSession(url);
  (client.getSession as jest.Mock).mockResolvedValueOnce(s).mockResolvedValueOnce(s);
}

/** Fresh chrome.tabGroups stub: no jest-chrome defaults, no leftover Once queues. */
function stubTabGroups() {
  const tg: Record<string, jest.Mock> = {};
  (chrome as any).tabGroups = tg;
  tg.update = jest.fn().mockResolvedValue({});
  tg.get = jest.fn();
  return tg;
}

function stubTabsGroup() {
  const group = jest.fn().mockResolvedValue(7);
  (chrome.tabs as any).group = group;
  const ungroup = jest.fn();
  (chrome.tabs as any).ungroup = ungroup;
  return { group, ungroup };
}

test('auto-archive: an ungrouped stale copy is grouped, titled Archived, and the row leaves the list (M2)', async () => {
  await chrome.storage.local.remove('maintenanceBySession');
  const tg = stubTabGroups();
  const { group } = stubTabsGroup();
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  queueStaleSession(client, 'https://old.example.com');
  (chrome.tabs.query as jest.Mock).mockResolvedValue([liveTab(42, 'https://old.example.com')]);

  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  // Official docs: windowId is options.createProperties.windowId, not top-level.
  expect(group).toHaveBeenCalledWith({ tabIds: [42], createProperties: { windowId: 1 } });
  expect(tg.update).toHaveBeenCalledWith(7, { title: 'Archived' });
  const stored = await chrome.storage.local.get('maintenanceBySession');
  expect(stored.maintenanceBySession.s1.staleTabs).toEqual([]);
});

test('ARCHIVE_STALE moves the open copies into the Archived group and records an undoable entry (W18)', async () => {
  await setClientHistory({ entries: [], cursor: 0 });
  const tg = stubTabGroups();
  const { group } = stubTabsGroup();
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    liveTab(21, 'https://old.example.com'),
    liveTab(22, 'https://other.example.com'),
  ]);
  (chrome.storage.local.set as jest.Mock).mockClear();

  const res = await handleMessage({
    type: 'ARCHIVE_STALE',
    sessionId: 's1',
    urls: ['https://old.example.com'],
  });
  expect(res).toMatchObject({ ok: true, data: { archived: 1 } });
  expect(group).toHaveBeenCalledWith({ tabIds: [21], createProperties: { windowId: 1 } });
  expect(tg.update).toHaveBeenCalledWith(7, { title: 'Archived' });
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
  const history = await getClientHistory();
  expect(history?.cursor).toBe(1);
  expect(history?.entries[0]).toMatchObject({
    kind: 'stale-archive',
    tabIds: [21],
    sessionId: 's1',
  });
});

test('ARCHIVE_STALE is idempotent: an already archived copy is never moved again (W19)', async () => {
  await setClientHistory({ entries: [], cursor: 0 });
  const tg = stubTabGroups();
  tg.get = jest.fn().mockResolvedValue({ id: 9, title: 'Archived' });
  const { group } = stubTabsGroup();
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    liveTab(21, 'https://old.example.com', { groupId: 9 }),
  ]);

  const res = await handleMessage({
    type: 'ARCHIVE_STALE',
    sessionId: 's1',
    urls: ['https://old.example.com'],
  });
  expect(res).toEqual({ ok: true, data: { archived: 0 } });
  expect(group).not.toHaveBeenCalled();
  expect(tg.update).not.toHaveBeenCalled();
  expect((await getClientHistory())?.entries ?? []).toHaveLength(0);
});

test('ARCHIVE_STALE needs the session loaded and never groups in a foreign window (W18)', async () => {
  const storage = await import('../shared/storage');
  (storage.getBindingForSession as jest.Mock).mockResolvedValue(undefined);
  const tg = stubTabGroups();
  const { group } = stubTabsGroup();
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    liveTab(21, 'https://old.example.com'),
  ]);
  try {
    const res = await handleMessage({
      type: 'ARCHIVE_STALE',
      sessionId: 's1',
      urls: ['https://old.example.com'],
    });
    expect(res).toEqual({ ok: false, error: 'session-not-loaded' });
    expect(group).not.toHaveBeenCalled();
    expect(tg.update).not.toHaveBeenCalled();
  } finally {
    (storage.getBindingForSession as jest.Mock).mockResolvedValue({
      windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null, observedUrls: [],
    });
  }
});

test('a stale copy the user grouped under Work is never touched: the row stays listed (Review Focus 2)', async () => {
  await chrome.storage.local.remove('maintenanceBySession');
  const tg = stubTabGroups();
  tg.get = jest.fn().mockResolvedValue({ id: 5, title: 'Work' });
  const { group } = stubTabsGroup();
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  queueStaleSession(client, 'https://old.example.com');
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    liveTab(42, 'https://old.example.com', { groupId: 5 }),
  ]);

  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(tg.get).toHaveBeenCalledWith(5);
  expect(group).not.toHaveBeenCalled();
  const stored = await chrome.storage.local.get('maintenanceBySession');
  expect(stored.maintenanceBySession.s1.staleTabs.map((t: { id: string }) => t.id)).toEqual(['t1']);
});

test('tabGroups.get failing lists the row: unknown is never read as Archived (Review Focus 2)', async () => {
  await chrome.storage.local.remove('maintenanceBySession');
  const tg = stubTabGroups();
  tg.get = jest.fn().mockRejectedValue(new Error('nope'));
  const { group } = stubTabsGroup();
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  queueStaleSession(client, 'https://old.example.com');
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    liveTab(44, 'https://old.example.com', { groupId: 7 }),
  ]);

  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  // Resolution must be ATTEMPTED - without this the test would pass against code
  // that never talks to tabGroups at all (listed is what old code does anyway).
  expect(tg.get).toHaveBeenCalledWith(7);
  expect(group).not.toHaveBeenCalled();
  const stored = await chrome.storage.local.get('maintenanceBySession');
  expect(stored.maintenanceBySession.s1.staleTabs.map((t: { id: string }) => t.id)).toEqual(['t1']);
});

test('tabGroups.update failing rolls the copies back out and the row stays listed (M7, Review Focus 1)', async () => {
  await chrome.storage.local.remove('maintenanceBySession');
  const tg = stubTabGroups();
  tg.update = jest.fn().mockRejectedValue(new Error('title refused'));
  const { group, ungroup } = stubTabsGroup();
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  queueStaleSession(client, 'https://old.example.com');
  (chrome.tabs.query as jest.Mock).mockResolvedValue([liveTab(42, 'https://old.example.com')]);

  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(group).toHaveBeenCalledWith({ tabIds: [42], createProperties: { windowId: 1 } });
  expect(ungroup).toHaveBeenCalledWith([42]);
  const stored = await chrome.storage.local.get('maintenanceBySession');
  expect(stored.maintenanceBySession.s1.staleTabs.map((t: { id: string }) => t.id)).toEqual(['t1']);
});

test('a copy already inside the Archived group counts as handled: row gone, nothing grouped', async () => {
  await chrome.storage.local.remove('maintenanceBySession');
  const tg = stubTabGroups();
  tg.get = jest.fn().mockResolvedValue({ id: 9, title: 'Archived' });
  const { group } = stubTabsGroup();
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  queueStaleSession(client, 'https://old.example.com');
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    liveTab(43, 'https://old.example.com', { groupId: 9 }),
  ]);

  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(group).not.toHaveBeenCalled();
  const stored = await chrome.storage.local.get('maintenanceBySession');
  expect(stored.maintenanceBySession.s1.staleTabs).toEqual([]);
});

test('autoArchiveStale off: nothing is grouped or re-titled, every stale row stays (Review Focus 5)', async () => {
  await chrome.storage.sync.set({ settings: { autoArchiveStale: false } });
  try {
    await chrome.storage.local.remove('maintenanceBySession');
    const tg = stubTabGroups();
    tg.get = jest.fn().mockResolvedValue({ id: 5, title: 'Work' });
    const { group } = stubTabsGroup();
    const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
    queueStaleSession(client, 'https://old.example.com');
    // The copy IS grouped under Work: grouping or re-titling it would override the user's
    // own grouping, which is exactly the regression this test exists to catch. The title is
    // now read (the panel needs to know the row is not already Archived) but never written.
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      liveTab(42, 'https://old.example.com', { groupId: 5 }),
    ]);

    const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
    expect(res.ok).toBe(true);
    expect(tg.get).toHaveBeenCalledWith(5);
    expect(group).not.toHaveBeenCalled();
    expect(tg.update).not.toHaveBeenCalled();
    const stored = await chrome.storage.local.get('maintenanceBySession');
    expect(stored.maintenanceBySession.s1.staleTabs).toMatchObject([
      { id: 't1', live: true, archivable: true },
    ]);
  } finally {
    await chrome.storage.sync.remove('settings');
  }
});

test('a stale row whose copy already sits in Archived is listed but not archivable (W19)', async () => {
  await chrome.storage.sync.set({ settings: { autoArchiveStale: false } });
  try {
    await chrome.storage.local.remove('maintenanceBySession');
    const tg = stubTabGroups();
    tg.get = jest.fn().mockResolvedValue({ id: 9, title: 'Archived' });
    const { group } = stubTabsGroup();
    const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
    queueStaleSession(client, 'https://old.example.com');
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      liveTab(42, 'https://old.example.com', { groupId: 9 }),
    ]);

    await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
    expect(group).not.toHaveBeenCalled();
    const stored = await chrome.storage.local.get('maintenanceBySession');
    expect(stored.maintenanceBySession.s1.staleTabs).toMatchObject([
      { id: 't1', live: true, archivable: false, archived: true },
    ]);
  } finally {
    await chrome.storage.sync.remove('settings');
  }
});

test('stale copies in two windows are grouped per window, one Archived group each', async () => {
  await chrome.storage.local.remove('maintenanceBySession');
  const tg = stubTabGroups();
  const { group } = stubTabsGroup();
  group.mockReset().mockResolvedValueOnce(7).mockResolvedValueOnce(8);
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  queueStaleSession(client, 'https://old.example.com');
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    liveTab(1, 'https://old.example.com', { windowId: 1 }),
    liveTab(2, 'https://old.example.com', { windowId: 2 }),
  ]);

  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(group).toHaveBeenNthCalledWith(1, { tabIds: [1], createProperties: { windowId: 1 } });
  expect(group).toHaveBeenNthCalledWith(2, { tabIds: [2], createProperties: { windowId: 2 } });
  expect(tg.update).toHaveBeenNthCalledWith(1, 7, { title: 'Archived' });
  expect(tg.update).toHaveBeenNthCalledWith(2, 8, { title: 'Archived' });
  const stored = await chrome.storage.local.get('maintenanceBySession');
  expect(stored.maintenanceBySession.s1.staleTabs).toEqual([]);
});

describe('operations handlers', () => {
  it('TAB_DELETE returns the borrowed operationId', async () => {
    const { handleMessage } = await import('./handlers');
    const client = (await import('../shared/apiClient')).apiClientFor('') as any;
    client.getOperations.mockResolvedValueOnce([{ id: 'op1', kind: 'tab-delete' }]);
    const res = await handleMessage({ type: 'TAB_DELETE', id: 't1' });
    expect(res).toEqual({ ok: true, data: { operationId: 'op1' } });
  });

  it('TAB_DELETE omits the id when the newest row is another kind', async () => {
    const { handleMessage } = await import('./handlers');
    const client = (await import('../shared/apiClient')).apiClientFor('') as any;
    client.getOperations.mockResolvedValueOnce([{ id: 'opX', kind: 'split' }]);
    const res = await handleMessage({ type: 'TAB_DELETE', id: 't1' });
    expect(res).toEqual({ ok: true, data: {} });
  });

  it('GROUP_SPLIT returns the split plus the borrowed id', async () => {
    const { handleMessage } = await import('./handlers');
    const client = (await import('../shared/apiClient')).apiClientFor('') as any;
    client.splitGroup.mockResolvedValueOnce({ session: { id: 's1' }, mode: 'ai', groupsCreated: 2 });
    client.getOperations.mockResolvedValueOnce([{ id: 'opSplit', kind: 'split' }]);
    const res = await handleMessage({ type: 'GROUP_SPLIT', sessionId: 's1', groupId: 'g1' });
    expect(res.ok).toBe(true);
    expect((res as any).data).toEqual({ session: { id: 's1' }, mode: 'ai', groupsCreated: 2, operationId: 'opSplit' });
  });

  it('GROUP_DELETE returns the borrowed operation id', async () => {
    const { handleMessage } = await import('./handlers');
    const client = (await import('../shared/apiClient')).apiClientFor('') as any;
    client.getOperations.mockResolvedValueOnce([{ id: 'opG', kind: 'group-delete' }]);
    const res = await handleMessage({ type: 'GROUP_DELETE', id: 'g1' });
    expect(res).toMatchObject({ ok: true, data: { operationId: 'opG' } });
  });

  it('SESSION_DELETE returns the borrowed operation id and touches the session', async () => {
    const { handleMessage } = await import('./handlers');
    const client = (await import('../shared/apiClient')).apiClientFor('') as any;
    client.getOperations.mockResolvedValueOnce([{ id: 'opS', kind: 'session-delete' }]);
    (chrome.storage.local.set as jest.Mock).mockClear();
    const res = await handleMessage({ type: 'SESSION_DELETE', id: 's1' });
    expect(res).toMatchObject({ ok: true, data: { operationId: 'opS' } });
    expect(chrome.storage.local.set).toHaveBeenCalledWith(
      expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
    );
  });

  it('SESSION_DELETE drops the binding that named the deleted session (W10)', async () => {
    const { handleMessage } = await import('./handlers');
    const client = (await import('../shared/apiClient')).apiClientFor('') as any;
    client.getOperations.mockResolvedValueOnce([]);
    await chrome.storage.local.set({
      windowBindings: [
        { windowId: 3, sessionId: 's1', dirty: false, lastSyncAt: null },
        { windowId: 4, sessionId: 's2', dirty: false, lastSyncAt: null },
      ],
    });
    const res = await handleMessage({ type: 'SESSION_DELETE', id: 's1' });
    expect(res).toMatchObject({ ok: true });
    // A binding to a deleted session would make the window "loaded" into nothing: the next load
    // would fail its outgoing capture on a 404 and no session could be loaded there again.
    const stored = (await chrome.storage.local.get('windowBindings')).windowBindings;
    expect(stored).toEqual([{ windowId: 4, sessionId: 's2', dirty: false, lastSyncAt: null }]);
  });

  it('OPERATIONS_LIST returns the rows', async () => {
    const { handleMessage } = await import('./handlers');
    const client = (await import('../shared/apiClient')).apiClientFor('') as any;
    client.getOperations.mockResolvedValueOnce([{ id: 'op1', kind: 'tab-delete' }]);
    const res = await handleMessage({ type: 'OPERATIONS_LIST', limit: 20 });
    expect(res).toEqual({ ok: true, data: [{ id: 'op1', kind: 'tab-delete' }] });
  });

  it('OPERATION_UNDO writes sessionTouchedAt on success', async () => {
    const { handleMessage } = await import('./handlers');
    const client = (await import('../shared/apiClient')).apiClientFor('') as any;
    client.undoOperation.mockResolvedValueOnce({ ok: true, kind: 'tab-delete' });
    const spy = jest.spyOn(chrome.storage.local, 'set');
    const res = await handleMessage({ type: 'OPERATION_UNDO', id: 'op1' });
    expect(res).toEqual({ ok: true, data: { ok: true, kind: 'tab-delete' } });
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ sessionTouchedAt: expect.any(Number) }));
  });

  // Ruling P5b-T6-R1: the spec's Testing section mandates the failure path too. The
  // error text makes this fail on the unimplemented message ('unknown message') rather
  // than passing vacuously, and the storage assertion proves the rejected undo never
  // reaches the sessionTouchedAt write.
  it('OPERATION_UNDO returns { ok:false } and does not touch session when undoOperation rejects', async () => {
    const { handleMessage } = await import('./handlers');
    const client = (await import('../shared/apiClient')).apiClientFor('') as any;
    client.undoOperation.mockRejectedValueOnce(new Error('already undone'));
    (chrome.storage.local.set as jest.Mock).mockClear();
    const res = await handleMessage({ type: 'OPERATION_UNDO', id: 'op1' });
    expect(res).toEqual({ ok: false, error: 'already undone' });
    expect(res.ok).toBe(false);
    expect(chrome.storage.local.set).not.toHaveBeenCalledWith(
      expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
    );
  });
});

test('CLIENT_UNDO steps the cursor back, applies the inverse, and keeps the entry for redo', async () => {
  await setClientHistory({
    entries: [{ id: 'a', kind: 'dedupe-close', tabIds: [], tabs: [{ url: 'https://x.com', windowId: 1 }], createdAt: 1, sessionId: 's1' }],
    cursor: 1,
  });
  // The just-closed tab is not open, so resolution leaves the recorded windowId untouched.
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 99 } as any);
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: true, data: { kind: 'dedupe-close' } });
  expect(chrome.tabs.create).toHaveBeenCalledWith({ windowId: 1, url: 'https://x.com' });
  const h = await getClientHistory();
  expect(h?.cursor).toBe(0);
  expect(h?.entries).toHaveLength(1);
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('CLIENT_UNDO for stale-archive does NOT touch the session (Review Focus 4)', async () => {
  await setClientHistory({
    entries: [{ id: 'a', kind: 'stale-archive', tabIds: [42], tabs: [{ url: 'https://x.com', windowId: 1 }], createdAt: 1, sessionId: 's1' }],
    cursor: 1,
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 42, url: 'https://x.com', windowId: 1 }]);
  (chrome.tabs as any).ungroup = (chrome.tabs as any).ungroup ?? jest.fn();
  (chrome.tabs as any).ungroup.mockClear().mockResolvedValue(undefined);
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: true, data: { kind: 'stale-archive' } });
  expect((chrome.tabs as any).ungroup).toHaveBeenCalledWith([42]);
  // stale-archive is the only kind that skips sessionTouchedAt. The store itself now lives in
  // storage.local (P5f-D1), so the pin is the absence of the session marker, not the absence of
  // every local write.
  expect(chrome.storage.local.set).not.toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('CLIENT_UNDO at the start is a no-op failure', async () => {
  await setClientHistory({ entries: [], cursor: 0 });
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: false, error: 'undo-failed' });
  expect(await getClientHistory()).toEqual({ entries: [], cursor: 0 });
});

test('CLIENT_UNDO keeps the history when the inverse throws', async () => {
  await setClientHistory({
    entries: [{ id: 'a', kind: 'restore', tabIds: [42], tabs: [{ url: 'https://x.com', windowId: 1 }], createdAt: 1, sessionId: 's1' }],
    cursor: 1,
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 42, url: 'https://x.com', windowId: 1 }]);
  (chrome.tabs.remove as jest.Mock).mockClear().mockRejectedValueOnce(new Error('boom'));
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: false, error: 'undo-failed' });
  expect((await getClientHistory())?.cursor).toBe(1);
});

test('CLIENT_UNDO reopens a close-to-save by url after a restart (headline)', async () => {
  await setClientHistory({
    entries: [
      { id: 'a', kind: 'close-to-save', tabIds: [7], tabs: [{ url: 'https://x.com', windowId: 1 }], createdAt: 1, sessionId: 's1' },
    ],
    cursor: 1,
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]); // the recorded id is gone after restart
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 99 } as any);
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: true, data: { kind: 'close-to-save' } });
  expect(chrome.tabs.create).toHaveBeenCalledWith({ windowId: 1, url: 'https://x.com' });
});

test('CLIENT_UNDO of an id direction with unresolved tabs is read-only (Review Focus 4)', async () => {
  await setClientHistory({
    entries: [
      { id: 'a', kind: 'restore', tabIds: [7], tabs: [{ url: 'https://x.com', windowId: 1 }], createdAt: 1, sessionId: 's1' },
    ],
    cursor: 1,
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  (chrome.tabs.remove as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: false, error: 'undo-failed' });
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
  expect((await getClientHistory())?.cursor).toBe(1);
});

test('CLIENT_UNDO refuses a malformed entry instead of closing a stale tab (P5f-D5)', async () => {
  // A malformed entry has no `tabs`, so resolution throws and `found` stays 0. The handler must
  // refuse the id direction rather than calling chrome.tabs.remove with the stale stored ids.
  await setClientHistory({
    entries: [{ id: 'bad', kind: 'restore', tabIds: [1], tabs: undefined, createdAt: 1, sessionId: 's1' } as any],
    cursor: 1,
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  (chrome.tabs.remove as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: false, error: 'undo-failed' });
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
  expect((await getClientHistory())?.cursor).toBe(1);
});

test('CLIENT_UNDO resolves tabs inside the session window only (W2)', async () => {
  // The session is loaded in window 2; a same-url tab in window 3 belongs to another session.
  // Treating it as "the" tab would close a window this action must never touch.
  await setClientHistory({
    entries: [
      { id: 'a', kind: 'restore', tabIds: [99], tabs: [{ url: 'https://x.com', windowId: 2 }], createdAt: 1, sessionId: 's1' },
    ],
    cursor: 1,
  });
  const { getBindingForSession } = jest.requireMock('../shared/storage');
  getBindingForSession.mockResolvedValueOnce({
    windowId: 2, sessionId: 's1', dirty: false, lastSyncAt: null,
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 5, windowId: 3, url: 'https://x.com' }]);
  (chrome.tabs.remove as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: false, error: 'undo-failed' });
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
  (chrome.tabs.query as jest.Mock).mockResolvedValue(undefined);
});

test('CLIENT_HISTORY_LIST does not repoint an entry at another session window (W2)', async () => {
  await setClientHistory({
    entries: [
      { id: 'a', kind: 'restore', tabIds: [99], tabs: [{ url: 'https://x.com', windowId: 2 }], createdAt: 1, sessionId: 's1' },
    ],
    cursor: 1,
  });
  const { getBindings } = jest.requireMock('../shared/storage');
  getBindings.mockResolvedValueOnce([{ windowId: 2, sessionId: 's1', dirty: false, lastSyncAt: null }]);
  (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 5, windowId: 3, url: 'https://x.com' }]);
  const res = await handleMessage({ type: 'CLIENT_HISTORY_LIST' });
  const row = (res as any).data.entries[0];
  expect((res as any).data.found.a).toBe(0);
  expect(row.tabIds).toEqual([99]);
  expect(row.tabs[0].windowId).toBe(2);
  (chrome.tabs.query as jest.Mock).mockResolvedValue(undefined);
});

test('CLIENT_HISTORY_STEP redo applies forward and rewrites tabIds (Review Focus 1)', async () => {
  await setClientHistory({
    entries: [{ id: 'a', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://x.com', windowId: 2 }], createdAt: 1 }],
    cursor: 0,
  });
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 77 } as any);
  const res = await handleMessage({ type: 'CLIENT_HISTORY_STEP', direction: 'redo' });
  expect(res).toEqual({ ok: true, data: { kind: 'restore' } });
  const h = await getClientHistory();
  expect(h?.cursor).toBe(1);
  expect(h?.entries[0].tabIds).toEqual([77]);
});

test('CLIENT_HISTORY_LIST returns the stored history with an empty found map', async () => {
  await setClientHistory({ entries: [], cursor: 0 });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  const res = await handleMessage({ type: 'CLIENT_HISTORY_LIST' });
  expect(res).toEqual({ ok: true, data: { entries: [], cursor: 0, found: {}, needsLoad: {} } });
});

test('CLIENT_HISTORY_LIST repairs ids by url after a restart (Review Focus 2, 3)', async () => {
  await setClientHistory({
    entries: [
      { id: 'a', kind: 'close-to-save', tabIds: [7], tabs: [{ url: 'https://x.com', windowId: 1 }], createdAt: 1, sessionId: 's1' },
    ],
    cursor: 1,
  });
  // The live tab has a different id; one entry in the query has no numeric id and must be ignored.
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    { url: 'https://ignored.com', windowId: 9 },
    { id: 99, url: 'https://x.com', windowId: 1 },
  ]);
  const res = await handleMessage({ type: 'CLIENT_HISTORY_LIST' });
  expect(res).toEqual({
    ok: true,
    data: {
      entries: [
        { id: 'a', kind: 'close-to-save', tabIds: [99], tabs: [{ url: 'https://x.com', windowId: 1 }], createdAt: 1, sessionId: 's1' },
      ],
      cursor: 1,
      found: { a: 1 },
      needsLoad: { a: false },
    },
  });
});

test('CLIENT_HISTORY_LIST survives a malformed entry (Review Focus 3)', async () => {
  await setClientHistory({
    entries: [{ id: 'bad', kind: 'restore', tabIds: [1], createdAt: 1 } as any],
    cursor: 1,
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  const res = await handleMessage({ type: 'CLIENT_HISTORY_LIST' });
  expect(res.ok).toBe(true);
  expect((res as any).data.found).toEqual({ bad: 0 });
});

test('CLIENT_HISTORY_LIST marks a dormant and a legacy entry as needing a load', async () => {
  await setClientHistory({
    cursor: 2,
    entries: [
      { id: 'a', kind: 'restore', tabIds: [1], tabs: [], createdAt: 1, sessionId: 's2' },
      { id: 'b', kind: 'restore', tabIds: [2], tabs: [], createdAt: 2 },
    ],
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  const res = await handleMessage({ type: 'CLIENT_HISTORY_LIST' });
  expect((res as any).data.needsLoad).toEqual({ a: true, b: true });
});

test('CLIENT_UNDO refuses a live step for a dormant session', async () => {
  await setClientHistory({
    cursor: 1,
    entries: [{
      id: 'a', kind: 'restore', tabIds: [1],
      tabs: [{ url: 'https://a.com', windowId: 9 }], createdAt: 1, sessionId: 's2',
    }],
  });
  const { getBindingForSession } = jest.requireMock('../shared/storage');
  (getBindingForSession as jest.Mock).mockResolvedValueOnce(null);
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  (chrome.tabs.remove as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: false, error: 'session-not-loaded' });
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
  expect((await getClientHistory())?.cursor).toBe(1);
});

/** The newest entry of the session client history, written at every Chrome-only write site. */
const lastEntry = async () => (await getClientHistory())?.entries.at(-1);

test('RESTORE appends the created tabs to the client history', async () => {
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue({
    id: 's1',
    name: 'S1',
    updatedAt: 0,
    groups: [{ id: 'g', name: 'G', tabs: [{ id: 't', title: 'r1', url: 'https://r1.com' }] }],
  });
  const { getBindingForSession } = jest.requireMock('../shared/storage');
  (getBindingForSession as jest.Mock).mockResolvedValueOnce({
    windowId: 5, sessionId: 's1', dirty: false, lastSyncAt: null,
  });
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 100 });
  await setClientHistory(null);

  const res = await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'all' });

  expect(res.ok).toBe(true);
  expect(await lastEntry()).toMatchObject({
    kind: 'restore',
    tabIds: [100],
    tabs: [{ url: 'https://r1.com', windowId: 5 }],
    // W11: without it the row is permanently needsLoad, so its Undo is disabled.
    sessionId: 's1',
  });
});

test('RESTORE_TABS appends the opened tabs to the client history', async () => {
  const { getBindingForSession } = jest.requireMock('../shared/storage');
  (getBindingForSession as jest.Mock).mockResolvedValueOnce({
    windowId: 5, sessionId: 's1', dirty: false, lastSyncAt: null,
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    { id: 1, windowId: 5, url: 'https://a.com' },
  ]);
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 200 });
  await setClientHistory(null);

  const res = await handleMessage({
    type: 'RESTORE_TABS',
    urls: ['https://a.com', 'https://r1.com'],
    sessionId: 's1',
  });

  expect(res).toEqual({ ok: true, data: { opened: 1 } });
  expect(await lastEntry()).toMatchObject({
    kind: 'restore',
    tabIds: [200],
    tabs: [{ url: 'https://r1.com', windowId: 5 }],
    sessionId: 's1',
  });
});

test('CLOSE_TO_SAVE appends the closed tabs to the client history (Review Focus 5)', async () => {
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue({
    id: 's1',
    name: 'S1',
    updatedAt: 0,
    groups: [{ id: 'g', name: 'G', tabs: [{ id: 't', title: 'a', url: 'https://a.com' }] }],
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    { id: 10, windowId: 1, url: 'https://a.com' },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear().mockResolvedValue(undefined);
  await setClientHistory(null);

  const res = await handleMessage({ type: 'CLOSE_TO_SAVE', sessionId: 's1' });

  expect(res).toEqual({ ok: true, data: { closed: 1 } });
  expect(await lastEntry()).toMatchObject({
    kind: 'close-to-save',
    tabIds: [10],
    tabs: [{ url: 'https://a.com', windowId: 1 }],
  });
});

test('TAB_CLOSE_DUPES appends the closed copies to the client history', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 1, url: 'https://same.com', active: true, lastAccessed: 1, windowId: 1, groupId: -1 },
    { id: 2, url: 'https://same.com', active: false, lastAccessed: 2, windowId: 1, groupId: -1 },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear().mockResolvedValue(undefined);
  await setClientHistory(null);

  const res = await handleMessage({ type: 'TAB_CLOSE_DUPES', url: 'https://same.com', sessionId: 's1' });

  expect(res).toEqual({ ok: true, data: { closed: 1 } });
  expect(await lastEntry()).toMatchObject({
    kind: 'dedupe-close',
    tabIds: [2],
    tabs: [{ url: 'https://same.com', windowId: 1 }],
  });
});

test('a new action after an undo truncates the redo tail (Review Focus 2, handler level)', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 1, url: 'https://same.com', active: true, lastAccessed: 1, windowId: 1, groupId: -1 },
    { id: 2, url: 'https://same.com', active: false, lastAccessed: 2, windowId: 1, groupId: -1 },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear().mockResolvedValue(undefined);
  await setClientHistory({
    entries: [
      { id: 'A', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 1 },
      { id: 'B', kind: 'dedupe-close', tabIds: [2], tabs: [{ url: 'https://b.com', windowId: 1 }], createdAt: 2 },
    ],
    cursor: 1,
  });

  const res = await handleMessage({ type: 'TAB_CLOSE_DUPES', url: 'https://same.com', sessionId: 's1' });

  expect(res).toEqual({ ok: true, data: { closed: 1 } });
  const h = await getClientHistory();
  // The undone tail ('B') is discarded; the new dedupe-close lands at index 1 with the cursor
  // advanced to 2, so the only entry left is the one just applied.
  expect(h?.entries).toHaveLength(2);
  expect(h?.entries[0].id).toBe('A');
  expect(h?.entries[1].kind).toBe('dedupe-close');
  expect(h?.entries[1].tabIds).toEqual([2]);
  expect(h?.cursor).toBe(2);
});

test('TAB_CLOSE_DUPES that finds nothing to close does not append (Review Focus 2 negative)', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 1, url: 'https://same.com', active: true, lastAccessed: 1, windowId: 1, groupId: -1 },
  ]);
  await setClientHistory({
    entries: [
      { id: 'A', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 1 },
    ],
    cursor: 1,
  });

  const res = await handleMessage({ type: 'TAB_CLOSE_DUPES', url: 'https://same.com', sessionId: 's1' });

  expect(res).toEqual({ ok: true, data: { closed: 0 } });
  const h = await getClientHistory();
  expect(h?.entries.map((e) => e.id)).toEqual(['A']);
  expect(h?.cursor).toBe(1);
});

test('auto-archive appends the grouped tabs to the client history (P5c-D4, Review Focus 4)', async () => {
  await chrome.storage.local.remove('maintenanceBySession');
  stubTabGroups();
  stubTabsGroup();
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  queueStaleSession(client, 'https://old.example.com');
  (chrome.tabs.query as jest.Mock).mockResolvedValue([liveTab(42, 'https://old.example.com')]);
  await setClientHistory(null);

  await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });

  expect(await lastEntry()).toMatchObject({
    kind: 'stale-archive',
    tabIds: [42],
    tabs: [{ url: 'https://old.example.com', windowId: 1 }],
  });
});

test('CAPTURE_NOW uses the sender window, not the focused window', async () => {
  const { chromeAdapter } = await import('../shared/chromeAdapter');
  (chrome.windows.getCurrent as jest.Mock).mockResolvedValue({ id: 999 });
  await handleMessage({ type: 'CAPTURE_NOW' }, 1);
  expect(chromeAdapter.queryWindowTabs).toHaveBeenCalledWith(1);
  expect(chrome.windows.getCurrent).not.toHaveBeenCalled();
});

test('CAPTURE_NOW removes a binding whose window is gone', async () => {
  const { chromeAdapter } = await import('../shared/chromeAdapter');
  (chromeAdapter.queryWindowTabs as jest.Mock).mockRejectedValueOnce(new Error('No window'));
  (chrome.windows as any).get = jest.fn().mockRejectedValueOnce(new Error('No window'));
  const { getBindings } = jest.requireMock('../shared/storage');
  getBindings.mockResolvedValueOnce([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
  ]);
  await chrome.storage.local.set({
    windowBindings: [{ windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null }],
  });
  const res = await handleMessage({ type: 'CAPTURE_NOW' }, 1);
  expect(res).toEqual({ ok: false, error: 'window-gone' });
  const stored = (await chrome.storage.local.get('windowBindings')).windowBindings;
  expect(stored).toEqual([]);
});

test('LOAD_PREVIEW counts close/open/strays for an unbound window', async () => {
  const { getBindings } = jest.requireMock('../shared/storage');
  getBindings.mockResolvedValueOnce([]);
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValueOnce({
    id: 's2', name: 'Target', updatedAt: 0,
    groups: [{ id: 'g', name: 'G', tabs: [{ id: 'a', title: 'A', url: 'https://a.com' }] }],
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 1, url: 'https://a.com' },
    { id: 2, url: 'https://stray.com' },
  ]);
  const res = await handleMessage({ type: 'LOAD_PREVIEW', sessionId: 's2' }, 1);
  expect((res as any).data).toEqual({
    targetName: 'Target', close: 1, open: 0, strays: 1, targetEmpty: false,
    alreadyLoaded: false,
  });
});

test('LOAD_PREVIEW reports the window that already holds the session', async () => {
  const { getBindings } = jest.requireMock('../shared/storage');
  getBindings.mockResolvedValueOnce([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
    { windowId: 7, sessionId: 's2', dirty: false, lastSyncAt: null },
  ]);
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValueOnce({
    id: 's2', name: 'Target', updatedAt: 0,
    groups: [{ id: 'g', name: 'G', tabs: [{ id: 'a', title: 'A', url: 'https://a.com' }] }],
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([{ id: 1, url: 'https://a.com' }]);
  (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 7 });
  const res = await handleMessage({ type: 'LOAD_PREVIEW', sessionId: 's2' }, 1);
  expect((res as any).data.loadedInWindowId).toBe(7);
});

test('CLIENT_UNDO reopens in the current window when the recorded windowId is dead (Review Focus 5)', async () => {
  await setClientHistory({
    entries: [
      { id: 'a', kind: 'close-to-save', tabIds: [7], tabs: [{ url: 'https://x.com', windowId: 1 }], createdAt: 1 },
    ],
    cursor: 1,
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  (chrome.tabs.create as jest.Mock)
    .mockClear()
    .mockRejectedValueOnce(new Error('No window with id: 1'))
    .mockResolvedValueOnce({ id: 100 } as any);
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: true, data: { kind: 'close-to-save' } });
  expect(chrome.tabs.create).toHaveBeenNthCalledWith(1, { windowId: 1, url: 'https://x.com' });
  expect(chrome.tabs.create).toHaveBeenNthCalledWith(2, { url: 'https://x.com' });
});

describe('LOAD_SESSION', () => {
  const target = {
    id: 's2', name: 'Target', updatedAt: 0,
    groups: [{ id: 'g', name: 'G', tabs: [{ id: 'a', title: 'A', url: 'https://a.com' }] }],
  };

  beforeEach(() => {
    (chrome.tabs.create as jest.Mock).mockResolvedValue({ id: 100 } as any);
  });

  test('captures the outgoing session before closing anything', async () => {
    const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
    (client.getSession as jest.Mock).mockResolvedValue(target);
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      { id: 1, url: 'https://old.com' },
    ]);
    (chrome.tabs.remove as jest.Mock).mockClear();
    await handleMessage({ type: 'LOAD_SESSION', sessionId: 's2', strays: 'discard' }, 1);
    const syncOrder = (client.syncMerge as jest.Mock).mock.invocationCallOrder[0];
    const closeOrder = (chrome.tabs.remove as jest.Mock).mock.invocationCallOrder[0];
    expect(syncOrder).toBeLessThan(closeOrder);
    expect(chrome.tabs.remove).toHaveBeenCalledWith([1]);
  });

  test('aborts with no tab change when the final capture fails', async () => {
    const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
    (client.getSession as jest.Mock).mockResolvedValue(target);
    (client.syncMerge as jest.Mock).mockRejectedValueOnce({ kind: 'http' });
    (chrome.tabs.remove as jest.Mock).mockClear();
    const res = await handleMessage({ type: 'LOAD_SESSION', sessionId: 's2', strays: 'discard' }, 1);
    expect(res).toEqual({ ok: false, error: 'load-capture-failed' });
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
  });

  test('proceeds when the outgoing capture was queued in the buffer (W3)', async () => {
    const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
    (client.getSession as jest.Mock).mockResolvedValue(target);
    (client.syncMerge as jest.Mock).mockRejectedValueOnce({ kind: 'network' });
    (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 1, url: 'https://old.com' }]);
    (chrome.tabs.remove as jest.Mock).mockClear();
    const res = await handleMessage({ type: 'LOAD_SESSION', sessionId: 's2', strays: 'discard' }, 1);
    // The payload is safely in syncBuffer, so the swap may go ahead (the spec's W3 wording).
    expect(res).toMatchObject({ ok: true });
    expect(chrome.tabs.remove).toHaveBeenCalledWith([1]);
  });

  test('saves strays as a new session, then loads the target', async () => {
    const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
    (client.getSession as jest.Mock).mockResolvedValue(target);
    (chrome.tabs.query as jest.Mock)
      .mockResolvedValueOnce([{ id: 2, url: 'https://stray.com' }])
      .mockResolvedValue([{ id: 9, url: 'https://a.com' }]);
    const { getBindings } = jest.requireMock('../shared/storage');
    getBindings.mockResolvedValue([]);
    (client.createSession as jest.Mock).mockResolvedValueOnce({ id: 'new1', name: 'Strays' });
    const res = await handleMessage({ type: 'LOAD_SESSION', sessionId: 's2', strays: 'new' }, 1);
    expect(client.createSession).toHaveBeenCalled();
    expect(client.syncMerge).toHaveBeenCalledWith('tok', 'new1', expect.any(Array));
    expect((res as any).data.savedSessionId).toBe('new1');
    const stored = (await chrome.storage.local.get('windowBindings')).windowBindings;
    expect(stored.at(-1)).toMatchObject({ windowId: 1, sessionId: 's2' });
  });

  test('merge keeps the strays open and does not close them', async () => {
    const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
    (client.getSession as jest.Mock).mockResolvedValue(target);
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      { id: 2, url: 'https://stray.com' },
    ]);
    (chrome.tabs.remove as jest.Mock).mockClear();
    await handleMessage({ type: 'LOAD_SESSION', sessionId: 's2', strays: 'merge' }, 1);
    expect(client.syncMerge).toHaveBeenCalledWith('tok', 's2', expect.any(Array));
    expect(chrome.tabs.remove).not.toHaveBeenCalledWith([2]);
  });

  test('a session loaded elsewhere is focused instead of loaded twice', async () => {
    const { getBindings } = jest.requireMock('../shared/storage');
    getBindings.mockResolvedValueOnce([
      { windowId: 7, sessionId: 's2', dirty: false, lastSyncAt: null },
    ]);
    (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 7 });
    (chrome.tabs.remove as jest.Mock).mockClear();
    const res = await handleMessage({ type: 'LOAD_SESSION', sessionId: 's2', strays: 'discard' }, 1);
    expect((res as any).data.focused).toBe(true);
    expect(chrome.windows.update).toHaveBeenCalledWith(7, { focused: true });
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
  });

  test('clears the target session closedSince, so switching back does not delete its rows', async () => {
    const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
    (client.getSession as jest.Mock).mockResolvedValue(target);
    (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
    // A row closed in an earlier life of this window is past the grace period. Reloading the
    // session reopens it, so its timestamp must not survive to the sweep that runs next.
    await chrome.storage.local.set({
      closedSinceBySession: { s2: { 'https://a.com': Date.now() - 500_000 } },
    });
    await handleMessage({ type: 'LOAD_SESSION', sessionId: 's2', strays: 'discard' }, 1);
    const cs = (await chrome.storage.local.get('closedSinceBySession')).closedSinceBySession;
    expect(cs.s2 ?? {}).toEqual({});
  });

  test('loading the already-bound session is a no-op', async () => {
    const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
    (client.getSession as jest.Mock).mockResolvedValue({
      id: 's1', name: 'S', updatedAt: 0, groups: [],
    });
    const { getBindings } = jest.requireMock('../shared/storage');
    getBindings.mockResolvedValue([
      { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
    ]);
    (chrome.tabs.remove as jest.Mock).mockClear();
    const res = await handleMessage({ type: 'LOAD_SESSION', sessionId: 's1', strays: 'discard' }, 1);
    expect(res).toMatchObject({ ok: true, data: { closed: 0, opened: 0, reused: 0 } });
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
  });

  test('opens a keep-alive tab before closing all tabs, then removes it once target tabs open', async () => {
    const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
    (client.getSession as jest.Mock).mockResolvedValue(target);
    const { getBindings } = jest.requireMock('../shared/storage');
    getBindings.mockResolvedValue([
      { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
    ]);
    (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 1, url: 'https://old.com' }]);
    (chrome.tabs.create as jest.Mock)
      .mockClear()
      .mockResolvedValueOnce({ id: 999 })
      .mockResolvedValueOnce({ id: 100 });
    (chrome.tabs.remove as jest.Mock).mockClear();

    const res = await handleMessage({ type: 'LOAD_SESSION', sessionId: 's2', strays: 'discard' }, 1);
    expect(res).toMatchObject({ ok: true, data: { closed: 1, opened: 1 } });
    const createOrder = (chrome.tabs.create as jest.Mock).mock.invocationCallOrder[0];
    const removeOrder = (chrome.tabs.remove as jest.Mock).mock.invocationCallOrder[0];
    expect(createOrder).toBeLessThan(removeOrder);
    expect(chrome.tabs.remove).toHaveBeenNthCalledWith(1, [1]);
    expect(chrome.tabs.remove).toHaveBeenNthCalledWith(2, 999);
  });
});

describe('CLOSE_TO_SAVE is window-scoped', () => {
  test('captures first, closes only this window, and keeps the binding', async () => {
    const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
    (client.getSession as jest.Mock).mockResolvedValue({
      id: 's1', name: 'S', updatedAt: 0,
      groups: [{ id: 'g1', name: 'G', tabs: [{ id: 'a', title: 'A', url: 'https://a.com' }] }],
    });
    const { getBindings } = jest.requireMock('../shared/storage');
    getBindings.mockResolvedValue([
      { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
    ]);
    await chrome.storage.local.set({
      windowBindings: [{ windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null, observedUrls: ['https://a.com'] }],
    });
    (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 1, url: 'https://a.com' }]);
    (chrome.tabs.remove as jest.Mock).mockClear();
    const res = await handleMessage({ type: 'CLOSE_TO_SAVE', groupId: 'g1' }, 1);
    expect(res).toMatchObject({ ok: true, data: { closed: 1 } });
    expect(chrome.tabs.query).toHaveBeenCalledWith({ windowId: 1 });
    expect(chrome.tabs.remove).toHaveBeenCalledWith([1]);
    const bindings = (await chrome.storage.local.get('windowBindings')).windowBindings;
    expect(bindings).toHaveLength(1);
    expect(bindings[0].sessionId).toBe('s1');
    expect(bindings[0].observedUrls).not.toContain('https://a.com');
    const history = (await chrome.storage.local.get('clientHistory')).clientHistory;
    expect(history.entries.at(-1)).toMatchObject({ kind: 'close-to-save', sessionId: 's1' });
  });

  test('a dormant window cannot close to save', async () => {
    const { getBindings } = jest.requireMock('../shared/storage');
    getBindings.mockResolvedValueOnce([]);
    expect(await handleMessage({ type: 'CLOSE_TO_SAVE', groupId: 'g1' }, 1))
      .toEqual({ ok: false, error: 'session-not-loaded' });
  });

  test('closes newly captured tabs and opens a blank tab when closing every tab in the window', async () => {
    const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
    const { chromeAdapter } = jest.requireMock('../shared/chromeAdapter');
    // Pre-sync session is empty; the open tab was captured for the first time during CLOSE_TO_SAVE.
    (client.getSession as jest.Mock).mockResolvedValue({
      id: 's1', name: 'S', updatedAt: 0, groups: [],
    });
    (chromeAdapter.queryWindowTabs as jest.Mock).mockResolvedValueOnce([
      { title: 'Brand new', url: 'https://brand-new.com' },
    ]);
    const { getBindings } = jest.requireMock('../shared/storage');
    getBindings.mockResolvedValue([
      { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
    ]);
    (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 42, url: 'https://brand-new.com' }]);
    (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValueOnce({ id: 900 });
    (chrome.tabs.remove as jest.Mock).mockClear();

    const res = await handleMessage({ type: 'CLOSE_TO_SAVE' }, 1);
    expect(res).toMatchObject({ ok: true, data: { closed: 1 } });
    const createOrder = (chrome.tabs.create as jest.Mock).mock.invocationCallOrder[0];
    const removeOrder = (chrome.tabs.remove as jest.Mock).mock.invocationCallOrder[0];
    expect(createOrder).toBeLessThan(removeOrder);
    expect(chrome.tabs.remove).toHaveBeenCalledWith([42]);
  });

  test('does not push an empty clientHistory entry when no tabs close', async () => {
    const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
    (client.getSession as jest.Mock).mockResolvedValue({
      id: 's1', name: 'S', updatedAt: 0,
      groups: [{ id: 'g1', name: 'G', tabs: [{ id: 'a', title: 'A', url: 'https://a.com' }] }],
    });
    const { getBindings } = jest.requireMock('../shared/storage');
    getBindings.mockResolvedValue([
      { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
    ]);
    await chrome.storage.local.remove('clientHistory');
    (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
    (chrome.tabs.remove as jest.Mock).mockClear();

    const res = await handleMessage({ type: 'CLOSE_TO_SAVE' }, 1);
    expect(res).toMatchObject({ ok: true, data: { closed: 0 } });
    expect((await chrome.storage.local.get('clientHistory')).clientHistory).toBeUndefined();
  });
});

test('EXPORT_SESSION merges this browser keep/closedSince into the document', async () => {
  const { setSessionKeep, setSessionClosedSince } = jest.requireMock('../shared/storage');
  await setSessionKeep('s1', ['https://a.com/kept']);
  await setSessionClosedSince('s1', { 'https://a.com/kept': 1761000000000 });

  const res = await handleMessage({ type: 'EXPORT_SESSION', id: 's1' });

  expect(res.ok).toBe(true);
  const data = (res as any).data;
  expect(data.filename).toMatch(/^work-\d{4}-\d{2}-\d{2}\.json$/);
  const doc = JSON.parse(data.text);
  expect(doc.session).toEqual({ name: 'Work' });
  expect(doc.keep).toEqual(['https://a.com/kept']);
  expect(doc.closedSince).toEqual({ 'https://a.com/kept': 1761000000000 });
});

test('EXPORT_SESSION without a token refuses before calling the API', async () => {
  const { getToken } = jest.requireMock('../shared/storage');
  getToken.mockResolvedValueOnce(null);
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  const res = await handleMessage({ type: 'EXPORT_SESSION', id: 's1' });
  expect(res).toEqual({ ok: false, error: 'not-authenticated' });
  expect(client.exportSession).not.toHaveBeenCalled();
});
test('IMPORT_SESSION posts the text unchanged and stores keep/closedSince for the new id', async () => {
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.importSession as jest.Mock).mockResolvedValueOnce({
    id: 'new1', name: 'Work', groupCount: 2, tabCount: 4,
  });
  const text = JSON.stringify({
    format: 'tabulk-session', version: 1, session: { name: 'Work' },
    groups: [], keep: ['https://a.com'], closedSince: { 'https://a.com': 5 },
  });

  const res = await handleMessage({ type: 'IMPORT_SESSION', text });

  expect(client.importSession).toHaveBeenCalledWith('tok', text);
  expect(res).toEqual({ ok: true, data: { id: 'new1', name: 'Work', groupCount: 2, tabCount: 4 } });
  const { getSessionKeep, getSessionClosedSince } = jest.requireMock('../shared/storage');
  expect(await getSessionKeep('new1')).toEqual(['https://a.com']);
  expect(await getSessionClosedSince('new1')).toEqual({ 'https://a.com': 5 });
  expect((await chrome.storage.local.get('sessionTouchedAt')).sessionTouchedAt).toBeTruthy();
});

test('IMPORT_SESSION maps the backend failures to stable codes', async () => {
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.importSession as jest.Mock).mockRejectedValueOnce({ message: 'invalid-export: groups[0].url' });
  expect(await handleMessage({ type: 'IMPORT_SESSION', text: '{}' }))
    .toEqual({ ok: false, error: 'invalid-export' });

  (client.importSession as jest.Mock).mockRejectedValueOnce({ status: 413, message: 'payload too large' });
  expect(await handleMessage({ type: 'IMPORT_SESSION', text: '{}' }))
    .toEqual({ ok: false, error: 'export-too-large' });
});

test('IMPORT_SESSION refuses an oversized text before sending it', async () => {
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  const res = await handleMessage({
    type: 'IMPORT_SESSION',
    text: 'x'.repeat(10 * 1024 * 1024 + 1),
  });
  expect(res).toEqual({ ok: false, error: 'export-too-large' });
  expect(client.importSession).not.toHaveBeenCalled();
});

test('IMPORT_SESSION filters invalid closedSince entries and non-http keep URLs', async () => {
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.importSession as jest.Mock).mockResolvedValueOnce({
    id: 'clean1', name: 'Clean', groupCount: 0, tabCount: 0,
  });
  const text = JSON.stringify({
    format: 'tabulk-session',
    version: 1,
    session: { name: 'Clean' },
    groups: [],
    keep: ['https://valid.com', 'javascript:alert(1)', 42],
    closedSince: {
      'https://valid.com': 1000,
      'javascript:alert(1)': 1000,
      'https://neg.com': -5,
      'https://str.com': 'bad',
    },
  });

  const res = await handleMessage({ type: 'IMPORT_SESSION', text });
  expect(res.ok).toBe(true);
  const { getSessionKeep, getSessionClosedSince } = jest.requireMock('../shared/storage');
  expect(await getSessionKeep('clean1')).toEqual(['https://valid.com']);
  expect(await getSessionClosedSince('clean1')).toEqual({ 'https://valid.com': 1000 });
});

test('IMPORT_SESSION ignores array closedSince values', async () => {
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.importSession as jest.Mock).mockResolvedValueOnce({
    id: 'arr1', name: 'Arr', groupCount: 0, tabCount: 0,
  });
  const text = JSON.stringify({
    format: 'tabulk-session',
    version: 1,
    session: { name: 'Arr' },
    groups: [],
    closedSince: [1, 2, 3],
  });

  const res = await handleMessage({ type: 'IMPORT_SESSION', text });
  expect(res.ok).toBe(true);
  const { getSessionClosedSince } = jest.requireMock('../shared/storage');
  expect(await getSessionClosedSince('arr1')).toEqual({});
});

test('RESTORE with groupId restores only the matching group and rejects missing groupId', async () => {
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue({
    id: 's1',
    name: 'S1',
    updatedAt: 0,
    groups: [
      { id: 'g1', name: 'G1', tabs: [{ id: 't1', title: 'A', url: 'https://only-g1.com', groupId: 'g1' }] },
      { id: 'g2', name: 'G2', tabs: [{ id: 't2', title: 'B', url: 'https://other-g2.com', groupId: 'g2' }] },
    ],
  });
  (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 1 });
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 101 });

  const missing = await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'missing', groupId: 'nope' });
  expect(missing).toEqual({ ok: false, error: 'group-not-found' });
  expect(chrome.tabs.create).not.toHaveBeenCalled();

  const res = await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'missing', groupId: 'g1' });
  expect(res.ok).toBe(true);
  expect(chrome.tabs.create).toHaveBeenCalledTimes(1);
  expect(chrome.tabs.create).toHaveBeenCalledWith({
    windowId: 1,
    url: 'https://only-g1.com',
    active: false,
  });
});

test('RESTORE_TABS skips non-http(s) URLs and deduplicates valid ones', async () => {
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 202 });
  const res = await handleMessage({
    type: 'RESTORE_TABS',
    sessionId: 's1',
    urls: [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'chrome://extensions',
      'https://safe.example.com',
      'https://safe.example.com',
    ],
  });
  expect(res).toEqual({ ok: true, data: { opened: 1 } });
  expect(chrome.tabs.create).toHaveBeenCalledTimes(1);
  expect(chrome.tabs.create).toHaveBeenCalledWith({
    windowId: 1,
    url: 'https://safe.example.com',
  });
});

test('ARCHIVE_STALE reuses an existing Archived tab group in the same window', async () => {
  const { getBindingForSession } = jest.requireMock('../shared/storage');
  (getBindingForSession as jest.Mock).mockResolvedValueOnce({
    windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null, observedUrls: [],
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 10, url: 'https://already-archived.com', windowId: 1, groupId: 99 },
    { id: 11, url: 'https://newly-stale.com', windowId: 1, groupId: -1 },
  ]);
  (chrome as any).tabGroups = {
    get: jest.fn(async (id: number) => ({ id, title: id === 99 ? 'Archived' : 'Other' })),
    update: jest.fn().mockResolvedValue({}),
  };
  (chrome.tabs.group as jest.Mock).mockClear().mockResolvedValue(99);

  const res = await handleMessage({
    type: 'ARCHIVE_STALE',
    sessionId: 's1',
    urls: ['https://newly-stale.com'],
  });

  expect(res).toEqual({ ok: true, data: { archived: 1 } });
  expect(chrome.tabs.group).toHaveBeenCalledWith({ tabIds: [11], groupId: 99 });
  expect(chrome.tabGroups.update).not.toHaveBeenCalled();
});

test('TAB_CLOSE_KEEP records close savings for removed tabs', async () => {
  await chrome.storage.local.remove('savingsQueue');
  const { getBindingForSession } = jest.requireMock('../shared/storage');
  (getBindingForSession as jest.Mock).mockResolvedValueOnce({
    windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null, observedUrls: [],
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 42, url: 'https://keep-me.com', discarded: false },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear().mockResolvedValueOnce(undefined);

  const res = await handleMessage({
    type: 'TAB_CLOSE_KEEP',
    sessionId: 's1',
    url: 'https://keep-me.com',
  });

  expect(res).toEqual({ ok: true, data: { closed: 1 } });
  const queue = await getSavingsQueue();
  expect(queue).toHaveLength(1);
  expect(queue[0]).toMatchObject({ kind: 'close', url: 'https://keep-me.com' });
});

test('RESTORE creates tabs in the background', async () => {
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['a']));
  (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 1 });
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 100 });
  await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'all' });
  expect(chrome.tabs.create).toHaveBeenCalledWith({
    windowId: 1,
    url: 'https://a.com',
    active: false,
  });
});

test('RESTORE discards past the warm set when the setting is on', async () => {
  const urls = Array.from({ length: 12 }, (_, i) => `s${i}`);
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(urls));
  (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 1 });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  let id = 100;
  (chrome.tabs.create as jest.Mock).mockClear().mockImplementation(async () => ({ id: id++ }));
  (chrome.tabs as any).get = jest.fn(async (tabId: number) => ({ id: tabId, url: 'https://x' }));
  (chrome.tabs as any).discard = jest.fn().mockResolvedValue(undefined);
  try {
    await chrome.storage.sync.set({ settings: { suspendBackgroundTabs: true } });
    await chrome.storage.local.remove('savingsQueue');
    await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'all' });
    expect((chrome.tabs as any).discard).toHaveBeenCalledTimes(2);
    expect((chrome.tabs as any).discard).toHaveBeenNthCalledWith(1, 110);
    expect((chrome.tabs as any).discard).toHaveBeenNthCalledWith(2, 111);
    const slept = (await getSavingsQueue()).filter((e) => e.kind === 'suspend');
    expect(slept.map((e) => [e.url, e.mb])).toEqual([
      ['https://s10.com', 20],
      ['https://s11.com', 20],
    ]);
  } finally {
    await chrome.storage.sync.remove('settings');
    (chrome.tabs as any).get = jest.fn();
    (chrome.tabs as any).discard = jest.fn();
  }
});

test('RESTORE discards nothing when the setting is off', async () => {
  const urls = Array.from({ length: 12 }, (_, i) => `s${i}`);
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(urls));
  (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 1 });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 100 });
  (chrome.tabs as any).get = jest.fn(async (tabId: number) => ({ id: tabId, url: 'https://x' }));
  (chrome.tabs as any).discard = jest.fn().mockResolvedValue(undefined);
  try {
    await chrome.storage.sync.set({ settings: { suspendBackgroundTabs: false } });
    await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'all' });
    expect((chrome.tabs as any).discard).not.toHaveBeenCalled();
  } finally {
    await chrome.storage.sync.remove('settings');
    (chrome.tabs as any).get = jest.fn();
    (chrome.tabs as any).discard = jest.fn();
  }
});

test('a tab that has not committed is never discarded (waitForCommit really checks the url)', async () => {
  const urls = Array.from({ length: 12 }, (_, i) => `s${i}`);
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(urls));
  (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 1 });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  let id = 100;
  (chrome.tabs.create as jest.Mock).mockClear().mockImplementation(async () => ({ id: id++ }));
  (chrome.tabs as any).get = jest.fn(async (tabId: number) => ({ id: tabId, url: tabId >= 110 ? '' : 'https://x' }));
  (chrome.tabs as any).discard = jest.fn().mockResolvedValue(undefined);
  try {
    await chrome.storage.sync.set({ settings: { suspendBackgroundTabs: true } });
    await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'all' });
    expect((chrome.tabs as any).discard).not.toHaveBeenCalled();
  } finally {
    await chrome.storage.sync.remove('settings');
    (chrome.tabs as any).get = jest.fn();
    (chrome.tabs as any).discard = jest.fn();
  }
}, 15000);

test('LOAD_SESSION passes the setting too, so the main path discards as well', async () => {
  const urls = Array.from({ length: 12 }, (_, i) => `s${i}`);
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(urls));
  const { getBindings } = jest.requireMock('../shared/storage');
  getBindings.mockResolvedValue([]);
  (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 1 });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  let id = 100;
  (chrome.tabs.create as jest.Mock).mockClear().mockImplementation(async () => ({ id: id++ }));
  (chrome.tabs as any).get = jest.fn(async (tabId: number) => ({ id: tabId, url: 'https://x' }));
  (chrome.tabs as any).discard = jest.fn().mockResolvedValue(undefined);
  try {
    await chrome.storage.sync.set({ settings: { suspendBackgroundTabs: true } });
    const res = await handleMessage({ type: 'LOAD_SESSION', sessionId: 's1', strays: 'discard' }, 1);
    expect(res).toMatchObject({ ok: true });
    expect((chrome.tabs as any).discard).toHaveBeenCalledTimes(2);
    expect((chrome.tabs as any).discard).toHaveBeenNthCalledWith(1, 110);
  } finally {
    await chrome.storage.sync.remove('settings');
    (chrome.tabs as any).get = jest.fn();
    (chrome.tabs as any).discard = jest.fn();
  }
});
describe('SORT_SESSION', () => {
  const client = () =>
    (jest.requireMock('../shared/apiClient') as any).apiClientFor('http://localhost:3000');

  const setWindow = (
    tabs: Array<{ id: number; url: string; index: number; pinned?: boolean; groupId?: number }>,
    groups: Array<{ id: number; title: string; color: string }> = [],
  ) => {
    (chrome.tabs.query as jest.Mock).mockResolvedValue(
      tabs.map((t) => ({ pinned: false, groupId: -1, ...t })),
    );
    (chrome as any).tabGroups = {
      query: jest.fn().mockResolvedValue(groups),
      update: jest.fn().mockResolvedValue({}),
    };
    (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 1, type: 'normal' });
    (chrome.tabs as any).move = jest.fn().mockResolvedValue(tabs);
    (chrome.tabs as any).group = jest.fn().mockResolvedValue(7);
  };

  const oneGroupSession = () => ({
    id: 's1',
    name: 'S1',
    updatedAt: 0,
    groups: [
      {
        id: 'g1',
        name: 'Work',
        tabs: [{ id: 't1', title: 'A', url: 'https://a.com', groupId: 'g1' }],
      },
    ],
  });

  test('refuses a session with no bound window', async () => {
    const { getBindingForSession } = jest.requireMock('../shared/storage');
    (getBindingForSession as jest.Mock).mockResolvedValueOnce(undefined);
    const res = await handleMessage({ type: 'SORT_SESSION', sessionId: 's1' });
    expect(res).toEqual({ ok: false, error: 'session-not-loaded' });
    expect(chrome.tabs.move).not.toHaveBeenCalled();
  });

  test('refuses when the bound window is gone or not a normal window', async () => {
    (chrome.windows as any).get = jest.fn().mockResolvedValueOnce(null);
    expect(await handleMessage({ type: 'SORT_SESSION', sessionId: 's1' })).toEqual({
      ok: false,
      error: 'window-gone',
    });
    (chrome.windows as any).get = jest.fn().mockResolvedValueOnce({ id: 1, type: 'popup' });
    expect(await handleMessage({ type: 'SORT_SESSION', sessionId: 's1' })).toEqual({
      ok: false,
      error: 'window-gone',
    });
  });

  test('moves, groups the session block and leaves the stray loose', async () => {
    client().getSession.mockResolvedValueOnce(oneGroupSession());
    setWindow([
      { id: 11, url: 'https://x.com', index: 0 },
      { id: 10, url: 'https://a.com', index: 1 },
    ]);
    const res = await handleMessage({ type: 'SORT_SESSION', sessionId: 's1' });
    expect(res).toEqual({ ok: true, data: { moved: 2, grouped: 1, strays: 1, style: 'native' } });
    expect(chrome.tabs.move).toHaveBeenCalledWith([10, 11], { windowId: 1, index: 0 });
    expect((chrome.tabs as any).group).toHaveBeenCalledWith({
      tabIds: [10],
      createProperties: { windowId: 1 },
    });
    expect((chrome as any).tabGroups.update).toHaveBeenCalledWith(7, {
      title: 'Work',
      color: expect.any(String),
    });
  });

  test('reuses an intact group instead of recreating it', async () => {
    client().getSession.mockResolvedValueOnce(oneGroupSession());
    setWindow([{ id: 10, url: 'https://a.com', index: 0, groupId: 7 }], [
      { id: 7, title: 'Work', color: 'blue' },
    ]);
    const res = await handleMessage({ type: 'SORT_SESSION', sessionId: 's1' });
    expect(res).toEqual({ ok: true, data: { moved: 1, grouped: 1, strays: 0, style: 'native' } });
    expect(chrome.tabs.move).not.toHaveBeenCalled();
    expect((chrome.tabs as any).group).not.toHaveBeenCalled();
    expect((chrome as any).tabGroups.update).toHaveBeenCalledWith(7, {
      title: 'Work',
      color: expect.any(String),
    });
  });

  test('maps a silent no-op move to sort-failed', async () => {
    client().getSession.mockResolvedValueOnce(oneGroupSession());
    setWindow([
      { id: 11, url: 'https://x.com', index: 0 },
      { id: 10, url: 'https://a.com', index: 1 },
    ]);
    (chrome.tabs as any).move = jest.fn().mockResolvedValue([]);
    expect(await handleMessage({ type: 'SORT_SESSION', sessionId: 's1' })).toEqual({
      ok: false,
      error: 'sort-failed',
    });
  });

  test('flat restore style orders the window without grouping and reports the style', async () => {
    client().getSession.mockResolvedValueOnce({
      id: 's1',
      name: 'S',
      updatedAt: 0,
      groups: [
        {
          id: 'g1',
          name: 'Synced',
          tabs: [{ id: 't1', title: 'A', url: 'https://a.com', groupId: 'g1' }],
        },
      ],
    });
    setWindow([{ id: 10, url: 'https://a.com', index: 0, groupId: 7 }], [
      { id: 7, title: 'Synced', color: 'grey' },
    ]);
    (chrome.tabs as any).ungroup = jest.fn().mockResolvedValue(undefined);
    (chrome.storage.sync.get as jest.Mock).mockResolvedValueOnce({
      settings: { restoreStyle: 'flat' },
    });
    const res = await handleMessage({ type: 'SORT_SESSION', sessionId: 's1' });
    expect(res).toEqual({ ok: true, data: { moved: 1, grouped: 0, strays: 0, style: 'flat' } });
    expect((chrome.tabs as any).group).not.toHaveBeenCalled();
    expect((chrome as any).tabGroups.update).not.toHaveBeenCalled();
    expect((chrome.tabs as any).ungroup).toHaveBeenCalledWith([10]);
  });

  test('ungroups every grouped tab of the loaded window', async () => {
    setWindow(
      [
        { id: 10, url: 'https://a.com', index: 0, groupId: 3, pinned: true },
        { id: 11, url: 'https://b.com', index: 1 },
        { id: 12, url: 'https://c.com', index: 2, groupId: 3 },
      ],
      [{ id: 3, title: 'Work', color: 'blue' }],
    );
    (chrome.tabs as any).ungroup = jest.fn().mockResolvedValue(undefined);
    const res = await handleMessage({ type: 'SET_WINDOW_GROUPING', sessionId: 's1', mode: 'ungroup' });
    expect(res).toEqual({ ok: true, data: { mode: 'ungroup', ungrouped: 2 } });
    expect((chrome.tabs as any).ungroup).toHaveBeenCalledWith([10, 12]);
  });

  test('a dormant session refuses to change the window grouping', async () => {
    const { getBindingForSession } = jest.requireMock('../shared/storage');
    (getBindingForSession as jest.Mock).mockResolvedValueOnce(undefined);
    (chrome.tabs as any).ungroup = jest.fn().mockResolvedValue(undefined);
    const res = await handleMessage({ type: 'SET_WINDOW_GROUPING', sessionId: 's1', mode: 'ungroup' });
    expect(res).toEqual({ ok: false, error: 'session-not-loaded' });
    expect((chrome.tabs as any).ungroup).not.toHaveBeenCalled();
  });

  test('rebuilds the session groups and leaves a stray tab flat', async () => {
    client().getSession.mockResolvedValueOnce({
      id: 's1',
      name: 'S',
      updatedAt: 0,
      groups: [
        {
          id: 'g1',
          name: 'Work',
          tabs: [
            { id: 't1', title: 'A', url: 'https://a.com', groupId: 'g1' },
            { id: 't2', title: 'B', url: 'https://b.com', groupId: 'g1' },
          ],
        },
      ],
    });
    setWindow(
      [
        { id: 10, url: 'https://a.com', index: 0 },
        { id: 11, url: 'https://stray.com', index: 1 },
        { id: 12, url: 'https://b.com', index: 2 },
      ],
      [],
    );
    const res = await handleMessage({ type: 'SET_WINDOW_GROUPING', sessionId: 's1', mode: 'group' });
    expect(res).toEqual({ ok: true, data: { mode: 'group', moved: 3, grouped: 1, strays: 1 } });
    expect((chrome.tabs as any).group).toHaveBeenCalledWith({
      tabIds: [10, 12],
      createProperties: { windowId: 1 },
    });
    expect((chrome as any).tabGroups.update).toHaveBeenCalledWith(7, {
      title: 'Work',
      color: expect.any(String),
    });
  });

  test('a closed window refuses the grouping', async () => {
    (chrome.windows as any).get = jest.fn().mockRejectedValue(new Error("no window"));
    const res = await handleMessage({ type: 'SET_WINDOW_GROUPING', sessionId: 's1', mode: 'group' });
    expect(res).toEqual({ ok: false, error: 'window-gone' });
  });
});
describe('savings', () => {
  const storage = jest.requireMock('../shared/storage');
  const savingsEvent = {
    id: 'e1',
    kind: 'close' as const,
    url: 'https://example.com/',
    domain: 'example.com',
    mb: 90,
    occurredAt: 1000,
  };

  beforeEach(async () => {
    // `clearAllMocks` leaves a queued mockResolvedValueOnce in place, so a "no token"
    // test elsewhere in this file can leak a null token or a stale binding into the
    // flush below. Reset the mocks this describe depends on, once queue included.
    const { apiClientFor } = jest.requireMock('../shared/apiClient');
    const client = apiClientFor('http://localhost:3000');
    Object.values(client).forEach((fn: any) => fn.mockReset?.());
    client.syncMerge.mockResolvedValue({ added: 3, duplicates: 0, total: 3 });
    client.getSession.mockResolvedValue({
      id: 's1', name: 'S1', updatedAt: 0, groups: [{ id: 'g', name: 'G', tabs: [] }],
    });
    client.postSavings.mockResolvedValue({ accepted: 1, duplicates: 0, reversed: 0 });
    client.getSavingsSummary.mockResolvedValue({
      totalMb: 0, todayMb: 0, last7Mb: 0, firstEventAt: null, daily: [], topDomains: [],
    });
    await chrome.storage.local.remove('savingsQueue');
    storage.getToken.mockReset().mockResolvedValue('tok');
    storage.getBindings.mockReset().mockResolvedValue([
      { windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: null },
    ]);
    storage.getBindingForSession.mockReset().mockResolvedValue({
      windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null, observedUrls: [],
    });
  });

  test('FLUSH_SAVINGS posts the queue and clears it', async () => {
    await appendSavings([savingsEvent]);
    const res = await handleMessage({ type: 'FLUSH_SAVINGS' });
    expect(res).toEqual({ ok: true, data: { sent: 1 } });
    expect(await getSavingsQueue()).toEqual([]);
  });

  test('a successful CAPTURE_NOW flushes the queue', async () => {
    storage.getBindings.mockResolvedValueOnce([
      { windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: null },
    ]);
    await appendSavings([savingsEvent]);
    const res = await handleMessage({ type: 'CAPTURE_NOW', windowId: 1 });
    expect(res).toEqual({ ok: true, data: { added: 3, duplicates: 0, total: 3 } });
    expect(await getSavingsQueue()).toEqual([]);
  });

  test('GET_SAVINGS forwards the range and the timezone offset', async () => {
    const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
    const res = await handleMessage({ type: 'GET_SAVINGS', days: 7, tzOffsetMinutes: -420 });
    expect(client.getSavingsSummary).toHaveBeenCalledWith('tok', 7, -420);
    expect(res).toEqual({
      ok: true,
      data: {
        totalMb: 0, todayMb: 0, last7Mb: 0, firstEventAt: null, daily: [], topDomains: [],
      },
    });
  });

  test('GET_SAVINGS reports a server failure with the dashboard code', async () => {
    const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
    (client.getSavingsSummary as jest.Mock).mockRejectedValueOnce(
      Object.assign(new Error('500'), { kind: 'server' }),
    );
    expect(await handleMessage({ type: 'GET_SAVINGS', days: 30, tzOffsetMinutes: 0 })).toEqual({
      ok: false,
      error: 'savings-load-failed',
    });
  });

  test('GET_SAVINGS without a token asks for a login', async () => {
    const storage = jest.requireMock('../shared/storage');
    storage.getToken.mockResolvedValueOnce(null);
    expect(await handleMessage({ type: 'GET_SAVINGS', days: 30, tzOffsetMinutes: 0 })).toEqual({
      ok: false,
      error: 'not-authenticated',
    });
  });
});

describe('savings capture points', () => {
  const storage = jest.requireMock('../shared/storage');
  const client = () =>
    jest.requireMock('../shared/apiClient').apiClientFor('http://localhost:3000') as any;

  beforeEach(async () => {
    await chrome.storage.local.remove('savingsQueue');
    client().syncMerge.mockResolvedValue({ added: 1, duplicates: 0, total: 1 });
    client().getSession.mockResolvedValue({
      id: 's1', name: 'S1', updatedAt: 0,
      groups: [{ id: 'g', name: 'G', tabs: [{ id: 't1', url: 'https://a.com', title: 'a' }] }],
    });
    storage.getToken.mockReset().mockResolvedValue('tok');
    storage.getBindings.mockReset().mockResolvedValue([
      { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
    ]);
    storage.getBindingForSession.mockReset().mockResolvedValue({
      windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null, observedUrls: [],
    });
    (chrome.tabs.remove as jest.Mock).mockReset().mockResolvedValue(undefined);
    (chrome.tabs.create as jest.Mock).mockReset().mockResolvedValue({ id: 9 });
  });

  test('CLOSE_TO_SAVE records one close event per closed tab', async () => {
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      { id: 10, url: 'https://a.com', discarded: false },
    ]);
    const res = await handleMessage({ type: 'CLOSE_TO_SAVE' });
    expect(res).toEqual({ ok: true, data: { closed: 1 } });
    expect((await getSavingsQueue()).map((e) => [e.kind, e.url])).toEqual([
      ['close', 'https://a.com'],
    ]);
  });

  test('TAB_CLOSE_DUPES records only the copies it closed, not the keeper', async () => {
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      { id: 1, url: 'https://a.com', windowId: 1, active: true, lastAccessed: 20 },
      { id: 2, url: 'https://a.com', windowId: 1, active: false, lastAccessed: 10 },
    ]);
    const res = await handleMessage({ type: 'TAB_CLOSE_DUPES', sessionId: 's1', url: 'https://a.com' });
    expect(res).toEqual({ ok: true, data: { closed: 1 } });
    expect((await getSavingsQueue()).map((e) => [e.kind, e.url, e.mb])).toEqual([
      ['close', 'https://a.com', 90],
    ]);
  });

  test('TAB_DELETE records a close for the open copy it closed', async () => {
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      { id: 10, url: 'https://a.com' },
    ]);
    await handleMessage({ type: 'TAB_DELETE', id: 't1', sessionId: 's1', url: 'https://a.com' });
    expect((await getSavingsQueue()).map((e) => e.kind)).toEqual(['close']);
  });

  test('RESTORE_TABS records the reopened urls', async () => {
    (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
    const res = await handleMessage({
      type: 'RESTORE_TABS',
      sessionId: 's1',
      urls: ['https://a.com'],
    });
    expect(res.ok).toBe(true);
    expect((await getSavingsQueue()).map((e) => [e.kind, e.mb])).toEqual([['reopen', 0]]);
  });

  test('ACTIVATE_TAB records a reopen only for a discarded tab', async () => {
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      { id: 5, url: 'https://a.com', windowId: 1, active: false, discarded: true },
    ]);
    await handleMessage({ type: 'ACTIVATE_TAB', sessionId: 's1', url: 'https://a.com' });
    expect((await getSavingsQueue()).map((e) => e.kind)).toEqual(['reopen']);

    await chrome.storage.local.remove('savingsQueue');
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      { id: 5, url: 'https://a.com', windowId: 1, active: false, discarded: false },
    ]);
    await handleMessage({ type: 'ACTIVATE_TAB', sessionId: 's1', url: 'https://a.com' });
    expect(await getSavingsQueue()).toEqual([]);
  });
});

describe('savings on undo and redo', () => {
  const storage = jest.requireMock('../shared/storage');

  beforeEach(async () => {
    await chrome.storage.local.remove('savingsQueue');
    storage.getBindingForSession.mockReset().mockResolvedValue({
      windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null, observedUrls: [],
    });
    (chrome.tabs.remove as jest.Mock).mockReset().mockResolvedValue(undefined);
  });

  test('undoing a restore records the tabs it closed', async () => {
    await setClientHistory({
      entries: [{
        id: 'e1', kind: 'restore', tabIds: [7],
        tabs: [{ url: 'https://a.com', windowId: 1 }], sessionId: 's1', createdAt: 1,
      }],
      cursor: 1,
    });
    (chrome.tabs.query as jest.Mock)
      .mockResolvedValueOnce([{ id: 7, url: 'https://a.com', windowId: 1 }])
      .mockResolvedValueOnce([]);
    const res = await handleMessage({ type: 'CLIENT_UNDO' });
    expect(res).toEqual({ ok: true, data: { kind: 'restore' } });
    expect((await getSavingsQueue()).map((e) => [e.kind, e.url])).toEqual([
      ['close', 'https://a.com'],
    ]);
  });

  test('undoing a close-to-save records the tabs it reopened', async () => {
    await setClientHistory({
      entries: [{
        id: 'e1', kind: 'close-to-save', tabIds: [7],
        tabs: [{ url: 'https://a.com', windowId: 1 }], sessionId: 's1', createdAt: 1,
      }],
      cursor: 1,
    });
    (chrome.tabs.query as jest.Mock)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 50, url: 'https://a.com', windowId: 1 }]);
    (chrome.tabs.create as jest.Mock).mockResolvedValue({ id: 50 });
    const res = await handleMessage({ type: 'CLIENT_UNDO' });
    expect(res).toEqual({ ok: true, data: { kind: 'close-to-save' } });
    expect((await getSavingsQueue()).map((e) => [e.kind, e.mb])).toEqual([['reopen', 0]]);
  });

  test('a stale-archive step records nothing', async () => {
    await setClientHistory({
      entries: [{
        id: 'e1', kind: 'stale-archive', tabIds: [7],
        tabs: [{ url: 'https://a.com', windowId: 1 }], sessionId: 's1', createdAt: 1,
      }],
      cursor: 1,
    });
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      { id: 7, url: 'https://a.com', windowId: 1 },
    ]);
    await handleMessage({ type: 'CLIENT_UNDO' });
    expect(await getSavingsQueue()).toEqual([]);
  });
});



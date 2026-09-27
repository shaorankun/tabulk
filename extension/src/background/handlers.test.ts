import { handleMessage } from './handlers';
import type { SplitResult } from '../shared/apiClient';

jest.mock('../shared/chromeAdapter', () => ({
  chromeAdapter: {
    queryWindowTabs: jest.fn().mockResolvedValue([
      { title: 'a', url: 'https://a.com' },
      { title: 'b', url: 'https://b.com' },
      { title: 'c', url: 'https://c.com' },
    ]),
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
    deleteTab: jest.fn().mockResolvedValue(undefined),
    splitGroup: jest.fn().mockResolvedValue({
      session: {
        id: 's1', name: 'S1', updatedAt: 0,
        groups: [{ id: 'g1', name: 'G1', tabs: [] }, { id: 'g2', name: 'schema', tabs: [] }],
      },
      mode: 'ai',
    }),
    renameSession: jest.fn().mockResolvedValue({ id: 's1', name: 'S1 rename', updatedAt: 0 }),
    createGroup: jest.fn().mockResolvedValue({ id: 'gx' }),
    renameGroup: jest.fn().mockResolvedValue(undefined),
    deleteGroup: jest.fn().mockResolvedValue(undefined),
  }),
}));
jest.mock('../shared/storage', () => ({
  ...jest.requireActual('../shared/storage'),
  getToken: jest.fn().mockResolvedValue('tok'),
  getBindings: jest.fn().mockResolvedValue([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
  ]),
  clearToken: jest.fn(),
}));

beforeEach(() => {
  jest.clearAllMocks();
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    { id: 10, url: 'https://a.com' },
    { id: 11, url: 'https://x.com' },
  ]);
  (chrome.windows.getCurrent as jest.Mock).mockResolvedValue({ id: 1 });
  (chrome.action as any) = { setBadgeText: jest.fn(), setBadgeBackgroundColor: jest.fn() };
  if (!(chrome.tabs as any).group) (chrome.tabs as any).group = jest.fn().mockResolvedValue(7);
  if (!(chrome as any).tabGroups) (chrome as any).tabGroups = { update: jest.fn().mockResolvedValue({}) };
});

test('CAPTURE_NOW: capture → mergeTabs → apiClient.syncMerge (không xóa gì cả)', async () => {
  const res = await handleMessage({ type: 'CAPTURE_NOW', sessionId: 's1' });
  expect(res).toEqual({ ok: true, data: { added: 3, duplicates: 0, total: 3 } });
});

test('GET_STATE nạp sessions thật từ apiClient.getSessions khi có token', async () => {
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

test('GET_STATE groupCount = groupCount của session đang bind vào window hiện tại', async () => {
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

test('BIND_SESSION tạo binding cho window hiện tại khi chưa có', async () => {
  const { getBindings } = jest.requireMock('../shared/storage');
  (getBindings as jest.Mock).mockResolvedValueOnce([]);
  const res = await handleMessage({ type: 'BIND_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(getBindings).toHaveBeenCalled();
  const stored = (await chrome.storage.local.get('windowBindings')).windowBindings;
  expect(stored).toEqual([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
  ]);
});

test('BIND_SESSION re-bind cùng session → giữ nguyên dirty/lastSyncAt', async () => {
  const { getBindings } = jest.requireMock('../shared/storage');
  (getBindings as jest.Mock).mockResolvedValueOnce([
    { windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: 42 },
  ]);
  const res = await handleMessage({ type: 'BIND_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  const stored = (await chrome.storage.local.get('windowBindings')).windowBindings;
  expect(stored).toEqual([
    { windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: 42 },
  ]);
});

test('BIND_SESSION cập nhật sessionId khi window đã có binding', async () => {
  const { getBindings } = jest.requireMock('../shared/storage');
  (getBindings as jest.Mock).mockResolvedValueOnce([
    { windowId: 1, sessionId: 'old', dirty: true, lastSyncAt: null },
  ]);
  const res = await handleMessage({ type: 'BIND_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  const stored = (await chrome.storage.local.get('windowBindings')).windowBindings;
  expect(stored).toEqual([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
  ]);
});

test('GET_STATE không fail khi getSessions lỗi mạng → sessions: []', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSessions as jest.Mock).mockRejectedValueOnce({ kind: 'network' });
  const res = await handleMessage({ type: 'GET_STATE' });
  expect(res.ok).toBe(true);
  expect((res as any).data.sessions).toEqual([]);
});

test('GET_STATE khi getSessions trả lỗi auth → clear token, coi như logged-out', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSessions as jest.Mock).mockRejectedValueOnce({ kind: 'auth' });
  const { clearToken } = jest.requireMock('../shared/storage');
  const res = await handleMessage({ type: 'GET_STATE' });
  expect(res.ok).toBe(true);
  expect((res as any).data.tokenPresent).toBe(false);
  expect(clearToken).toHaveBeenCalled();
});

test('GET_STATE trả openUrls (dùng cho restore missing + TabRow status)', async () => {
  const res = await handleMessage({ type: 'GET_STATE' });
  expect(res.ok).toBe(true);
  expect((res as any).data.openUrls).toContain('https://a.com');
});

test('unknown type → {ok:false,error}', async () => {
  const res = await handleMessage({ type: 'NOPE' } as any);
  expect(res).toEqual({ ok: false, error: 'unknown message' });
});

test('AUTH_LOGOUT xoá token + buffer giữ nguyên', async () => {
  const { pushBuffer, getBuffer, clearToken } = jest.requireMock('../shared/storage');
  await pushBuffer({ sessionId: 's1', tabs: [{ title: 'queued', url: 'https://q.com' }], queuedAt: 1 });
  const res = await handleMessage({ type: 'AUTH_LOGOUT' });
  expect(res.ok).toBe(true);
  expect(clearToken).toHaveBeenCalled();
  const buf = await getBuffer();
  expect(buf).toHaveLength(1);
  expect(buf[0].sessionId).toBe('s1');
});

test('SET_SETTING snapshotIntervalSec → scheduleFlush tạo alarm mới', async () => {
  (chrome.alarms.create as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'SET_SETTING', key: 'snapshotIntervalSec', value: 120 });
  expect(res.ok).toBe(true);
  expect(chrome.alarms.create).toHaveBeenCalledWith(
    'capture-flush',
    expect.objectContaining({ periodInMinutes: 2 }),
  );
});

test('RESTORE restore vào cửa sổ hiện tại, không tạo window mới', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue({
    id: 's1',
    name: 'S1',
    updatedAt: 0,
    groups: [{ id: 'g', name: 'G', tabs: [{ id: 't', title: 'r1', url: 'https://r1.com' }] }],
  });
  (chrome.windows.create as jest.Mock).mockClear();
  (chrome.windows.getCurrent as jest.Mock).mockResolvedValue({ id: 5 });
  (chrome.tabs.create as jest.Mock).mockResolvedValue({ id: 100 });
  const res = await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'all' });
  expect(res.ok).toBe(true);
  expect(chrome.windows.create).not.toHaveBeenCalled();
  expect(chrome.tabs.create).toHaveBeenCalledWith(
    expect.objectContaining({ windowId: 5, url: 'https://r1.com' }),
  );
});

test('RESTORE_TABS: mở tab đang đóng → ghi sessionTouchedAt để manager refresh openUrls (dot sáng lại)', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 1, windowId: 5, url: 'https://a.com' }]);
  (chrome.tabs.create as jest.Mock).mockResolvedValue({ id: 200 });
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'RESTORE_TABS', urls: ['https://a.com', 'https://r1.com'] });
  expect(res).toEqual({ ok: true, data: { opened: 1 } });
  expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://r1.com' }));
  expect(chrome.tabs.create).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'https://a.com' }));
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('RESTORE resume cursor running còn sống → không tạo window mới', async () => {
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

test('TAB_MOVE gọi apiClient.moveTab(token, id, groupId)', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  const res = await handleMessage({ type: 'TAB_MOVE', id: 't1', groupId: 'g2' });
  expect(res).toEqual({ ok: true, data: { id: 't1', title: 'T', url: 'https://t.com', groupId: 'g2' } });
  expect(client.moveTab).toHaveBeenCalledWith('tok', 't1', 'g2');
});

test('TAB_DELETE gọi apiClient.deleteTab và ghi sessionTouchedAt (trigger manager re-fetch)', async () => {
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

test('TAB_MOVE gọi apiClient.moveTab(token, id, groupId) và ghi sessionTouchedAt', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'TAB_MOVE', id: 't1', groupId: 'g2' });
  expect(res).toEqual({ ok: true, data: { id: 't1', title: 'T', url: 'https://t.com', groupId: 'g2' } });
  expect(client.moveTab).toHaveBeenCalledWith('tok', 't1', 'g2');
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('GROUP_SPLIT gọi apiClient.splitGroup và trả { session, mode }', async () => {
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

test('SESSION_RENAME gọi apiClient.renameSession(token, id, name) và ghi sessionTouchedAt', async () => {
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

test('GROUP_CREATE/RENAME/DELETE ghi sessionTouchedAt để UI refresh', async () => {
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

test('OPEN_MANAGER mở manager page trong tab mới', async () => {
  (chrome.tabs.create as jest.Mock).mockResolvedValue({ id: 200 });
  (chrome.runtime.getURL as jest.Mock).mockReturnValue('chrome-extension://abc/src/manager/index.html');
  const res = await handleMessage({ type: 'OPEN_MANAGER' });
  expect(res.ok).toBe(true);
  expect(chrome.tabs.create).toHaveBeenCalledWith({
    url: expect.stringContaining('src/manager/index.html'),
  });
});

test('TAB_KEEP keep=true thêm url vào keepTabUrls (storage.local)', async () => {
  await chrome.storage.local.remove('keepTabUrls');
  const res = await handleMessage({ type: 'TAB_KEEP', url: 'https://x.com', keep: true });
  expect(res.ok).toBe(true);
  const stored = (await chrome.storage.local.get('keepTabUrls')).keepTabUrls;
  expect(stored).toContain('https://x.com');
});

test('TAB_KEEP keep=false bỏ url khỏi keepTabUrls', async () => {
  await chrome.storage.local.set({ keepTabUrls: ['https://x.com'] });
  const res = await handleMessage({ type: 'TAB_KEEP', url: 'https://x.com', keep: false });
  expect(res.ok).toBe(true);
  const stored = (await chrome.storage.local.get('keepTabUrls')).keepTabUrls;
  expect(stored).toEqual([]);
});

test('TAB_CLOSE_KEEP: giữ url + đóng chrome.tabs trùng url + sessionTouchedAt', async () => {
  await chrome.storage.local.remove('keepTabUrls');
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 1, url: 'https://target.com' },
    { id: 2, url: 'https://other.com' },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear();
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'TAB_CLOSE_KEEP', url: 'https://target.com' });
  expect(res).toEqual({ ok: true, data: { closed: 1 } });
  expect((await chrome.storage.local.get('keepTabUrls')).keepTabUrls).toContain('https://target.com');
  expect(chrome.tabs.remove).toHaveBeenCalledWith([1]);
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('TAB_CLOSE_KEEP không cần token (tab đã đóng thành công, only set keep)', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([]);
  const res = await handleMessage({ type: 'TAB_CLOSE_KEEP', url: 'https://x.com' });
  expect(res).toEqual({ ok: true, data: { closed: 0 } });
});

test('TAB_CLOSE_KEEP: tabs.remove reject → vẫn ok:true, keep set + sessionTouchedAt được ghi', async () => {
  await chrome.storage.local.remove('keepTabUrls');
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([{ id: 1, url: 'https://target.com' }]);
  (chrome.tabs.remove as jest.Mock).mockClear();
  (chrome.tabs.remove as jest.Mock).mockRejectedValueOnce(new Error('tab đã tự đóng'));
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'TAB_CLOSE_KEEP', url: 'https://target.com' });
  expect(res.ok).toBe(true);
  expect((await chrome.storage.local.get('keepTabUrls')).keepTabUrls).toContain('https://target.com');
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('GET_STATE trả keepUrls từ storage', async () => {
  await chrome.storage.local.set({ keepTabUrls: ['https://b.com', 'https://a.com'] });
  const res = await handleMessage({ type: 'GET_STATE' });
  expect(res.ok).toBe(true);
  expect((res as any).data.keepUrls).toEqual(['https://a.com', 'https://b.com']);
});

function sessionWithTabs(ids: string[]) {
  return {
    id: 's1', name: 'S1', updatedAt: 0,
    groups: [{ id: 'g', name: 'G', tabs: ids.map((id, i) => ({ id, title: `t${i}`, url: `https://${id}.com` })) }],
  };
}

test('CAPTURE_NOW: sau sync, tab đóng quá grace bị deleteTab + sessionTouchedAt', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['open', 'old', 'new']));
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    { id: 1, url: 'https://open.com' },
  ]);
  await chrome.storage.local.set({
    keepTabUrls: [],
    closedSince: { 'https://old.com': Date.now() - 121_000 },
  });
  (client.deleteTab as jest.Mock).mockClear();
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'CAPTURE_NOW', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(client.deleteTab).toHaveBeenCalledWith('tok', 'old');
  expect(client.deleteTab).not.toHaveBeenCalledWith('tok', 'open');
  expect(client.deleteTab).not.toHaveBeenCalledWith('tok', 'new');
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('CAPTURE_NOW: tab mới đóng (< grace) không bị xóa, chỉ ghi closedSince', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['open', 'new']));
  (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 1, url: 'https://open.com' }]);
  await chrome.storage.local.set({ keepTabUrls: [], closedSince: {} });
  (client.deleteTab as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'CAPTURE_NOW', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(client.deleteTab).not.toHaveBeenCalled();
  const cs = (await chrome.storage.local.get('closedSince')).closedSince;
  expect(cs['https://new.com']).toEqual(expect.any(Number));
});

test('CAPTURE_NOW: sync thêm tab mới nhưng không xóa tab nào → vẫn ghi sessionTouchedAt để manager refresh', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['open']));
  (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 1, url: 'https://open.com' }]);
  await chrome.storage.local.set({ keepTabUrls: [], closedSince: {} });
  (client.deleteTab as jest.Mock).mockClear();
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'CAPTURE_NOW', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(client.deleteTab).not.toHaveBeenCalled();
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('GET_SESSION: tab đóng quá grace bị xóa ngay khi mở manager', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['old']));
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  await chrome.storage.local.set({
    keepTabUrls: [],
    closedSince: { 'https://old.com': Date.now() - 121_000 },
  });
  (client.deleteTab as jest.Mock).mockClear();
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(client.deleteTab).toHaveBeenCalledWith('tok', 'old');
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('getSession trả keep: tab có keep KHÔNG bị xóa dù quá grace', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['keep']));
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  await chrome.storage.local.set({
    keepTabUrls: ['https://keep.com'],
    closedSince: { 'https://keep.com': Date.now() - 500_000 },
  });
  (client.deleteTab as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(client.deleteTab).not.toHaveBeenCalled();
});

test('deleteTab reject → CAPTURE_NOW vẫn ok (không fail sync), thử lại lần sau', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['old']));
  (client.deleteTab as jest.Mock)
    .mockRejectedValueOnce({ kind: 'network' });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  await chrome.storage.local.set({
    keepTabUrls: [],
    closedSince: { 'https://old.com': Date.now() - 121_000 },
  });
  const res = await handleMessage({ type: 'CAPTURE_NOW', sessionId: 's1' });
  expect(res.ok).toBe(true);
});

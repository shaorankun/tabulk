import { handleMessage } from './handlers';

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
});

test('CAPTURE_NOW: capture → mergeTabs → apiClient.syncMerge (không xóa gì cả)', async () => {
  const res = await handleMessage({ type: 'CAPTURE_NOW', sessionId: 's1' });
  expect(res).toEqual({ ok: true, data: { added: 3, duplicates: 0, total: 3 } });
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
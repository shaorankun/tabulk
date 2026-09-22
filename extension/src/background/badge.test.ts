import { markDirty } from './badge';

jest.mock('../shared/storage', () => ({
  ...jest.requireActual('../shared/storage'),
  setBindings: jest.fn().mockResolvedValue(undefined),
}));

const g = globalThis as any;
let setBadgeText: jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  setBadgeText = jest.fn().mockResolvedValue(undefined);
  g.chrome.action = { setBadgeText, setBadgeBackgroundColor: jest.fn() };
  void g.chrome.storage.local.clear();
  void g.chrome.storage.sync.clear();
  void g.chrome.storage.session.clear();
});

test('markDirty(windowId) có binding → đánh dấu dirty + badge ●', async () => {
  void g.chrome.storage.local.set({
    windowBindings: [{ windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null }],
  });
  await markDirty(1);
  const { setBindings } = jest.requireMock('../shared/storage');
  expect(setBindings).toHaveBeenCalledWith([
    { windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: null },
  ]);
  expect(setBadgeText).toHaveBeenCalledWith({ text: '●' });
});

test('markDirty(windowId) không có binding → xoá badge, không gọi tabs.get', async () => {
  await markDirty(2);
  expect(setBadgeText).toHaveBeenCalledWith({ text: '' });
  expect(g.chrome.tabs.get).not.toHaveBeenCalled();
});
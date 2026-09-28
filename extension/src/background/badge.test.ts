import { markDirty, cleanupWindow, syncBadge } from './badge';

jest.mock('../shared/storage', () => ({
  ...jest.requireActual('../shared/storage'),
  setBindings: jest.fn(async (b: unknown[]) => {
    await chrome.storage.local.set({ windowBindings: b });
  }),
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

test('markDirty(windowId) marks dirty and sets the ● badge when a binding exists', async () => {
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

test('markDirty(windowId) leaves the badge alone when there is no binding (another window is dirty)', async () => {
  await markDirty(2);
  expect(setBadgeText).not.toHaveBeenCalled();
  expect(g.chrome.tabs.get).not.toHaveBeenCalled();
});

test('cleanupWindow(windowId) deletes the binding for a closed window and syncs the badge', async () => {
  void g.chrome.storage.local.set({
    windowBindings: [
      { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
      { windowId: 2, sessionId: 's2', dirty: true, lastSyncAt: null },
    ],
  });
  await cleanupWindow(2);
  const { setBindings } = jest.requireMock('../shared/storage');
  expect(setBindings).toHaveBeenCalledWith([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
  ]);
  expect(setBadgeText).toHaveBeenCalledWith({ text: '' });
});

test('syncBadge sets ● while a dirty binding remains', async () => {
  void g.chrome.storage.local.set({
    windowBindings: [{ windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: null }],
  });
  await syncBadge();
  expect(setBadgeText).toHaveBeenCalledWith({ text: '●' });
});
import { markDirty, cleanupWindow, syncBadge } from './badge';

const g = globalThis as any;
let setBadgeText: jest.Mock;

const storedBindings = async () =>
  ((await g.chrome.storage.local.get('windowBindings')).windowBindings ?? []) as Record<string, unknown>[];

beforeEach(async () => {
  jest.clearAllMocks();
  setBadgeText = jest.fn().mockResolvedValue(undefined);
  g.chrome.action = { setBadgeText, setBadgeBackgroundColor: jest.fn() };
  await g.chrome.storage.local.clear();
  await g.chrome.storage.sync.clear();
  await g.chrome.storage.session.clear();
});

test('markDirty(windowId) marks dirty and sets the ● badge when a binding exists', async () => {
  await g.chrome.storage.local.set({
    windowBindings: [{ windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null }],
  });
  await markDirty(1);
  // Asserted through storage, not through a mocked setter: the badge and the list the popup
  // reads are the contract, and the write is now serialised by updateBindings.
  expect(await storedBindings()).toEqual([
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
  await g.chrome.storage.local.set({
    windowBindings: [
      { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
      { windowId: 2, sessionId: 's2', dirty: true, lastSyncAt: null },
    ],
  });
  await cleanupWindow(2);
  expect(await storedBindings()).toEqual([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
  ]);
  expect(setBadgeText).toHaveBeenCalledWith({ text: '' });
});

test('a tab-removal write that starts first cannot resurrect the binding a close just dropped', async () => {
  await g.chrome.storage.local.set({
    windowBindings: [{ windowId: 2, sessionId: 's2', dirty: false, lastSyncAt: null }],
  });
  // Chrome fires tabs.onRemoved for every tab of a closing window before windows.onRemoved, so
  // both passes run moments apart; the last write must not put the dropped binding back (W10).
  await Promise.all([markDirty(2), cleanupWindow(2)]);
  expect(await storedBindings()).toEqual([]);
});

test('syncBadge sets ● while a dirty binding remains', async () => {
  await g.chrome.storage.local.set({
    windowBindings: [{ windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: null }],
  });
  await syncBadge();
  expect(setBadgeText).toHaveBeenCalledWith({ text: '●' });
});

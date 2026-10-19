import { getBindings, setBindings, getRestoreCursor, setRestoreCursor } from '../shared/storage';
import { forgetWindow, resetOnStartup, validateBindings } from './bindings';

test('startup clears every binding', async () => {
  await setBindings([{ windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: null }]);
  await resetOnStartup();
  expect(await getBindings()).toEqual([]);
});

test('validation drops dead windows, sessions bound twice, and empty ids', async () => {
  await setBindings([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: 10 },
    { windowId: 2, sessionId: 's1', dirty: false, lastSyncAt: 20 },
    { windowId: 3, sessionId: 's2', dirty: false, lastSyncAt: null },
    { windowId: 4, sessionId: null as any, dirty: false, lastSyncAt: null },
  ]);
  const alive = new Set([1, 2]);
  const kept = await validateBindings(async (id) => (alive.has(id) ? { id } : Promise.reject()));
  expect(kept).toEqual([{ windowId: 2, sessionId: 's1', dirty: false, lastSyncAt: 20 }]);
  expect(await getBindings()).toEqual(kept);
});

test('forgetWindow clears a restore cursor only for the window that closed', async () => {
  await setRestoreCursor({
    sessionId: 's1',
    style: 'flat',
    windowId: 7,
    groups: [],
    tabCursor: 0,
    total: 0,
    status: 'running',
  });
  await forgetWindow(8);
  expect((await getRestoreCursor())?.windowId).toBe(7);
  await forgetWindow(7);
  expect(await getRestoreCursor()).toBeNull();
});

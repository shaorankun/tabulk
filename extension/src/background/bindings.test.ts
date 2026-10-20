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

test('a startup reset wins over a validation that read the old bindings (W10)', async () => {
  // Both run at worker load, unawaited and concurrent. Validation measured the pre-restart
  // store; its write must not put those bindings back after the reset cleared them.
  await setBindings([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: 10 },
    { windowId: 2, sessionId: 's2', dirty: false, lastSyncAt: 20 },
  ]);
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const validating = validateBindings(async (id) => {
    await gate;
    return id === 2 ? Promise.reject(new Error('gone')) : { id };
  });
  await new Promise((r) => setTimeout(r, 0));
  await resetOnStartup();
  release();
  await validating;
  expect(await getBindings()).toEqual([]);
});

test('validation still prunes when the store was not reset', async () => {
  await setBindings([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: 10 },
    { windowId: 2, sessionId: 's2', dirty: false, lastSyncAt: 20 },
  ]);
  await validateBindings(async (id) => (id === 2 ? Promise.reject(new Error('gone')) : { id }));
  expect(await getBindings()).toEqual([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: 10 },
  ]);
});

test('a window rebound while validation ran keeps its new session', async () => {
  // s1 is bound twice; the freshest (window 2) wins, so window 1's old binding is doomed.
  await setBindings([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: 10 },
    { windowId: 2, sessionId: 's1', dirty: false, lastSyncAt: 20 },
  ]);
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const validating = validateBindings(async (id) => {
    await gate;
    return { id };
  });
  await new Promise((r) => setTimeout(r, 0));
  // The user loaded another session into window 1 while the wake validation was still running.
  await setBindings([
    { windowId: 1, sessionId: 's3', dirty: false, lastSyncAt: 30 },
    { windowId: 2, sessionId: 's1', dirty: false, lastSyncAt: 20 },
  ]);
  release();
  await validating;
  expect(await getBindings()).toEqual([
    { windowId: 1, sessionId: 's3', dirty: false, lastSyncAt: 30 },
    { windowId: 2, sessionId: 's1', dirty: false, lastSyncAt: 20 },
  ]);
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

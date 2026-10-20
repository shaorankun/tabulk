import { getBindings, updateBindings, getRestoreCursor, setRestoreCursor } from '../shared/storage';
import type { WindowBinding } from '../shared/types';

/**
 * Keeps one live binding per session after the service worker wakes. A window that vanished
 * while the worker slept keeps its tab set in the session, but the binding is dropped (W10).
 * The freshest binding wins when a session is bound twice.
 */
export async function validateBindings(
  getWindow: (id: number) => Promise<unknown>,
): Promise<WindowBinding[]> {
  const bindings = await getBindings();
  const ordered = [...bindings].sort((a, b) => (b.lastSyncAt ?? 0) - (a.lastSyncAt ?? 0));
  const seen = new Set<string>();
  const kept: WindowBinding[] = [];
  for (const b of ordered) {
    if (!b.sessionId || seen.has(b.sessionId)) continue;
    if (!(await getWindow(b.windowId).catch(() => null))) continue;
    seen.add(b.sessionId);
    kept.push(b);
  }
  if (kept.length !== bindings.length) {
    // Key on both fields: a window rebound to a different session while we were reading must
    // survive, even though its old binding is doomed.
    const key = (b: WindowBinding) => `${b.windowId}:${b.sessionId}`;
    const keep = new Set(kept.map(key));
    const doomed = new Set(bindings.filter((b) => !keep.has(key(b))).map(key));
    await updateBindings((list) => {
      // A startup reset that landed while we were reading has cleared the store on purpose:
      // pruning a stale snapshot must never put the old bindings back (W10).
      if (list.length === 0) return list;
      const next = list.filter((b) => !doomed.has(key(b)));
      return next.length === list.length ? list : next;
    });
  }
  return kept;
}

/** A fresh browser session means no window is bound and no restore is in flight (W10). */
export async function resetOnStartup(): Promise<void> {
  await updateBindings(() => []);
  await setRestoreCursor(null);
}

/** Drops a restore cursor that pointed at a window that has just closed (W10). */
export async function forgetWindow(windowId: number): Promise<void> {
  const cursor = await getRestoreCursor();
  if (cursor?.windowId === windowId) await setRestoreCursor(null);
}

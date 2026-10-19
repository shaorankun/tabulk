import { getBindings, setBindings, getRestoreCursor, setRestoreCursor } from '../shared/storage';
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
  if (kept.length !== bindings.length) await setBindings(kept);
  return kept;
}

/** A fresh browser session means no window is bound and no restore is in flight (W10). */
export async function resetOnStartup(): Promise<void> {
  await setBindings([]);
  await setRestoreCursor(null);
}

/** Drops a restore cursor that pointed at a window that has just closed (W10). */
export async function forgetWindow(windowId: number): Promise<void> {
  const cursor = await getRestoreCursor();
  if (cursor?.windowId === windowId) await setRestoreCursor(null);
}

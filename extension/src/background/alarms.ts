import { getSettings } from '../shared/storage';
import { getBuffer, getBindings } from '../shared/storage';
import type { UiToSw, SwResponse } from '../shared/protocol';
import { flushSavings } from './savings';

export function scheduleFlush(sec: number) {
  void chrome.alarms.create('capture-flush', {
    periodInMinutes: Math.max(0.5, sec / 60),
  });
}

export async function ensureFlushScheduled(sec: number): Promise<void> {
  const periodInMinutes = Math.max(0.5, sec / 60);
  const existing = await chrome.alarms.get('capture-flush');
  if (existing && existing.periodInMinutes === periodInMinutes) return;
  scheduleFlush(sec);
}

/**
 * The dispatcher is injected rather than imported.
 *
 * This module used to `import { handleMessage } from './handlers'` while handlers.ts
 * imported `scheduleFlush` from here, and the cycle was broken with a runtime
 * `await import()`. That is not a legal thing to do in a service worker: dynamic import
 * is forbidden on a ServiceWorkerGlobalScope, so every call threw a TypeError, and
 * Vite's modulepreload helper then masked it as "window is not defined". A service
 * worker can only load one statically-bundled module graph, so the dependency is passed
 * in from the one place that already has both halves: index.ts.
 */
export type Dispatch = (msg: UiToSw) => Promise<SwResponse>;

export async function flushIfDirty(dispatch: Dispatch): Promise<void> {
  const settings = await getSettings();
  const buffer = await getBuffer();
  if (buffer.length > 0) await dispatch({ type: 'SYNC_FLUSH' });
  if (settings.captureMode !== 'auto') return;
  const bindings = await getBindings();
  for (const binding of bindings.filter((b) => b.dirty)) {
    await dispatch({ type: 'CAPTURE_NOW', windowId: binding.windowId });
  }
  await dispatch({ type: 'SYNC_FLUSH' });
  void flushSavings();
}

import { getSettings, getBindings, setBindings } from '../shared/storage';

export async function syncBadge(): Promise<void> {
  const bindings = await getBindings();
  void chrome.action.setBadgeText({
    text: bindings.some((b) => b.dirty) ? '●' : '',
  });
}

export async function markDirty(windowId: number): Promise<void> {
  const settings = await getSettings();
  if (settings.captureMode !== 'auto') return;
  const bindings = await getBindings();
  const idx = bindings.findIndex((b) => b.windowId === windowId);
  if (idx === -1) return;
  bindings[idx] = { ...bindings[idx], dirty: true };
  await setBindings(bindings);
  void chrome.action.setBadgeText({ text: '●' });
}

export async function cleanupWindow(windowId: number): Promise<void> {
  const bindings = await getBindings();
  const next = bindings.filter((b) => b.windowId !== windowId);
  if (next.length !== bindings.length) await setBindings(next);
  await syncBadge();
}
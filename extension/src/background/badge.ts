import { getSettings, getBindings, updateBindings } from '../shared/storage';

export async function syncBadge(): Promise<void> {
  const bindings = await getBindings();
  void chrome.action.setBadgeText({
    text: bindings.some((b) => b.dirty) ? '●' : '',
  });
}

export async function markDirty(windowId: number): Promise<void> {
  const settings = await getSettings();
  if (settings.captureMode !== 'auto') return;
  let present = false;
  await updateBindings((list) => {
    const idx = list.findIndex((b) => b.windowId === windowId);
    if (idx === -1) return list;
    present = true;
    const next = [...list];
    next[idx] = { ...next[idx], dirty: true };
    return next;
  });
  if (!present) return;
  void chrome.action.setBadgeText({ text: '●' });
}

export async function cleanupWindow(windowId: number): Promise<void> {
  await updateBindings((list) => {
    const next = list.filter((b) => b.windowId !== windowId);
    return next.length === list.length ? list : next;
  });
  await syncBadge();
}

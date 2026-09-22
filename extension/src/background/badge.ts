import { getSettings, getBindings, setBindings } from '../shared/storage';

export async function markDirty(windowId: number): Promise<void> {
  const settings = await getSettings();
  if (settings.captureMode !== 'auto') return;
  const bindings = await getBindings();
  const idx = bindings.findIndex((b) => b.windowId === windowId);
  if (idx === -1) {
    void chrome.action.setBadgeText({ text: '' });
    return;
  }
  bindings[idx] = { ...bindings[idx], dirty: true };
  await setBindings(bindings);
  void chrome.action.setBadgeText({ text: '●' });
}
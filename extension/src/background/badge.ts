import { getSettings, getBindings, setBindings } from '../shared/storage';

export async function markDirty(tabId: number): Promise<void> {
  const settings = await getSettings();
  if (settings.captureMode !== 'auto') return;
  const tab = await chrome.tabs.get(tabId);
  if (!tab.windowId) return;
  const bindings = await getBindings();
  const idx = bindings.findIndex((b) => b.windowId === tab.windowId);
  if (idx === -1) {
    void chrome.action.setBadgeText({ text: '' });
    return;
  }
  bindings[idx] = { ...bindings[idx], dirty: true };
  await setBindings(bindings);
  void chrome.action.setBadgeText({ text: '●' });
}
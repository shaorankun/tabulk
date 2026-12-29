import { handleMessage } from './handlers';
import { ensureFlushScheduled, flushIfDirty } from './alarms';
import { markDirty, cleanupWindow } from './badge';
import { resetOnStartup, validateBindings, forgetWindow } from './bindings';
import { getSettings } from '../shared/storage';

void getSettings().then((s) => ensureFlushScheduled(s.snapshotIntervalSec));

chrome.runtime.onStartup.addListener(() => void resetOnStartup());
// A worker that wakes to an old binding must not trust the window ids it slept with.
void validateBindings((id) => chrome.windows.get(id));

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handleMessage(msg, sender.tab?.windowId).then(sendResponse);
  return true;
});

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'capture-flush') void flushIfDirty(handleMessage);
});

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status === 'complete' && tab.windowId != null) void markDirty(tab.windowId);
});

chrome.tabs.onRemoved.addListener((_tabId, removeInfo) => {
  void markDirty(removeInfo.windowId);
});

chrome.windows.onRemoved.addListener((windowId) => {
  void forgetWindow(windowId);
  void cleanupWindow(windowId);
});

export {};
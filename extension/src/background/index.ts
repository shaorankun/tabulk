import { handleMessage } from './handlers';
import { flushIfDirty, scheduleFlush } from './alarms';
import { markDirty, cleanupWindow } from './badge';
import { getSettings } from '../shared/storage';

void getSettings().then((s) => scheduleFlush(s.snapshotIntervalSec));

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
  void cleanupWindow(windowId);
});

export {};
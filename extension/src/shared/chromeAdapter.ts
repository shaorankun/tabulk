export interface CapturedGroup {
  id: number;
  title: string;
}

export interface CapturedChromeTab {
  title: string;
  url: string;
  favIconUrl?: string;
  /** chrome.tabGroups.TAB_GROUP_ID_NONE (-1) when the tab is not in a group. */
  groupId: number;
  /** chrome.tabs.Tab.lastAccessed (ms since epoch), absent when the browser does not report it. */
  lastAccessed?: number;
}

export interface ChromeAdapter {
  queryWindowTabs(windowId: number): Promise<CapturedChromeTab[]>;
  queryWindowGroups(windowId: number): Promise<CapturedGroup[]>;
}

export const chromeAdapter: ChromeAdapter = {
  queryWindowTabs: async (windowId) => {
    const tabs = await chrome.tabs.query({ windowId });
    return tabs.map((t) => ({
      title: t.title ?? t.url ?? '',
      url: t.url ?? '',
      favIconUrl: t.favIconUrl ?? undefined,
      groupId: t.groupId ?? chrome.tabGroups.TAB_GROUP_ID_NONE,
      lastAccessed: t.lastAccessed,
    }));
  },
  queryWindowGroups: async (windowId) => {
    const groups = await chrome.tabGroups.query({ windowId });
    return groups.map((g) => ({ id: g.id, title: g.title ?? '' }));
  },
};
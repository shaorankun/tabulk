export interface ChromeAdapter {
  queryWindowTabs(
    windowId: number,
  ): Promise<{ title: string; url: string; favIconUrl?: string }[]>;
}

export const chromeAdapter: ChromeAdapter = {
  queryWindowTabs: async (windowId) => {
    const tabs = await chrome.tabs.query({ windowId });
    return tabs.map((t) => ({
      title: t.title ?? t.url ?? '',
      url: t.url ?? '',
      favIconUrl: t.favIconUrl ?? undefined,
    }));
  },
};
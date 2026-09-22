export interface ChromeAdapter {
  queryWindowTabs(
    windowId: number,
  ): Promise<{ title: string; url: string; favIconUrl?: string }[]>;
}
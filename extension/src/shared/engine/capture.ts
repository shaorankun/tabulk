import { CapturedTab } from '../types';
import { ChromeAdapter } from '../chromeAdapter';

export async function captureWindow(
  adapter: ChromeAdapter,
  windowId: number,
): Promise<CapturedTab[]> {
  const raw = await adapter.queryWindowTabs(windowId);
  const titlesByGroupId = await groupTitles(adapter, windowId);
  const seen = new Set<string>();
  const out: CapturedTab[] = [];
  for (const t of raw) {
    if (!/^https?:\/\//.test(t.url) || seen.has(t.url)) continue;
    seen.add(t.url);
    const groupTitle = titlesByGroupId.get(t.groupId);
    out.push({
      title: t.title || t.url,
      url: t.url,
      favIconUrl: t.favIconUrl ?? undefined,
      ...(groupTitle ? { groupTitle } : {}),
      ...(t.lastAccessed ? { lastAccessedAt: new Date(t.lastAccessed).toISOString() } : {}),
    });
  }
  return out;
}

/**
 * A failed read must not fail a capture that used to work: the tabs still get
 * synced, they just land in the ungrouped group.
 */
async function groupTitles(
  adapter: ChromeAdapter,
  windowId: number,
): Promise<Map<number, string>> {
  try {
    const groups = await adapter.queryWindowGroups(windowId);
    const map = new Map<number, string>();
    for (const g of groups) if (g.title) map.set(g.id, g.title);
    return map;
  } catch {
    return new Map();
  }
}
import { BackendSession, RestoreCursor, RestoreGroupPlan } from '../types';

export const CHROME_GROUP_COLORS = [
  'grey',
  'blue',
  'red',
  'yellow',
  'green',
  'pink',
  'purple',
  'cyan',
] as const;

function stableHash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function planRestore(
  session: BackendSession,
  openUrls: string[],
  mode: 'missing' | 'all',
): RestoreGroupPlan[] {
  const open = new Set(openUrls);
  const seen = new Set<string>();
  const plan: RestoreGroupPlan[] = [];
  for (const g of session.groups) {
    const urls: string[] = [];
    const titles: string[] = [];
    for (const t of g.tabs) {
      if (seen.has(t.url)) continue;
      if (mode === 'missing' && open.has(t.url)) {
        seen.add(t.url);
        continue;
      }
      seen.add(t.url);
      urls.push(t.url);
      titles.push(t.title);
    }
    if (urls.length > 0) {
      plan.push({
        backendGroupId: g.id,
        name: g.name,
        colorIndex: stableHash(g.id) % CHROME_GROUP_COLORS.length,
        urls,
        titles,
      });
    }
  }
  return plan;
}

export interface RestoreAdapter {
  createTab(opts: { windowId: number; url: string }): Promise<number>;
  groupTabs(tabIds: number[], chromeGroupId?: string): Promise<string>;
  updateGroup(chromeGroupId: string, opts: { title: string; color: string }): Promise<void>;
}

const CHUNK = 10;

export async function executeRestore(
  adapter: RestoreAdapter,
  start: RestoreCursor,
  opts: {
    shouldCancel?: () => boolean | Promise<boolean>;
    onProgress?: (c: RestoreCursor) => void;
  },
): Promise<RestoreCursor> {
  let cursor: RestoreCursor = { ...start, status: 'running' };
  const flat = cursor.style === 'flat';

  const allTabs = cursor.groups
    .filter((g) => g.urls.length > 0)
    .flatMap((g, gi) =>
      g.urls.map((url, i) => ({ url, title: g.titles[i], groupIndex: gi })),
    );

  let i = cursor.tabCursor;
  let currentGroup: number | null = null;
  let pendingIds: number[] = [];

  const flushGroup = async (gi: number) => {
    if (flat || pendingIds.length === 0) return;
    const g = cursor.groups[gi];
    const chromeGroupId = await adapter.groupTabs(pendingIds);
    await adapter.updateGroup(chromeGroupId, {
      title: g.name,
      color: CHROME_GROUP_COLORS[g.colorIndex],
    });
    pendingIds = [];
  };

  while (i < allTabs.length) {
    if (await opts.shouldCancel?.()) {
      cursor = { ...cursor, status: 'cancelled' };
      break;
    }
    const gi = allTabs[i].groupIndex;
    if (currentGroup !== null && gi !== currentGroup) {
      await flushGroup(currentGroup);
      currentGroup = null;
    }
    currentGroup ??= gi;

    const chunk: typeof allTabs = [];
    for (let k = 0; k < CHUNK && i < allTabs.length && allTabs[i].groupIndex === gi; k++, i++) {
      chunk.push(allTabs[i]);
    }
    if (chunk.length === 0) break;
    for (const t of chunk) {
      if (flat) {
        await adapter.createTab({ windowId: cursor.windowId, url: t.url });
      } else {
        const id = await adapter.createTab({ windowId: cursor.windowId, url: t.url });
        pendingIds.push(id);
      }
    }
    cursor = { ...cursor, tabCursor: i };
    opts.onProgress?.(cursor);
  }
  if (currentGroup !== null) await flushGroup(currentGroup);
  if (cursor.status !== 'cancelled') cursor = { ...cursor, status: 'done' };
  return cursor;
}
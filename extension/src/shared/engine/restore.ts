import { BackendSession, RestoreCursor, RestoreGroupPlan } from '../types';
import { CHROME_GROUP_COLORS, groupColorIndex } from '../tabGroupColor';
import { isHttpUrl } from './load';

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
      if (!isHttpUrl(t.url)) continue;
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
        colorIndex: groupColorIndex(g.id),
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
  /** True once the tab has a committed url; false when it times out or disappears. */
  waitForCommit(tabId: number, timeoutMs: number): Promise<boolean>;
  discard(tabId: number): Promise<void>;
}

const CHUNK = 10;
export const WARM_TABS = 10;
export const COMMIT_TIMEOUT_MS = 8000;

export async function executeRestore(
  adapter: RestoreAdapter,
  start: RestoreCursor,
  opts: {
    shouldCancel?: () => boolean | Promise<boolean>;
    onProgress?: (c: RestoreCursor) => void;
    /** Called once per discarded batch, with the tabs that really went to sleep. */
    onSuspended?: (tabs: { url: string; tabId: number }[]) => void;
    suspend?: { enabled: boolean; warmTabs?: number };
  },
): Promise<RestoreCursor> {
  let cursor: RestoreCursor = { ...start, status: 'running' };
  const flat = cursor.style === 'flat';
  const suspending = opts.suspend?.enabled === true;
  const warmTabs = opts.suspend?.warmTabs ?? WARM_TABS;

  const allTabs = cursor.groups
    .filter((g) => g.urls.length > 0)
    .flatMap((g, gi) =>
      g.urls.map((url, i) => ({ url, title: g.titles[i], groupIndex: gi })),
    );

  let i = cursor.tabCursor;
  let currentGroup: number | null = null;
  let pending: { id: number; index: number; ready: boolean }[] = [];

  const discardTab = async (id: number): Promise<boolean> => {
    try {
      await adapter.discard(id);
      return true;
    } catch {
      // A tab that cannot be discarded stays live; the load itself must not fail.
      return false;
    }
  };

  const flatUrl = (index: number) => allTabs[index].url;

  const flushGroup = async (gi: number) => {
    if (flat || pending.length === 0) return;
    const g = cursor.groups[gi];
    const chromeGroupId = await adapter.groupTabs(pending.map((p) => p.id));
    await adapter.updateGroup(chromeGroupId, {
      title: g.name,
      color: CHROME_GROUP_COLORS[g.colorIndex],
    });
    if (suspending) {
      const slept: { url: string; tabId: number }[] = [];
      for (const p of pending) {
        if (p.ready && p.index >= warmTabs && (await discardTab(p.id))) {
          slept.push({ url: flatUrl(p.index), tabId: p.id });
        }
      }
      if (slept.length) opts.onSuspended?.(slept);
    }
    pending = [];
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

    const chunk: { tab: (typeof allTabs)[number]; index: number }[] = [];
    for (let k = 0; k < CHUNK && i < allTabs.length && allTabs[i].groupIndex === gi; k++, i++) {
      chunk.push({ tab: allTabs[i], index: i });
    }
    if (chunk.length === 0) break;
    const created: { id: number; index: number; ready: boolean }[] = [];
    for (const { tab, index } of chunk) {
      const id = await adapter.createTab({ windowId: cursor.windowId, url: tab.url });
      const entry = { id, index, ready: false };
      created.push(entry);
      if (!flat) pending.push(entry);
    }
    if (suspending) {
      await Promise.all(
        created.map(async (e) => {
          e.ready = await adapter.waitForCommit(e.id, COMMIT_TIMEOUT_MS).catch(() => false);
        }),
      );
      if (flat) {
        const slept: { url: string; tabId: number }[] = [];
        for (const e of created) {
          if (e.ready && e.index >= warmTabs && (await discardTab(e.id))) {
            slept.push({ url: flatUrl(e.index), tabId: e.id });
          }
        }
        if (slept.length) opts.onSuspended?.(slept);
      }
    }
    cursor = { ...cursor, tabCursor: i };
    opts.onProgress?.(cursor);
  }
  if (currentGroup !== null) await flushGroup(currentGroup);
  if (cursor.status !== 'cancelled') cursor = { ...cursor, status: 'done' };
  return cursor;
}
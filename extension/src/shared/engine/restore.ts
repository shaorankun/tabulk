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
  let currentChromeGroupId: string | undefined;

  const discardTab = async (id: number): Promise<boolean> => {
    try {
      await adapter.discard(id);
      return true;
    } catch {
      // A tab that cannot be discarded stays live; the load itself must not fail.
      return false;
    }
  };

  while (i < allTabs.length) {
    if (await opts.shouldCancel?.()) {
      cursor = { ...cursor, status: 'cancelled' };
      break;
    }
    const gi = allTabs[i].groupIndex;
    if (currentGroup !== gi) {
      currentGroup = gi;
      currentChromeGroupId = undefined;
    }

    const chunk: { tab: (typeof allTabs)[number]; index: number }[] = [];
    for (let k = 0; k < CHUNK && i < allTabs.length && allTabs[i].groupIndex === gi; k++, i++) {
      chunk.push({ tab: allTabs[i], index: i });
    }
    if (chunk.length === 0) break;

    const created: { id: number; index: number; url: string; ready: boolean }[] = [];
    for (const { tab, index } of chunk) {
      const id = await adapter.createTab({ windowId: cursor.windowId, url: tab.url });
      created.push({ id, index, url: tab.url, ready: false });
    }

    if (!flat && created.length > 0) {
      const chunkIds = created.map((e) => e.id);
      if (currentChromeGroupId === undefined) {
        const g = cursor.groups[gi];
        currentChromeGroupId = await adapter.groupTabs(chunkIds);
        await adapter.updateGroup(currentChromeGroupId, {
          title: g.name,
          color: CHROME_GROUP_COLORS[g.colorIndex],
        });
      } else {
        await adapter.groupTabs(chunkIds, currentChromeGroupId);
      }
    }

    if (suspending) {
      const cold = created.filter((e) => e.index >= warmTabs);
      if (cold.length > 0) {
        await Promise.all(
          cold.map(async (e) => {
            e.ready = await adapter.waitForCommit(e.id, COMMIT_TIMEOUT_MS).catch(() => false);
          }),
        );
        const slept: { url: string; tabId: number }[] = [];
        for (const e of cold) {
          if (e.ready && (await discardTab(e.id))) {
            slept.push({ url: e.url, tabId: e.id });
          }
        }
        if (slept.length) opts.onSuspended?.(slept);
      }
    }

    cursor = { ...cursor, tabCursor: i };
    opts.onProgress?.(cursor);
  }
  if (cursor.status !== 'cancelled') cursor = { ...cursor, status: 'done' };
  return cursor;
}
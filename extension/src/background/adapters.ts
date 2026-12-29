import type { ApiClient } from '../shared/apiClient';
import { pushClientEntry, newClientEntryId } from '../shared/engine/clientHistory';
import type { ChromeUndoAdapter } from '../shared/engine/clientUndo';
import { isHttpUrl } from '../shared/engine/load';
import { ARCHIVED_GROUP_TITLE, TAB_GROUP_ID_NONE } from '../shared/engine/maintenance';
import type { RestoreAdapter } from '../shared/engine/restore';
import type { WindowSortAdapter } from '../shared/engine/windowSort';
import { getClientHistory, setClientHistory } from '../shared/storage';
import type { ClientHistoryEntry, TabIdentity } from '../shared/types';

const COMMIT_POLL_MS = 200;

/** True once the tab has a committed url, so discarding it keeps its url and title (LS3). */
export const waitForCommit = async (tabId: number, timeoutMs: number): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.url) return true;
    } catch {
      return false;
    }
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, COMMIT_POLL_MS));
  }
};

export const discardTab = async (tabId: number): Promise<void> => {
  await chrome.tabs.discard(tabId);
};

export const restorationAdapter: RestoreAdapter = {
  createTab: async ({ windowId, url }) => {
    const tab = await chrome.tabs.create({ windowId, url, active: false });
    return tab.id ?? -1;
  },
  groupTabs: async (tabIds, chromeGroupId) => {
    const groupId = await chrome.tabs.group({
      tabIds,
      ...(chromeGroupId ? { groupId: Number(chromeGroupId) } : {}),
    });
    return String(groupId);
  },
  updateGroup: async (chromeGroupId, opts) => {
    await chrome.tabGroups.update(Number(chromeGroupId), {
      title: opts.title,
      color: opts.color as chrome.tabGroups.ColorEnum,
    });
  },
  waitForCommit,
  discard: discardTab,
};

export const clientUndoAdapter: ChromeUndoAdapter = {
  remove: async (ids) => {
    await chrome.tabs.remove(ids);
  },
  create: async ({ windowId, url }) => {
    if (!isHttpUrl(url)) return null;
    let tab: chrome.tabs.Tab;
    try {
      tab = await chrome.tabs.create({ windowId, url });
    } catch {
      // The window is gone (a durable entry after a restart): open in the current window.
      tab = await chrome.tabs.create({ url });
    }
    return typeof tab.id === 'number' ? tab.id : null;
  },
  ungroup: async (ids) => {
    await chrome.tabs.ungroup(ids);
  },
  group: async (ids, windowId) => {
    const groupId = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId } });
    await chrome.tabGroups.update(groupId, { title: ARCHIVED_GROUP_TITLE });
  },
};

export const windowSortAdapter: WindowSortAdapter = {
  queryTabs: async (windowId) =>
    (await chrome.tabs.query({ windowId })).map((t, i) => ({
      id: t.id ?? -1,
      url: t.url ?? '',
      pinned: t.pinned === true,
      groupId: t.groupId ?? TAB_GROUP_ID_NONE,
      index: t.index ?? i,
    })),
  move: async (windowId, tabIds, index) => {
    const moved = await chrome.tabs.move(tabIds, { windowId, index });
    // Starting inside the pinned prefix resolves with fewer tabs and changes nothing (measured
    // on Edge 156), so a short result is a failed sort, not a successful one.
    if (moved.length !== tabIds.length) throw new Error('move-incomplete');
  },
  group: async (windowId, tabIds) =>
    chrome.tabs.group({ tabIds, createProperties: { windowId } }),
  groupInto: async (groupId, tabIds) => {
    await chrome.tabs.group({ tabIds, groupId });
  },
  updateGroup: async (groupId, opts) => {
    await chrome.tabGroups.update(groupId, {
      title: opts.title,
      color: opts.color as chrome.tabGroups.ColorEnum,
    });
  },
  ungroup: async (tabIds) => {
    await chrome.tabs.ungroup(tabIds);
  },
};

/** The live tabs reduced to what resolution needs; a tab without a numeric id is skipped. */
export async function liveTabsSnapshot(): Promise<TabIdentity[]> {
  const tabs = (await chrome.tabs.query({})) ?? [];
  return tabs
    .filter((t) => typeof t.id === 'number')
    .map((t) => ({ id: t.id as number, url: t.url ?? '', windowId: t.windowId }));
}

/** The live window tabs reduced to what `planLoad` needs. */
export function tabPlanInput(tabs: chrome.tabs.Tab[]): { id: number; url?: string }[] {
  return tabs
    .filter((t) => typeof t.id === 'number')
    .map((t) => ({ id: t.id as number, url: t.url }));
}

/** Appends one reversible Chrome-only mutation to the session client history (P5d-D1). */
export async function appendClientAction(
  entry: Omit<ClientHistoryEntry, 'id' | 'createdAt'>,
): Promise<void> {
  const history = (await getClientHistory()) ?? { entries: [], cursor: 0 };
  await setClientHistory(
    pushClientEntry(history, { ...entry, id: newClientEntryId(), createdAt: Date.now() }),
  );
}

/**
 * The delete is 204 and the split response carries no operation id, so read the newest log row
 * right after the mutation and only attach it when the kind matches. A mismatch or a failed read
 * degrades to no Undo, never to undoing an unrelated operation (P5b-D4).
 */
export async function borrowOperationId(
  client: ApiClient,
  token: string,
  kind: 'tab-delete' | 'split' | 'group-delete' | 'session-delete',
): Promise<string | undefined> {
  try {
    const rows = await client.getOperations(token, 1);
    return rows[0]?.kind === kind ? rows[0].id : undefined;
  } catch {
    return undefined;
  }
}

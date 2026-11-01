import type { BackendSession } from '../types';
import { CHROME_GROUP_COLORS, groupColorIndex } from '../tabGroupColor';
import { TAB_GROUP_ID_NONE } from './maintenance';

/** The live window, as the Chrome adapter reports it. */
export interface SortTab {
  id: number;
  url: string;
  pinned: boolean;
  groupId: number;
  index: number;
}

export interface SortGroup {
  id: number;
  title: string;
  color: string;
}

/** One contiguous run of tabs in the target order, with the group it must end up in. */
export interface SortBlock {
  tabIds: number[];
  group: { title: string; color: string } | null;
}

export interface WindowSortPlan {
  pinnedCount: number;
  /** Pinned ids first, then every block, in order. */
  targetIds: number[];
  blocks: SortBlock[];
  strays: number;
  /** Chrome groups titled `Synced` (case/space insensitive): the backend's synthetic bucket. */
  syncedGroupIds: number[];
}

/** The backend files a tab with no Chrome group title into a group named this. */
export const SYNCED_GROUP_NAME = 'Synced';

/**
 * Turns "what the session stores" plus "what the window has" into the flat order the window must
 * end up in (WS1-WS5). Pure: the caller owns Chrome and the backend.
 */
export function planWindowSort({
  session,
  tabs,
  groups,
}: {
  session: BackendSession;
  tabs: SortTab[];
  groups: SortGroup[];
}): WindowSortPlan {
  const ordered = [...tabs].sort((a, b) => a.index - b.index);
  const pinned = ordered.filter((t) => t.pinned);
  const pool = ordered.filter((t) => !t.pinned);
  const used = new Set<number>();

  const sessionBlocks: SortBlock[] = [];
  for (const group of session.groups) {
    const tabIds: number[] = [];
    for (const stored of group.tabs) {
      const hit = pool.find((t) => !used.has(t.id) && t.url === stored.url);
      if (!hit) continue;
      used.add(hit.id);
      tabIds.push(hit.id);
    }
    if (!tabIds.length) continue;
    sessionBlocks.push({
      tabIds,
      group: { title: group.name, color: CHROME_GROUP_COLORS[groupColorIndex(group.id)] },
    });
  }

  // Stray groups follow the session blocks in the order their first tab currently sits, so the
  // strip reads the same way before and after a sort for everything the session does not own.
  const strayGroups = [...groups].sort((a, b) => {
    const first = (id: number) =>
      pool.find((t) => t.groupId === id && !used.has(t.id))?.index ?? -1;
    return first(a.id) - first(b.id);
  });
  const strayBlocks: SortBlock[] = [];
  for (const group of strayGroups) {
    const tabIds = pool
      .filter((t) => t.groupId === group.id && !used.has(t.id))
      .map((t) => t.id);
    if (!tabIds.length) continue;
    tabIds.forEach((id) => used.add(id));
    strayBlocks.push({ tabIds, group: { title: group.title, color: group.color } });
  }
  const loose = pool
    .filter((t) => t.groupId === TAB_GROUP_ID_NONE && !used.has(t.id))
    .map((t) => t.id);
  loose.forEach((id) => used.add(id));
  if (loose.length) strayBlocks.push({ tabIds: loose, group: null });

  const blocks = [...sessionBlocks, ...strayBlocks];
  const syncedGroupIds = groups
    .filter((g) => g.title.trim().toLowerCase() === SYNCED_GROUP_NAME.toLowerCase())
    .map((g) => g.id);
  return {
    pinnedCount: pinned.length,
    targetIds: [...pinned.map((t) => t.id), ...blocks.flatMap((b) => b.tabIds)],
    blocks,
    strays: strayBlocks.reduce((n, b) => n + b.tabIds.length, 0),
    syncedGroupIds,
  };
}
/** Everything `applyWindowSort` needs from Chrome; the handler supplies the real calls. */
export interface WindowSortAdapter {
  queryTabs(windowId: number): Promise<SortTab[]>;
  move(windowId: number, tabIds: number[], index: number): Promise<void>;
  group(windowId: number, tabIds: number[]): Promise<number>;
  /** Adds tabs to an existing group (no group is created); used to repair a broken membership. */
  groupInto(groupId: number, tabIds: number[]): Promise<void>;
  updateGroup(groupId: number, opts: { title: string; color: string }): Promise<void>;
  ungroup(tabIds: number[]): Promise<void>;
}

/** `native` mirrors the session's groups; `flat` only orders and drops the synthetic Synced one. */
export type WindowSortStyle = 'native' | 'flat';

export interface WindowSortResult {
  moved: number;
  grouped: number;
  strays: number;
}

export async function applyWindowSort(
  adapter: WindowSortAdapter,
  windowId: number,
  plan: WindowSortPlan,
  style: WindowSortStyle = 'native',
): Promise<WindowSortResult> {
  const unpinned = plan.targetIds.slice(plan.pinnedCount);
  const before = await adapter.queryTabs(windowId);
  const current = before
    .filter((t) => !t.pinned)
    .sort((a, b) => a.index - b.index)
    .map((t) => t.id);
  const ordered = current.length === unpinned.length && current.every((id, i) => id === unpinned[i]);

  if (!ordered && unpinned.length) await adapter.move(windowId, plan.targetIds, plan.pinnedCount);
  const after = ordered ? before : await adapter.queryTabs(windowId);

  if (style === 'flat') {
    // Flat means "one ordered strip": keep whatever real groups the user has, but the
    // backend's Synced bucket is not a group anyone chose, so its tabs are let loose. A batch
    // move can silently ungroup tabs (measured on Edge 156), so a real block whose membership
    // broke is put back into the group its surviving members still hold - never into a new one.
    const synced = new Set(plan.syncedGroupIds);
    const groupIdOf = new Map(after.map((t) => [t.id, t.groupId]));
    for (const block of plan.blocks) {
      if (!block.group) continue;
      const live = block.tabIds.filter((id) => groupIdOf.get(id) !== TAB_GROUP_ID_NONE);
      const candidates = live
        .map((id) => groupIdOf.get(id) as number)
        .filter((g) => !synced.has(g) && g !== TAB_GROUP_ID_NONE);
      if (!candidates.length) continue;
      const counts = new Map<number, number>();
      for (const g of candidates) counts.set(g, (counts.get(g) ?? 0) + 1);
      const [keep] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      const missing = block.tabIds.filter((id) => groupIdOf.get(id) !== keep);
      if (missing.length) await adapter.groupInto(keep, missing);
    }
    const ids = after.filter((t) => !t.pinned && synced.has(t.groupId)).map((t) => t.id);
    if (ids.length) await adapter.ungroup(ids);
    return { moved: unpinned.length, grouped: 0, strays: plan.strays };
  }

  const groupIdOf = new Map(after.map((t) => [t.id, t.groupId]));

  let grouped = 0;
  for (const block of plan.blocks) {
    if (!block.group) continue;
    const ids = block.tabIds;
    const memberOf = ids.map((id) => groupIdOf.get(id) ?? TAB_GROUP_ID_NONE);
    const only = memberOf[0];
    const sameGroup = memberOf.every((g) => g === only);
    const members = after.filter((t) => t.groupId === only).map((t) => t.id);
    const intact =
      sameGroup &&
      only !== TAB_GROUP_ID_NONE &&
      members.length === ids.length &&
      members.every((id) => ids.includes(id));
    const groupId = intact ? only : await adapter.group(windowId, ids);
    await adapter.updateGroup(groupId, block.group);
    grouped += 1;
  }

  return { moved: unpinned.length, grouped, strays: plan.strays };
}

/** Ids of every tab currently inside a Chrome group; empty for an already-flat window. */
export function planUngroup(tabs: SortTab[]): number[] {
  return tabs.filter((t) => t.groupId !== TAB_GROUP_ID_NONE).map((t) => t.id);
}

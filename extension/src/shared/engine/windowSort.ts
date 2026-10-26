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
}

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
  return {
    pinnedCount: pinned.length,
    targetIds: [...pinned.map((t) => t.id), ...blocks.flatMap((b) => b.tabIds)],
    blocks,
    strays: strayBlocks.reduce((n, b) => n + b.tabIds.length, 0),
  };
}

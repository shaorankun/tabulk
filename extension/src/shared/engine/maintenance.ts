import type { BackendGroup, BackendTab } from '../types';
import { normaliseUrl } from './normaliseUrl';

export const TAB_GROUP_ID_NONE = -1;

export interface LiveTab {
  id: number;
  url: string;
  title: string;
  active: boolean;
  lastAccessed?: number;
  groupId: number;
  windowId: number;
}

/** chrome.tabs.Tab-shaped input: this engine never imports chrome itself. */
interface RawTab {
  id?: number;
  url?: string;
  title?: string;
  active?: boolean;
  lastAccessed?: number;
  groupId?: number;
  windowId?: number;
}

export function toLiveTab(raw: RawTab): LiveTab | null {
  if (typeof raw.id !== 'number' || !raw.url) return null;
  return {
    id: raw.id,
    url: raw.url,
    title: raw.title ?? raw.url,
    active: raw.active ?? false,
    lastAccessed: raw.lastAccessed,
    groupId: raw.groupId ?? TAB_GROUP_ID_NONE,
    windowId: raw.windowId ?? -1,
  };
}

/** M3: active first (a click must never close the tab the user is looking at), then
 * lastAccessed; ties fall to the first copy in input order. */
export function pickKeeper(copies: LiveTab[]): LiveTab {
  let best = copies[0];
  for (const c of copies.slice(1)) {
    if (c.active !== best.active) {
      if (c.active) best = c;
      continue;
    }
    if ((c.lastAccessed ?? 0) > (best.lastAccessed ?? 0)) best = c;
  }
  return best;
}

export interface LiveDuplicateCluster {
  url: string;
  keep: LiveTab;
  close: LiveTab[];
}

/** Exact raw URL, no filtering (M5); Map order = first appearance in the window. */
export function clusterLiveDuplicates(live: LiveTab[]): LiveDuplicateCluster[] {
  const byUrl = new Map<string, LiveTab[]>();
  for (const tab of live) {
    if (!tab.url) continue;
    const bucket = byUrl.get(tab.url);
    if (bucket) bucket.push(tab);
    else byUrl.set(tab.url, [tab]);
  }
  const out: LiveDuplicateCluster[] = [];
  for (const [url, tabs] of byUrl) {
    if (tabs.length < 2) continue;
    const keep = pickKeeper(tabs);
    out.push({ url, keep, close: tabs.filter((t) => t.id !== keep.id) });
  }
  return out;
}

export const ARCHIVED_GROUP_TITLE = 'Archived';

export interface ArchivePlan {
  /** Rows with at least one ungrouped live copy - the ones the sweep may move. */
  archive: { row: BackendTab; tabs: LiveTab[] }[];
  /** Rows that stay in the panel's stale list (ghost, user-grouped, or disabled). */
  listed: BackendTab[];
}

/**
 * Decide what the sweep may do with each stale row (M2). The caller resolves group titles
 * first; a title it could not resolve fails safe - the row is listed, never archived.
 * Decision order per row: disabled -> all listed; no live copy -> ghost listed; any
 * ungrouped copy -> those copies are archived and the row leaves the list; every copy in
 * a group titled Archived -> handled, the row leaves the list; otherwise -> listed.
 */
export function planStaleArchive(
  staleRows: BackendTab[],
  liveTabs: LiveTab[],
  groupTitleById: Map<number, string | undefined>,
  enabled: boolean,
): ArchivePlan {
  const archive: ArchivePlan['archive'] = [];
  const listed: BackendTab[] = [];
  if (!enabled) return { archive, listed: [...staleRows] };

  const liveByUrl = new Map<string, LiveTab[]>();
  for (const t of liveTabs) {
    const bucket = liveByUrl.get(t.url);
    if (bucket) bucket.push(t);
    else liveByUrl.set(t.url, [t]);
  }

  for (const row of staleRows) {
    const copies = liveByUrl.get(row.url) ?? [];
    if (copies.length === 0) {
      listed.push(row);
      continue;
    }
    const ungrouped = copies.filter((t) => t.groupId === TAB_GROUP_ID_NONE);
    if (ungrouped.length > 0) {
      archive.push({ row, tabs: ungrouped });
      continue;
    }
    const allArchived = copies.every(
      (t) => groupTitleById.get(t.groupId) === ARCHIVED_GROUP_TITLE,
    );
    if (allArchived) continue;
    listed.push(row);
  }
  return { archive, listed };
}

export interface DuplicateCluster {
  /** The normalised URL shared by all tabs in this cluster. */
  normalisedUrl: string;
  /** The tab to keep — the most recently accessed. */
  keep: BackendTab;
  /** The tabs to offer for removal, sorted by lastAccessedAt desc. */
  duplicates: BackendTab[];
}

export interface MaintenanceReport {
  duplicates: DuplicateCluster[];
  /**
   * Set by the sweep: `live` = the session window holds a copy of this url;
   * `archivable` = at least one copy sits outside the `Archived` group;
   * `archived` = every open copy already sits in the `Archived` group.
   */
  staleTabs: (BackendTab & {
    live?: boolean;
    archivable?: boolean;
    archived?: boolean;
  })[];
  staleThresholdDays: number;
  generatedAt: number;
  /** Filled by the sweep from the currently open tabs; [] at the row level (M6). */
  liveDuplicates: LiveDuplicateCluster[];
}

function accessTime(tab: BackendTab): number {
  return tab.lastAccessedAt ? new Date(tab.lastAccessedAt).getTime() : 0;
}

export function runMaintenance(
  groups: BackendGroup[],
  staleThresholdDays: number,
  now: number = Date.now(),
): MaintenanceReport {
  const allTabs = groups.flatMap((g) => g.tabs);

  // --- Duplicates ---
  const byNorm = new Map<string, BackendTab[]>();
  for (const t of allTabs) {
    const key = normaliseUrl(t.url);
    const arr = byNorm.get(key);
    if (arr) arr.push(t);
    else byNorm.set(key, [t]);
  }

  const duplicates: DuplicateCluster[] = [];
  for (const [normalisedUrl, tabs] of byNorm) {
    if (tabs.length < 2) continue;
    // Sort by lastAccessedAt descending; the first is the keep
    tabs.sort((a, b) => accessTime(b) - accessTime(a));
    duplicates.push({
      normalisedUrl,
      keep: tabs[0],
      duplicates: tabs.slice(1),
    });
  }

  // --- Stale ---
  const staleTabs: BackendTab[] = [];
  if (staleThresholdDays !== -1) {
    const cutoff = now - staleThresholdDays * 86_400_000;
    for (const t of allTabs) {
      if (!t.lastAccessedAt) continue; // null = unknown, not old
      if (new Date(t.lastAccessedAt).getTime() < cutoff) {
        staleTabs.push(t);
      }
    }
    // Sort stale by access time ascending (oldest first)
    staleTabs.sort((a, b) => accessTime(a) - accessTime(b));
  }

  return { duplicates, staleTabs, staleThresholdDays, generatedAt: now, liveDuplicates: [] };
}

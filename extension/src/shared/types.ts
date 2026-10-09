export interface CapturedTab {
  title: string;
  url: string;
  favIconUrl?: string;
  /** Title of the Chrome tab group this tab was in, absent when ungrouped. */
  groupTitle?: string;
  /** ISO time the tab was last accessed (chrome.tabs.Tab.lastAccessed), absent when unknown. */
  lastAccessedAt?: string;
}

export interface BackendTab {
  id: string;
  title: string;
  url: string;
  favIconUrl?: string;
  groupId: string;
  // JSON null, not omitted: Prisma's nullable column serialises to null.
  lastAccessedAt?: string | null;
  accessCount?: number;
}

/** One row of /search. sessionId/sessionName are always present (even scoped search returns them). */
export interface SearchHit {
  id: string;
  title: string;
  url: string;
  sessionId: string;
  sessionName: string;
  distance?: number;
}

export interface BackendGroup {
  id: string;
  name: string;
  tabs: BackendTab[];
}

export interface BackendSession {
  id: string;
  name: string;
  updatedAt: number;
  groups: BackendGroup[];
}

export interface Settings {
  captureMode: 'auto' | 'manual';
  restoreStyle: 'native' | 'flat';
  snapshotIntervalSec: number;
  apiBaseUrl: string;
  onboardingDone: boolean;
  theme: 'light' | 'dark' | 'system';
  lang: 'vi' | 'en';
  staleThresholdDays: 7 | 14 | 30 | 60 | -1;
  /** Move stale tabs into a Chrome group 'Archived' during the sweep (M4). Default on. */
  autoArchiveStale: boolean;
}

export interface WindowBinding {
  windowId: number;
  sessionId: string | null;
  dirty: boolean;
  lastSyncAt: number | null;
}

export interface SyncBufferItem {
  sessionId: string;
  tabs: CapturedTab[];
  queuedAt: number;
}

export interface RestoreGroupPlan {
  backendGroupId: string;
  name: string;
  colorIndex: number;
  urls: string[];
  titles: string[];
}

export interface RestoreCursor {
  sessionId: string;
  style: 'native' | 'flat';
  windowId: number;
  groups: RestoreGroupPlan[];
  tabCursor: number;
  total: number;
  status: 'running' | 'done' | 'cancelled';
}

/** One row of `GET /operations` (Phase 1 undo log). */
export interface OperationRecord {
  id: string;
  kind: 'tab-delete' | 'split' | 'undo';
  payload: unknown;
  undone: boolean;
  undoneAt: string | null;
  createdAt: string;
}

/** The inverse of the last Chrome-only mutation (P5 Phase 2 round B). One slot, last action wins. */
export interface ClientUndoRecord {
  kind: 'restore' | 'close-to-save' | 'dedupe-close' | 'stale-archive';
  /** 'restore' / 'stale-archive': the Chrome tab ids to close / ungroup. */
  tabIds: number[];
  /** 'close-to-save' / 'dedupe-close': the tabs to reopen, in that window. */
  tabs: { url: string; windowId: number }[];
  createdAt: number;
}

export type ClientActionKind = 'restore' | 'close-to-save' | 'dedupe-close' | 'stale-archive';

/** One reversible Chrome-only mutation (P5 Phase 2 round C). */
export interface ClientHistoryEntry {
  /** Stable id, unique per entry; used to patch tabIds in place after a redo. */
  id: string;
  kind: ClientActionKind;
  /** Current live Chrome tab ids: 'restore' / 'stale-archive' close / ungroup them, the close
   *  kinds re-close them on redo. Rewritten after a redo that recreates the tabs. */
  tabIds: number[];
  /** The tabs involved, always populated so a redo can recreate them. */
  tabs: { url: string; windowId: number }[];
  createdAt: number;
}

/** The client-side redo stack (P5 Phase 2 round C). */
export interface ClientHistory {
  /** entries[0..cursor) are applied; entries[cursor..) are undone (available to redo). */
  entries: ClientHistoryEntry[];
  cursor: number;
}
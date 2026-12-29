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
  /** Dense within its group; optional because a session stored by an older build lacks it. */
  position?: number;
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

export type ServerStatus = 'local' | 'checking' | 'waking' | 'online' | 'offline';

export interface Settings {
  captureMode: 'auto' | 'manual';
  restoreStyle: 'native' | 'flat';
  snapshotIntervalSec: number;
  apiBaseUrl: string;
  storageMode: 'remote' | 'local';
  onboardingDone: boolean;
  theme: 'light' | 'dark' | 'system';
  lang: 'vi' | 'en';
  staleThresholdDays: 7 | 14 | 30 | 60 | -1;
  /** Move stale tabs into a Chrome group 'Archived' during the sweep (M4). Default on. */
  autoArchiveStale: boolean;
  /** Put tabs after the first ten to sleep while a session loads (LS2). Default on. */
  suspendBackgroundTabs: boolean;
}

export interface WindowBinding {
  windowId: number;
  sessionId: string | null;
  dirty: boolean;
  lastSyncAt: number | null;
  /** http(s) urls observed open in this bound window since the load (W1/W5). */
  observedUrls?: string[];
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
  kind: 'tab-delete' | 'split' | 'group-delete' | 'session-delete' | 'undo';
  payload: unknown;
  undone: boolean;
  undoneAt: string | null;
  createdAt: string;
}

/** The Chrome-only mutations that have a client-side inverse (P5 Phase 2 round C). */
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
  /** The loaded session this mutation belongs to; absent on pre-workspace entries (W11). */
  sessionId?: string;
}

/** The client-side redo stack (P5 Phase 2 round C). */
export interface ClientHistory {
  /** entries[0..cursor) are applied; entries[cursor..) are undone (available to redo). */
  entries: ClientHistoryEntry[];
  cursor: number;
}

/** A live Chrome tab reduced to what a durable-history resolution needs (P5f-D2). */
export interface TabIdentity {
  id: number;
  url: string;
  windowId: number;
}

/** The `CLIENT_HISTORY_LIST` view: repaired entries plus each entry's match count (P5f-D4). */
export interface ClientHistoryListResult {
  entries: ClientHistoryEntry[];
  cursor: number;
  found: Record<string, number>;
  /** Entry id -> true when the entry belongs to a session that is not loaded in any window. */
  needsLoad: Record<string, boolean>;
}
export type SavingsKind = 'close' | 'suspend' | 'reopen';

/** One queued or stored RAM-savings event. `occurredAt` is epoch ms on the wire queue. */
export interface SavingsEvent {
  id: string;
  kind: SavingsKind;
  url: string;
  domain: string;
  mb: number;
  occurredAt: number;
}

export interface SavingsDaily {
  date: string;
  savedMb: number;
  closedMb: number;
  suspendedMb: number;
  closed: number;
  suspended: number;
  reversed: number;
}

export interface SavingsDomain {
  domain: string;
  savedMb: number;
  tabs: number;
}

export interface SavingsSummary {
  totalMb: number;
  todayMb: number;
  last7Mb: number;
  firstEventAt: string | null;
  daily: SavingsDaily[];
  topDomains: SavingsDomain[];
}
import type { ServerStatus, Settings, WindowBinding } from './types';

export type UiToSw =
  | { type: 'CAPTURE_NOW'; windowId?: number }
  | { type: 'RESTORE'; sessionId: string; mode: 'missing' | 'all'; groupId?: string }
  | { type: 'RESTORE_TABS'; sessionId: string; urls: string[] }
  | { type: 'RESTORE_CANCEL' }
  // `sessionId` is ignored (kept optional only until the UI drops it): the sender window's
  // binding decides which session is saved (W13).
  | { type: 'CLOSE_TO_SAVE'; sessionId?: string; groupId?: string }
  | { type: 'SYNC_FLUSH' }
  | { type: 'AUTH_LOGIN'; email: string; password: string }
  | { type: 'AUTH_REGISTER'; email: string; password: string }
  | { type: 'AUTH_LOGOUT' }
  | { type: 'GET_STATE' }
  | { type: 'GET_SESSION'; sessionId: string }
  | { type: 'SET_SETTING'; key: keyof Settings; value: Settings[keyof Settings] }
  | { type: 'SESSION_CREATE'; name: string }
  | { type: 'SESSION_DELETE'; id: string }
  | { type: 'SESSION_RENAME'; id: string; name: string }
  | { type: 'GROUP_CREATE'; sessionId: string; name: string }
  | { type: 'GROUP_RENAME'; id: string; name: string }
  | { type: 'GROUP_DELETE'; id: string; sessionId?: string; urls?: string[] }
  // `url`/`sessionId` are what let the background close the open copy too (W18): a row deleted
  // while its tab is open would otherwise be re-captured by the next sync.
  | { type: 'TAB_DELETE'; id: string; sessionId?: string; url?: string }
  | { type: 'TAB_MOVE'; id: string; groupId: string; position?: number }
  | { type: 'GROUP_ORDER'; groupId: string; tabIds: string[] }
  // Whole-session transfer (IE1/IE8): the worker owns the token and the client-side state.
  | { type: 'EXPORT_SESSION'; id: string }
  | { type: 'IMPORT_SESSION'; text: string }
  | { type: 'TAB_KEEP'; url: string; keep: boolean; sessionId: string }
  | { type: 'TAB_CLOSE_KEEP'; url: string; sessionId: string }
  // Maintenance's live-duplicate block: close every extra copy of one exact url, keep the
  // M3 keeper. Url, not id - same rationale as ACTIVATE_TAB, and TAB_CLOSE_KEEP already
  // matches live tabs by url.
  | { type: 'TAB_CLOSE_DUPES'; url: string; sessionId: string }
  // Manual stale-archive from the maintenance panel: move the open copies of these urls into
  // the session window's `Archived` group. The rows stay in the session - archive is not
  // delete (W18).
  | { type: 'ARCHIVE_STALE'; sessionId: string; urls: string[] }
  // Sent by URL, not by tab id: the id in the backend is a database id, not the one Chrome
  // assigned, so there is nothing to send but the url. The background matches it against the
  // live tabs and activates the winner.
  | { type: 'ACTIVATE_TAB'; url: string; sessionId: string }
  | { type: 'GROUP_SPLIT'; sessionId: string; groupId: string }
  | { type: 'SEARCH'; q: string; sessionId?: string; since?: string; until?: string }
  | { type: 'OPERATIONS_LIST'; limit?: number }
  | { type: 'OPERATION_UNDO'; id: string }
  | { type: 'CLIENT_UNDO' }
  | { type: 'CLIENT_HISTORY_LIST' }
  | { type: 'CLIENT_HISTORY_STEP'; direction: 'undo' | 'redo' }
  | { type: 'FOCUS_WINDOW'; windowId: number }
  | { type: 'LOAD_PREVIEW'; sessionId: string }
  | { type: 'LOAD_SESSION'; sessionId: string; strays: 'new' | 'merge' | 'discard' }
  // Sorts the open tabs of the session's bound window to the stored order (WS1-WS11). Refused
  // rather than loaded when the session is dormant.
  | { type: 'SORT_SESSION'; sessionId: string }
  // Flattens or rebuilds the Chrome groups of the session's bound window; never loads it.
  | { type: 'SET_WINDOW_GROUPING'; sessionId: string; mode: 'group' | 'ungroup' }
  // Savings dashboard: flush the local estimate queue, then read the backend summary.
  | { type: 'FLUSH_SAVINGS' }
  | { type: 'GET_SAVINGS'; days: number; tzOffsetMinutes: number }
  // Saves the sender window as a brand-new session and binds it (migration path for a window
  // that has never been loaded). The popup has no sender.tab, so the worker resolves the window
  // with chrome.windows.getCurrent().
  | { type: 'SESSION_SAVE_WINDOW' }
  | { type: 'CHECK_SERVER' }
  | { type: 'OPEN_MANAGER' };

/** What loading `sessionId` into the sender window would do (W3). */
export interface LoadPreview {
  targetName: string;
  close: number;
  open: number;
  strays: number;
  targetEmpty: boolean;
  alreadyLoaded: boolean;
  loadedInWindowId?: number;
}

export type SwResponse<T = unknown> =
  | { ok: true; data?: T }
  | { ok: false; error: string };

export interface SessionMeta {
  id: string;
  name: string;
  updatedAt: number;
  tabCount: number;
  groupCount: number;
}

export interface StatePayload {
  settings: Settings;
  bindings: WindowBinding[];
  /** Loaded session id -> the http(s) urls open in its bound window. */
  openUrlsBySession: Record<string, string[]>;
  keepBySession: Record<string, string[]>;
  tokenPresent: boolean;
  storageMode?: 'remote' | 'local';
  authRequired?: boolean;
  serverStatus?: ServerStatus;
  dirty: boolean;
  sessions: SessionMeta[];
  currentWindowId: number;
  groupCount: number;
}
import type { ClientActionKind, ClientHistory, ClientHistoryEntry, TabIdentity } from '../types';
import type { Direction } from './clientUndo';

export const CLIENT_HISTORY_MAX = 20;

/** A fresh id. crypto.randomUUID is not guaranteed in every test environment. */
export function newClientEntryId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Appends a new action: drops the redo tail at the cursor, appends, keeps the last MAX (P5d-D1/D6). */
export function pushClientEntry(history: ClientHistory, entry: ClientHistoryEntry): ClientHistory {
  const entries = [...history.entries.slice(0, history.cursor), entry].slice(-CLIENT_HISTORY_MAX);
  return { entries, cursor: entries.length };
}

/** Returns the entry one step in the direction and the history with the cursor moved. */
export function stepClientHistory(
  history: ClientHistory,
  direction: Direction,
): { entry: ClientHistoryEntry | null; next: ClientHistory } {
  if (direction === 'undo') {
    if (history.cursor <= 0) return { entry: null, next: history };
    return { entry: history.entries[history.cursor - 1], next: { ...history, cursor: history.cursor - 1 } };
  }
  if (history.cursor >= history.entries.length) return { entry: null, next: history };
  return { entry: history.entries[history.cursor], next: { ...history, cursor: history.cursor + 1 } };
}

/** Swaps one entry in place by id, used to rewrite tabIds after a tab-creating step (Review Focus 1). */
export function replaceClientEntry(history: ClientHistory, entry: ClientHistoryEntry): ClientHistory {
  return { ...history, entries: history.entries.map((x) => (x.id === entry.id ? entry : x)) };
}

/**
 * Whether a direction acts on live tab ids. `restore` opens forward / closes on undo;
 * `stale-archive` groups and ungroups by id; the two close kinds reopen by url on undo and
 * re-close by id on redo (P5f-D3).
 */
export function needsLiveIds(kind: ClientActionKind, direction: Direction): boolean {
  if (kind === 'restore') return direction === 'undo';
  if (kind === 'stale-archive') return true;
  return direction === 'redo';
}

/**
 * Re-validates an entry's stored ids against the live tabs. A stored id is kept only when a live
 * tab has the same id AND url (id reuse across a restart is refused); otherwise the tab is matched
 * by url; otherwise it is left untouched (P5f-D2). Never persists anything (P5f-D7).
 */
export function resolveEntryTabs(
  entry: ClientHistoryEntry,
  liveTabs: TabIdentity[],
): { entry: ClientHistoryEntry; found: number } {
  const used = new Set<number>();
  const tabIds: number[] = [];
  let found = 0;
  const tabs = entry.tabs.map((t, i) => {
    const storedId = entry.tabIds[i];
    const pair =
      storedId !== undefined
        ? liveTabs.find((lt) => !used.has(lt.id) && lt.id === storedId && lt.url === t.url)
        : undefined;
    const match = pair ?? liveTabs.find((lt) => !used.has(lt.id) && lt.url === t.url);
    if (match) {
      used.add(match.id);
      found++;
      tabIds.push(match.id);
      return { url: t.url, windowId: match.windowId };
    }
    // -1 is a placeholder for a missing stored id; an id direction never acts on such a tab
    // (found stays below tabs.length), so the placeholder is never handed to Chrome.
    tabIds.push(storedId ?? -1);
    return { url: t.url, windowId: t.windowId };
  });
  return { entry: { ...entry, tabIds, tabs }, found };
}

/** P5f-D3: a row is actionable iff the direction is url-based or every tab resolved. */
export function canStep(entry: ClientHistoryEntry, direction: Direction, found: number): boolean {
  if (!needsLiveIds(entry.kind, direction)) return true;
  // A malformed entry has no `tabs` and its resolution catch path sets `found = 0`, so an id
  // direction must require a positive, complete match - never `0 === 0` (P5f-D5).
  const n = entry.tabs?.length ?? 0;
  return n > 0 && found === n;
}

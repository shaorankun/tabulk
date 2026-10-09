import type { ClientHistory, ClientHistoryEntry } from '../types';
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

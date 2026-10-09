import type { ClientHistoryEntry, ClientUndoRecord } from '../types';

/** The Chrome operations an entry needs, injected so the engine stays pure. */
export interface ChromeUndoAdapter {
  remove(ids: number[]): Promise<void>;
  /** Returns the created tab id, or null when Chrome gave none. */
  create(opts: { windowId: number; url: string }): Promise<number | null>;
  ungroup(ids: number[]): Promise<void>;
  group(ids: number[], windowId: number): Promise<void>;
}

export type Direction = 'undo' | 'redo';

/**
 * Applies one history entry in the given direction. 'restore' / 'stale-archive' are applied
 * forward on redo and reversed on undo; the two close kinds are the opposite. Returns the ids
 * of any tabs it created, so the caller can rewrite entry.tabIds (Review Focus 1).
 */
export async function applyClientAction(
  adapter: ChromeUndoAdapter,
  entry: ClientHistoryEntry,
  direction: Direction,
): Promise<{ createdIds: number[] }> {
  const createdIds: number[] = [];
  const reopen = async () => {
    for (const t of entry.tabs) {
      const id = await adapter.create({ windowId: t.windowId, url: t.url });
      if (typeof id === 'number') createdIds.push(id);
    }
  };
  const closeStored = async () => {
    if (entry.tabIds.length) await adapter.remove(entry.tabIds);
  };
  const ungroupStored = async () => {
    if (entry.tabIds.length) await adapter.ungroup(entry.tabIds);
  };
  const regroupStored = async () => {
    const byWindow = new Map<number, number[]>();
    entry.tabIds.forEach((id, i) => {
      const windowId = entry.tabs[i]?.windowId ?? 0;
      const ids = byWindow.get(windowId);
      if (ids) ids.push(id);
      else byWindow.set(windowId, [id]);
    });
    for (const [windowId, ids] of byWindow) await adapter.group(ids, windowId);
  };

  if (entry.kind === 'restore') {
    if (direction === 'undo') await closeStored();
    else await reopen();
  } else if (entry.kind === 'stale-archive') {
    if (direction === 'undo') await ungroupStored();
    else await regroupStored();
  } else {
    // close-to-save / dedupe-close: undo reopens, redo closes again.
    if (direction === 'undo') await reopen();
    else await closeStored();
  }
  return { createdIds };
}

/** Round B entry point, kept until the round C handler replaces it (Task 6). */
export async function applyClientUndo(
  adapter: ChromeUndoAdapter,
  record: ClientUndoRecord,
): Promise<void> {
  await applyClientAction(adapter, { id: '', ...record }, 'undo');
}

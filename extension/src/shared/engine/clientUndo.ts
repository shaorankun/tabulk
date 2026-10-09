import type { ClientUndoRecord } from '../types';

/** The three Chrome operations an inverse needs, injected so the engine stays pure. */
export interface ChromeUndoAdapter {
  remove(ids: number[]): Promise<void>;
  create(opts: { windowId: number; url: string }): Promise<void>;
  ungroup(ids: number[]): Promise<void>;
}

export async function applyClientUndo(
  adapter: ChromeUndoAdapter,
  record: ClientUndoRecord,
): Promise<void> {
  if (record.kind === 'restore') {
    if (record.tabIds.length) await adapter.remove(record.tabIds);
    return;
  }
  if (record.kind === 'stale-archive') {
    if (record.tabIds.length) await adapter.ungroup(record.tabIds);
    return;
  }
  // close-to-save / dedupe-close: reopen the closed copies.
  for (const t of record.tabs) {
    await adapter.create({ windowId: t.windowId, url: t.url });
  }
}

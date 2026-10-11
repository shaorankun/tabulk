import {
  CLIENT_HISTORY_MAX,
  newClientEntryId,
  pushClientEntry,
  stepClientHistory,
  replaceClientEntry,
  needsLiveIds,
  resolveEntryTabs,
  canStep,
} from './clientHistory';
import type { ClientHistory, ClientHistoryEntry, TabIdentity } from '../types';

const e = (id: string): ClientHistoryEntry => ({
  id, kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 0,
});

test('push appends and moves the cursor to the end', () => {
  const h = pushClientEntry({ entries: [], cursor: 0 }, e('a'));
  expect(h.entries.map((x) => x.id)).toEqual(['a']);
  expect(h.cursor).toBe(1);
});

test('push after an undo drops the redo tail (Review Focus 2)', () => {
  const h: ClientHistory = { entries: [e('a'), e('b')], cursor: 1 };
  const next = pushClientEntry(h, e('c'));
  expect(next.entries.map((x) => x.id)).toEqual(['a', 'c']);
  expect(next.cursor).toBe(2);
});

test('push clamps to the last CLIENT_HISTORY_MAX entries', () => {
  let h: ClientHistory = { entries: [], cursor: 0 };
  for (let i = 0; i < CLIENT_HISTORY_MAX + 3; i++) h = pushClientEntry(h, e(`e${i}`));
  expect(h.entries).toHaveLength(CLIENT_HISTORY_MAX);
  expect(h.entries[0].id).toBe('e3');
  expect(h.cursor).toBe(CLIENT_HISTORY_MAX);
});

test('step undo returns the cursor-1 entry and moves the cursor back', () => {
  const { entry, next } = stepClientHistory({ entries: [e('a'), e('b')], cursor: 2 }, 'undo');
  expect(entry?.id).toBe('b');
  expect(next.cursor).toBe(1);
});

test('step redo returns the cursor entry and moves the cursor forward', () => {
  const { entry, next } = stepClientHistory({ entries: [e('a'), e('b')], cursor: 1 }, 'redo');
  expect(entry?.id).toBe('b');
  expect(next.cursor).toBe(2);
});

test('step at a boundary is a no-op (Review Focus 3)', () => {
  const atStart = stepClientHistory({ entries: [e('a')], cursor: 0 }, 'undo');
  expect(atStart.entry).toBeNull();
  expect(atStart.next.cursor).toBe(0);
  const atEnd = stepClientHistory({ entries: [e('a')], cursor: 1 }, 'redo');
  expect(atEnd.entry).toBeNull();
  expect(atEnd.next.cursor).toBe(1);
});

test('replaceClientEntry swaps one entry in place by id', () => {
  const h: ClientHistory = { entries: [e('a'), e('b')], cursor: 2 };
  const next = replaceClientEntry(h, { ...e('a'), tabIds: [99] });
  expect(next.entries[0].tabIds).toEqual([99]);
  expect(next.entries[1].id).toBe('b');
  expect(next.cursor).toBe(2);
});

test('newClientEntryId is non-empty and unique enough', () => {
  expect(newClientEntryId()).not.toBe('');
  expect(newClientEntryId()).not.toBe(newClientEntryId());
});

const entry = (over: Partial<ClientHistoryEntry> = {}): ClientHistoryEntry => ({
  id: 'x',
  kind: 'restore',
  tabIds: [1],
  tabs: [{ url: 'https://a.com', windowId: 1 }],
  createdAt: 0,
  ...over,
});

test('needsLiveIds: only the id directions need live ids', () => {
  expect(needsLiveIds('restore', 'undo')).toBe(true);
  expect(needsLiveIds('restore', 'redo')).toBe(false);
  expect(needsLiveIds('close-to-save', 'undo')).toBe(false);
  expect(needsLiveIds('close-to-save', 'redo')).toBe(true);
  expect(needsLiveIds('dedupe-close', 'undo')).toBe(false);
  expect(needsLiveIds('dedupe-close', 'redo')).toBe(true);
  expect(needsLiveIds('stale-archive', 'undo')).toBe(true);
  expect(needsLiveIds('stale-archive', 'redo')).toBe(true);
});

test('resolveEntryTabs keeps a stored id when (id, url) match', () => {
  const live: TabIdentity[] = [{ id: 7, url: 'https://a.com', windowId: 3 }];
  const r = resolveEntryTabs(entry({ tabIds: [7] }), live);
  expect(r.found).toBe(1);
  expect(r.entry.tabIds).toEqual([7]);
  expect(r.entry.tabs).toEqual([{ url: 'https://a.com', windowId: 3 }]);
});

test('resolveEntryTabs repairs by url when the stored id is gone', () => {
  const live: TabIdentity[] = [{ id: 99, url: 'https://a.com', windowId: 4 }];
  const r = resolveEntryTabs(entry({ tabIds: [7] }), live);
  expect(r.found).toBe(1);
  expect(r.entry.tabIds).toEqual([99]);
  expect(r.entry.tabs).toEqual([{ url: 'https://a.com', windowId: 4 }]);
});

test('resolveEntryTabs refuses an id reused for a different url (Review Focus 1)', () => {
  const live: TabIdentity[] = [{ id: 7, url: 'https://other.com', windowId: 3 }];
  const r = resolveEntryTabs(entry({ tabIds: [7] }), live);
  expect(r.found).toBe(0);
  expect(r.entry.tabIds).toEqual([7]);
  expect(r.entry.tabs).toEqual([{ url: 'https://a.com', windowId: 1 }]);
});

test('resolveEntryTabs matches two recorded tabs to two distinct live tabs', () => {
  const live: TabIdentity[] = [
    { id: 5, url: 'https://a.com', windowId: 3 },
    { id: 6, url: 'https://a.com', windowId: 4 },
  ];
  const r = resolveEntryTabs(
    entry({ tabIds: [1, 2], tabs: [{ url: 'https://a.com', windowId: 1 }, { url: 'https://a.com', windowId: 2 }] }),
    live,
  );
  expect(r.found).toBe(2);
  expect(r.entry.tabIds).toEqual([5, 6]);
});

test('resolveEntryTabs leaves an unmatched tab untouched', () => {
  const r = resolveEntryTabs(entry({ tabIds: [7] }), []);
  expect(r.found).toBe(0);
  expect(r.entry.tabIds).toEqual([7]);
  expect(r.entry.tabs).toEqual([{ url: 'https://a.com', windowId: 1 }]);
});

test('canStep allows the url directions and gates the id directions (P5f-D3)', () => {
  expect(canStep(entry({ kind: 'restore' }), 'redo', 0)).toBe(true);
  expect(canStep(entry({ kind: 'restore' }), 'undo', 0)).toBe(false);
  expect(canStep(entry({ kind: 'restore' }), 'undo', 1)).toBe(true);
  expect(canStep(entry({ kind: 'dedupe-close' }), 'undo', 0)).toBe(true);
  expect(canStep(entry({ kind: 'stale-archive' }), 'redo', 0)).toBe(false);
  expect(canStep(entry({ kind: 'stale-archive' }), 'redo', 1)).toBe(true);
});

test('canStep refuses an id direction on a malformed entry (P5f-D5)', () => {
  // A malformed entry has no `tabs`, and every resolution catch path sets `found = 0`, so the
  // old `found === (entry.tabs?.length ?? 0)` form read `0 === 0` and allowed an id direction to
  // act on stale ids. An id direction must require a positive, complete match instead.
  const noTabs = entry({ tabs: undefined as any });
  expect(canStep(noTabs, 'undo', 0)).toBe(false); // id direction: refused
  expect(canStep(noTabs, 'redo', 0)).toBe(true); // url direction: still safe
  const emptyTabs = entry({ tabs: [] });
  expect(canStep(emptyTabs, 'undo', 0)).toBe(false);
  const malformedArchive = entry({ kind: 'stale-archive', tabs: undefined as any });
  expect(canStep(malformedArchive, 'undo', 0)).toBe(false);
  expect(canStep(malformedArchive, 'redo', 0)).toBe(false);
});

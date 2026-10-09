import {
  CLIENT_HISTORY_MAX,
  newClientEntryId,
  pushClientEntry,
  stepClientHistory,
  replaceClientEntry,
} from './clientHistory';
import type { ClientHistory, ClientHistoryEntry } from '../types';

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

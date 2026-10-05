import { mergeTabs } from './merge';

const existing = [
  { url: 'https://closed-but-saved.com', title: 'closed', favIconUrl: 'https://x/fav.ico' },
];
const incoming = [
  { title: 'closed', url: 'https://closed-but-saved.com', favIconUrl: 'https://x/fav.ico' }, // unchanged
  { title: 'new', url: 'https://brand-new.com' }, // new
];

test('an already-saved URL (a closed tab) is NOT deleted — it is only skipped when adding (Review Focus #1)', () => {
  const r = mergeTabs(existing, incoming);
  expect(r.toAdd.map((t) => t.url)).toEqual(['https://brand-new.com']);
  expect(r.toRefresh).toHaveLength(0);
  expect(r.duplicates).toBe(1);
  expect(r).not.toHaveProperty('remove');
  expect(r).not.toHaveProperty('deleted');
});

test('the same url with a changed title/favIconUrl goes to toRefresh without creating a duplicate', () => {
  const r = mergeTabs(existing, [
    { title: 'closed v2', url: 'https://closed-but-saved.com', favIconUrl: 'https://x/new.ico' },
  ]);
  expect(r.toAdd).toHaveLength(0);
  expect(r.toRefresh).toEqual([
    { url: 'https://closed-but-saved.com', title: 'closed v2', favIconUrl: 'https://x/new.ico' },
  ]);
  expect(r.duplicates).toBe(0);
});

test('dedupe within incoming: the same url twice gives 1 add and 1 duplicate', () => {
  const r = mergeTabs(
    [],
    [
      { title: 'a', url: 'https://x.com' },
      { title: 'a', url: 'https://x.com' },
    ],
  );
  expect(r.toAdd).toHaveLength(1);
  expect(r.duplicates).toBe(1);
  expect(r.toRefresh).toHaveLength(0);
});

test('all-new urls are all added with 0 duplicates', () => {
  const r = mergeTabs(
    [],
    [
      { title: 'a', url: 'https://x.com' },
      { title: 'b', url: 'https://y.com' },
    ],
  );
  expect(r.toAdd).toHaveLength(2);
  expect(r.duplicates).toBe(0);
});

test('a tab moved to another Chrome group is queued for a move even when nothing else changed', () => {
  const existing = [{ url: 'https://a.com', title: 'A', groupName: 'Old' }];
  const incoming = [{ title: 'A', url: 'https://a.com', groupTitle: 'New' }];
  const { toMove } = mergeTabs(existing, incoming);
  expect(toMove.map((t) => t.url)).toEqual(['https://a.com']);
});

test('a tab whose group did not change is not queued for a move', () => {
  const existing = [{ url: 'https://a.com', title: 'A', groupName: 'Research' }];
  const incoming = [{ title: 'A', url: 'https://a.com', groupTitle: 'Research' }];
  expect(mergeTabs(existing, incoming).toMove).toEqual([]);
});

test('a tab that became ungrouped in Chrome is not moved', () => {
  const existing = [{ url: 'https://a.com', title: 'A', groupName: 'Research' }];
  const incoming = [{ title: 'A', url: 'https://a.com' }];
  expect(mergeTabs(existing, incoming).toMove).toEqual([]);
});

test('toMove carries the new group title so the backend knows where to put it', () => {
  const existing = [{ url: 'https://a.com', title: 'A', groupName: 'Old' }];
  const incoming = [{ title: 'A', url: 'https://a.com', groupTitle: 'Docs' }];
  expect(mergeTabs(existing, incoming).toMove[0].groupTitle).toBe('Docs');
});

test('a new tab in a group is added, not moved', () => {
  const { toAdd, toMove } = mergeTabs([], [
    { title: 'A', url: 'https://a.com', groupTitle: 'Research' },
  ]);
  expect(toAdd.map((t) => t.url)).toEqual(['https://a.com']);
  expect(toMove).toEqual([]);
});

test('a tab that both moved and changed title is sent once, never in both buckets', () => {
  const existing = [{ url: 'https://a.com', title: 'Old title', groupName: 'Old' }];
  const incoming = [{ title: 'New title', url: 'https://a.com', groupTitle: 'Docs' }];
  const { toRefresh, toMove } = mergeTabs(existing, incoming);
  expect(toRefresh.map((t) => t.url)).toEqual(['https://a.com']);
  expect(toMove).toEqual([]);
});

test('a refreshed tab carries groupTitle so the backend moves it too', () => {
  const existing = [{ url: 'https://a.com', title: 'Old title', groupName: 'Old' }];
  const incoming = [{ title: 'New title', url: 'https://a.com', groupTitle: 'Docs' }];
  expect(mergeTabs(existing, incoming).toRefresh[0].groupTitle).toBe('Docs');
});

test('an ungrouped refresh does not carry a groupTitle key (keeps key absent)', () => {
  const existing = [{ url: 'https://a.com', title: 'Old title', groupName: 'Research' }];
  const incoming = [{ title: 'New title', url: 'https://a.com' }];
  const r = mergeTabs(existing, incoming);
  expect(r.toRefresh).toHaveLength(1);
  expect('groupTitle' in r.toRefresh[0]).toBe(false);
});
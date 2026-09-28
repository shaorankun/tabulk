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
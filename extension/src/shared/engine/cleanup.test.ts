import { planCleanup, GRACE_MS } from './cleanup';

const existing = [
  { id: 't-open', url: 'https://open.com' },
  { id: 't-new', url: 'https://new-closed.com' },
  { id: 't-old', url: 'https://old-closed.com' },
  { id: 't-keep', url: 'https://keep.com' },
];

const base = (over?: Partial<Parameters<typeof planCleanup>[0]>) =>
  planCleanup({
    existing,
    openUrls: ['https://open.com'],
    keepUrls: ['https://keep.com'],
    closedSince: {
      'https://old-closed.com': 1700000000000, // closed a long time ago
      'https://dead.com': 1699999999000, // stale — the URL is no longer in existing
    },
    observedUrls: existing.map((t) => t.url),
    now: 1700000009000, // exactly 9000ms after old-closed, but graceMs=5000 is in use
    graceMs: 5000,
    ...over,
  });

test('GRACE_MS defaults to 120s', () => {
  expect(GRACE_MS).toBe(120_000);
});

test('an open tab is neither deleted nor tracked in closedSince', () => {
  const r = base();
  expect(r.toDelete).not.toContain('t-open');
  expect('https://open.com' in r.closedSinceNext).toBe(false);
});

test('a kept tab is kept and not tracked in closedSince', () => {
  const r = base();
  expect(r.toDelete).not.toContain('t-keep');
  expect('https://keep.com' in r.closedSinceNext).toBe(false);
});

test('a closed tab with no closedSince yet (just closed) is kept and gets a timestamp', () => {
  const r = base();
  expect(r.toDelete).not.toContain('t-new');
  expect(r.closedSinceNext['https://new-closed.com']).toBe(1700000009000);
});

test('a closed tab past the grace period is deleted and its entry dropped', () => {
  const r = base();
  expect(r.toDelete).toContain('t-old');
  expect('https://old-closed.com' in r.closedSinceNext).toBe(false);
});

test('a closed tab with closedSince but still inside the grace period is kept with its old timestamp', () => {
  const r = base({ closedSince: { 'https://old-closed.com': 1700000005000 } }); // 4000ms before now → still under the 5000ms grace
  expect(r.toDelete).not.toContain('t-old');
  expect(r.closedSinceNext['https://old-closed.com']).toBe(1700000005000);
});

test('a URL no longer in existing drops its stale entry from closedSinceNext', () => {
  const r = base();
  expect('https://dead.com' in r.closedSinceNext).toBe(false);
  expect(r.toDelete).not.toContain('t-dead');
});

test('the same URL open and closed deletes nothing (open wins)', () => {
  const r = planCleanup({
    existing: [
      { id: 'a-open', url: 'https://same.com' },
      { id: 'b-closed', url: 'https://same.com' },
    ],
    openUrls: ['https://same.com'],
    keepUrls: [],
    closedSince: { 'https://same.com': 1600000000000 },
    observedUrls: ['https://same.com'],
    now: 1700000000000,
    graceMs: 0,
  });
  expect(r.toDelete).toEqual([]);
  expect('https://same.com' in r.closedSinceNext).toBe(false);
});

test('a row that was never observed in this window is never deleted', () => {
  const r = planCleanup({
    existing: [{ id: 't-remote', url: 'https://remote.com' }],
    openUrls: [],
    keepUrls: [],
    closedSince: { 'https://remote.com': 1 },
    observedUrls: [], // a row another device added, never opened here
    now: 1700000009000,
    graceMs: 5000,
  });
  expect(r.toDelete).toEqual([]);
  expect(r.closedSinceNext).toEqual({});
});

test('grace 0 deletes as soon as a timestamp exists (test override)', () => {
  const r = base({ graceMs: 0 });
  expect(r.toDelete).toContain('t-old');
});
import {
  runMaintenance, clusterLiveDuplicates, toLiveTab, pickKeeper,
  planStaleArchive, ARCHIVED_GROUP_TITLE,
} from './maintenance';
import type { LiveTab } from './maintenance';
import type { BackendGroup } from '../types';

const tab = (id: string, url: string, lastAccessedAt?: string | null, accessCount = 1) => ({
  id, title: `Tab ${id}`, url, favIconUrl: undefined, groupId: 'g1',
  ...(lastAccessedAt !== undefined ? { lastAccessedAt } : {}),
  ...(accessCount ? { accessCount } : {}),
});

const group = (tabs: ReturnType<typeof tab>[]): BackendGroup => ({
  id: 'g1', name: 'Synced', tabs,
});

const DAY = 86_400_000;

describe('runMaintenance', () => {
  it('finds no duplicates when all URLs are unique', () => {
    const report = runMaintenance(
      [group([tab('1', 'https://a.com'), tab('2', 'https://b.com')])],
      30,
    );
    expect(report.duplicates).toHaveLength(0);
  });

  it('groups duplicates by normalised URL', () => {
    const now = Date.now();
    const report = runMaintenance(
      [group([
        tab('1', 'https://example.com/page', new Date(now - 1000).toISOString()),
        tab('2', 'https://example.com/page#section', new Date(now).toISOString()),
      ])],
      30,
      now,
    );
    expect(report.duplicates).toHaveLength(1);
    expect(report.duplicates[0].keep.id).toBe('2'); // most recent
    expect(report.duplicates[0].duplicates.map((t) => t.id)).toEqual(['1']);
  });

  it('keeps the most recently accessed tab', () => {
    const now = Date.now();
    const report = runMaintenance(
      [group([
        tab('old', 'https://x.com/', new Date(now - 5000).toISOString()),
        tab('mid', 'https://x.com', new Date(now - 3000).toISOString()),
        tab('new', 'https://x.com/#frag', new Date(now).toISOString()),
      ])],
      30,
      now,
    );
    expect(report.duplicates[0].keep.id).toBe('new');
    expect(report.duplicates[0].duplicates).toHaveLength(2);
  });

  it('finds stale tabs older than threshold', () => {
    const now = Date.now();
    const report = runMaintenance(
      [group([
        tab('stale', 'https://old.com', new Date(now - 31 * DAY).toISOString()),
        tab('fresh', 'https://new.com', new Date(now - 1 * DAY).toISOString()),
      ])],
      30,
      now,
    );
    expect(report.staleTabs.map((t) => t.id)).toEqual(['stale']);
  });

  it('excludes tabs with null lastAccessedAt from stale list', () => {
    const now = Date.now();
    const report = runMaintenance(
      [group([
        tab('unknown', 'https://unknown.com', null),
        tab('undeclared', 'https://undeclared.com'),
      ])],
      30,
      now,
    );
    expect(report.staleTabs).toHaveLength(0);
  });

  it('returns empty stale list when threshold is -1 (never)', () => {
    const now = Date.now();
    const report = runMaintenance(
      [group([tab('old', 'https://old.com', new Date(now - 365 * DAY).toISOString())])],
      -1,
      now,
    );
    expect(report.staleTabs).toHaveLength(0);
  });

  it('a tab can be both duplicate and stale', () => {
    const now = Date.now();
    const report = runMaintenance(
      [group([
        tab('a', 'https://both.com', new Date(now - 60 * DAY).toISOString()),
        tab('b', 'https://both.com#x', new Date(now - 1 * DAY).toISOString()),
      ])],
      30,
      now,
    );
    expect(report.duplicates).toHaveLength(1);
    expect(report.staleTabs.map((t) => t.id)).toEqual(['a']);
  });

  it('handles tabs across multiple groups', () => {
    const now = Date.now();
    const g1: BackendGroup = {
      id: 'g1', name: 'Work',
      tabs: [tab('1', 'https://dup.com', new Date(now).toISOString())],
    };
    const g2: BackendGroup = {
      id: 'g2', name: 'Personal',
      tabs: [tab('2', 'https://dup.com/', new Date(now - 1000).toISOString())],
    };
    const report = runMaintenance([g1, g2], 30, now);
    expect(report.duplicates).toHaveLength(1);
    expect(report.duplicates[0].keep.id).toBe('1');
  });

  it('reports no live duplicates at the row level (the sweep fills them in)', () => {
    const report = runMaintenance([group([tab('1', 'https://a.com')])], 30);
    expect(report.liveDuplicates).toEqual([]);
  });
});

const live = (id: number, url: string, over: Partial<LiveTab> = {}): LiveTab => ({
  id, url, title: `Tab ${id}`, active: false, lastAccessed: 1,
  groupId: -1, windowId: 1, ...over,
});

describe('clusterLiveDuplicates', () => {
  it('clusters exact-url copies and keeps the active one even when it is older (M3)', () => {
    const out = clusterLiveDuplicates([
      live(1, 'https://same.com', { active: false, lastAccessed: 999 }),
      live(2, 'https://same.com', { active: true, lastAccessed: 1 }),
      live(3, 'https://other.com'),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].keep.id).toBe(2);
    expect(out[0].close.map((t) => t.id)).toEqual([1]);
    expect(out[0].url).toBe('https://same.com');
  });

  it('with no active copy, keeps the highest lastAccessed; ties go to the first (M3)', () => {
    const out = clusterLiveDuplicates([
      live(1, 'https://same.com', { lastAccessed: 5 }),
      live(2, 'https://same.com', { lastAccessed: 5 }),
      live(3, 'https://same.com', { lastAccessed: 9 }),
    ]);
    expect(out[0].keep.id).toBe(3);
    const tied = clusterLiveDuplicates([
      live(1, 'https://t.com', { lastAccessed: 5 }),
      live(2, 'https://t.com', { lastAccessed: 5 }),
    ]);
    expect(tied[0].keep.id).toBe(1);
  });

  it('does not filter URLs: two chrome://newtab/ copies cluster like any other (M5)', () => {
    const out = clusterLiveDuplicates([
      live(1, 'chrome://newtab/'),
      live(2, 'chrome://newtab/'),
    ]);
    expect(out).toHaveLength(1);
  });

  it('drops singletons and tabs without a url, preserving first-appearance order', () => {
    const out = clusterLiveDuplicates([
      live(1, 'https://single.com'),
      live(2, 'https://a.com'), live(3, 'https://a.com'),
      live(4, 'https://b.com'), live(5, 'https://b.com'),
      live(6, ''),
    ]);
    expect(out.map((c) => c.url)).toEqual(['https://a.com', 'https://b.com']);
  });
});

describe('toLiveTab', () => {
  it('returns null without an id or without a url', () => {
    expect(toLiveTab({ url: 'https://a.com' })).toBeNull();
    expect(toLiveTab({ id: 1 })).toBeNull();
  });

  it('defaults groupId to the ungrouped sentinel and keeps the chrome fields (M2)', () => {
    const t = toLiveTab({
      id: 7, url: 'https://a.com', title: 'A', active: true, lastAccessed: 42, windowId: 3,
    });
    expect(t).toEqual({
      id: 7, url: 'https://a.com', title: 'A', active: true, lastAccessed: 42,
      groupId: -1, windowId: 3,
    });
  });
});

describe('pickKeeper', () => {
  it('prefers active, then lastAccessed, then input order', () => {
    const a = live(1, 'u', { active: false, lastAccessed: 100 });
    const b = live(2, 'u', { active: true, lastAccessed: 1 });
    expect(pickKeeper([a, b]).id).toBe(2);
    expect(pickKeeper([a]).id).toBe(1);
  });
});

describe('planStaleArchive', () => {
  const stale = [tab('r1', 'https://old.com')];
  const ungrouped = (id = 42): LiveTab =>
    live(id, 'https://old.com', { groupId: -1, windowId: 1 });

  it('lists everything when the feature is disabled (the M4 off switch)', () => {
    const plan = planStaleArchive(stale, [ungrouped()], new Map(), false);
    expect(plan.listed).toHaveLength(1);
    expect(plan.archive).toHaveLength(0);
  });

  it('lists a ghost: a stale row with no live copy stays for the manual button', () => {
    const plan = planStaleArchive(stale, [live(1, 'https://other.com')], new Map(), true);
    expect(plan.listed.map((r) => r.id)).toEqual(['r1']);
    expect(plan.archive).toHaveLength(0);
  });

  it('archives the ungrouped copy and drops the row from listed (M2)', () => {
    const plan = planStaleArchive(stale, [ungrouped()], new Map(), true);
    expect(plan.listed).toHaveLength(0);
    expect(plan.archive).toHaveLength(1);
    expect(plan.archive[0].tabs.map((t) => t.id)).toEqual([42]);
  });

  it('archives only the ungrouped copies when the url is also open in a user group (M2)', () => {
    const plan = planStaleArchive(stale, [
      ungrouped(1),
      live(2, 'https://old.com', { groupId: 5, windowId: 1 }),
    ], new Map([[5, 'Work']]), true);
    expect(plan.archive[0].tabs.map((t) => t.id)).toEqual([1]);
    expect(plan.listed).toHaveLength(0);
  });

  it('leaves a copy in a user group alone: the row stays listed (M2, Review Focus 2)', () => {
    const plan = planStaleArchive(
      stale,
      [live(2, 'https://old.com', { groupId: 5 })],
      new Map([[5, 'Work']]),
      true,
    );
    expect(plan.archive).toHaveLength(0);
    expect(plan.listed).toHaveLength(1);
  });

  it('every copy already in the Archived group counts as handled: the row leaves the list (M2)', () => {
    const plan = planStaleArchive(
      stale,
      [live(3, 'https://old.com', { groupId: 9 })],
      new Map([[9, ARCHIVED_GROUP_TITLE]]),
      true,
    );
    expect(plan.archive).toHaveLength(0);
    expect(plan.listed).toHaveLength(0);
  });

  it('an unknown group id fails safe: listed, never archived (Review Focus 2)', () => {
    const unresolved = planStaleArchive(
      stale,
      [live(4, 'https://old.com', { groupId: 7 })],
      new Map(),
      true,
    );
    expect(unresolved.archive).toHaveLength(0);
    expect(unresolved.listed).toHaveLength(1);
    const explicitlyUndefined = planStaleArchive(
      stale,
      [live(5, 'https://old.com', { groupId: 8 })],
      new Map([[8, undefined]]),
      true,
    );
    expect(explicitlyUndefined.archive).toHaveLength(0);
    expect(explicitlyUndefined.listed).toHaveLength(1);
  });

  it('empty inputs give an empty plan', () => {
    expect(planStaleArchive([], [], new Map(), true)).toEqual({ archive: [], listed: [] });
  });
});

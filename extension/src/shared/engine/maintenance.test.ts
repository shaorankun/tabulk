import { runMaintenance } from './maintenance';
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
});

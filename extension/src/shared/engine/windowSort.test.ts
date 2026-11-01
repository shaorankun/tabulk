import { planUngroup, planWindowSort, type SortGroup, type SortTab } from './windowSort';
import type { BackendSession } from '../types';
import { CHROME_GROUP_COLORS, groupColorIndex } from '../tabGroupColor';

const tab = (id: number, url: string, over: Partial<SortTab> = {}): SortTab => ({
  id,
  url,
  pinned: false,
  groupId: -1,
  index: id,
  ...over,
});

const session = (groups: { id: string; name: string; urls: string[] }[]): BackendSession => ({
  id: 's1',
  name: 'S',
  updatedAt: 0,
  groups: groups.map((g) => ({
    id: g.id,
    name: g.name,
    tabs: g.urls.map((url, i) => ({ id: `${g.id}-${i}`, title: url, url, groupId: g.id })),
  })),
});

const groupColor = (id: string) => CHROME_GROUP_COLORS[groupColorIndex(id)];

test('orders the stored groups and their stored tab order, ignoring the current order', () => {
  const plan = planWindowSort({
    session: session([
      { id: 'gA', name: 'Work', urls: ['https://a.com/1', 'https://a.com/2'] },
      { id: 'gB', name: 'Read', urls: ['https://b.com/1'] },
    ]),
    tabs: [
      tab(1, 'https://b.com/1', { index: 0 }),
      tab(2, 'https://a.com/2', { index: 1 }),
      tab(3, 'https://a.com/1', { index: 2 }),
    ],
    groups: [],
  });
  expect(plan.pinnedCount).toBe(0);
  expect(plan.targetIds).toEqual([3, 2, 1]);
  expect(plan.blocks).toEqual([
    { tabIds: [3, 2], group: { title: 'Work', color: groupColor('gA') } },
    { tabIds: [1], group: { title: 'Read', color: groupColor('gB') } },
  ]);
  expect(plan.strays).toBe(0);
});

test('pinned tabs stay in front and never satisfy a stored tab', () => {
  const plan = planWindowSort({
    session: session([{ id: 'gA', name: 'Work', urls: ['https://a.com/1'] }]),
    tabs: [tab(1, 'https://a.com/1', { pinned: true, index: 0 })],
    groups: [],
  });
  expect(plan.pinnedCount).toBe(1);
  expect(plan.targetIds).toEqual([1]);
  expect(plan.blocks).toEqual([]);
  expect(plan.strays).toBe(0);
});

test('matches a duplicate url by occurrence, and the extra copy is a stray', () => {
  const plan = planWindowSort({
    session: session([{ id: 'gA', name: 'Work', urls: ['https://dup.com', 'https://dup.com'] }]),
    tabs: [
      tab(1, 'https://dup.com', { index: 0 }),
      tab(2, 'https://other.com', { index: 1 }),
      tab(3, 'https://dup.com', { index: 2 }),
      tab(4, 'https://dup.com', { index: 3 }),
    ],
    groups: [],
  });
  expect(plan.blocks[0].tabIds).toEqual([1, 3]);
  expect(plan.targetIds).toEqual([1, 3, 2, 4]);
  expect(plan.strays).toBe(2);
});

test('a stored tab that is not open is skipped', () => {
  const plan = planWindowSort({
    session: session([
      { id: 'gA', name: 'Work', urls: ['https://a.com/1', 'https://a.com/gone'] },
    ]),
    tabs: [tab(1, 'https://a.com/1')],
    groups: [],
  });
  expect(plan.blocks).toEqual([{ tabIds: [1], group: { title: 'Work', color: groupColor('gA') } }]);
  expect(plan.strays).toBe(0);
});

test('a stray Chrome group keeps its title and colour and follows the session groups', () => {
  const plan = planWindowSort({
    session: session([{ id: 'gA', name: 'Work', urls: ['https://a.com/1'] }]),
    tabs: [
      tab(1, 'https://z.com', { groupId: 5, index: 0 }),
      tab(2, 'https://a.com/1', { index: 1 }),
      tab(3, 'https://y.com', { groupId: 6, index: 2 }),
    ],
    // Deliberately not in first-tab order: the planner orders stray groups by their first tab.
    groups: [
      { id: 6, title: 'Later', color: 'red' },
      { id: 5, title: 'Loose', color: 'cyan' },
    ] as SortGroup[],
  });
  expect(plan.targetIds).toEqual([2, 1, 3]);
  expect(plan.blocks).toEqual([
    { tabIds: [2], group: { title: 'Work', color: groupColor('gA') } },
    { tabIds: [1], group: { title: 'Loose', color: 'cyan' } },
    { tabIds: [3], group: { title: 'Later', color: 'red' } },
  ]);
  expect(plan.strays).toBe(2);
});

test('ungrouped strays come last in their current order, chrome pages included', () => {
  const plan = planWindowSort({
    session: session([{ id: 'gA', name: 'Work', urls: ['https://s.com'] }]),
    tabs: [
      tab(1, 'https://s.com', { index: 0 }),
      tab(2, 'chrome://newtab/', { index: 1 }),
      tab(3, 'https://y.com', { index: 2 }),
    ],
    groups: [],
  });
  expect(plan.targetIds).toEqual([1, 2, 3]);
  expect(plan.blocks).toEqual([
    { tabIds: [1], group: { title: 'Work', color: groupColor('gA') } },
    { tabIds: [2, 3], group: null },
  ]);
  expect(plan.strays).toBe(2);
});

test('a session whose tabs are not open leaves every open tab a stray', () => {
  const plan = planWindowSort({
    session: session([{ id: 'gA', name: 'Work', urls: ['https://gone.com'] }]),
    tabs: [tab(2, 'https://x.com')],
    groups: [],
  });
  expect(plan.targetIds).toEqual([2]);
  expect(plan.blocks).toEqual([{ tabIds: [2], group: null }]);
  expect(plan.strays).toBe(1);
});

test('records the chrome groups titled Synced, so flat sorting knows what to drop', () => {
  const plan = planWindowSort({
    session: session([{ id: 'gA', name: 'Synced', urls: ['https://a.com/1'] }]),
    tabs: [tab(1, 'https://a.com/1', { groupId: 7 })],
    groups: [
      { id: 7, title: 'Synced', color: 'grey' },
      { id: 8, title: '  synced ', color: 'blue' },
      { id: 9, title: 'Work', color: 'red' },
    ] as SortGroup[],
  });
  expect(plan.syncedGroupIds).toEqual([7, 8]);
});

describe('planUngroup', () => {
  test('returns every grouped id, pinned tabs included, and nothing for a flat window', () => {
    const tabs = [
      tab(1, 'https://a.com', { pinned: true, groupId: 4 }),
      tab(2, 'https://b.com'),
      tab(3, 'https://c.com', { groupId: 4 }),
    ];
    expect(planUngroup(tabs)).toEqual([1, 3]);
    expect(planUngroup([tab(2, 'https://b.com')])).toEqual([]);
  });
});

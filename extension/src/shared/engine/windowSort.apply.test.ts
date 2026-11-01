import {
  applyWindowSort,
  type SortTab,
  type WindowSortAdapter,
  type WindowSortPlan,
} from './windowSort';

const live = (id: number, over: Partial<SortTab> = {}): SortTab => ({
  id,
  url: `https://${id}.com`,
  pinned: false,
  groupId: -1,
  index: id,
  ...over,
});

const plan = (over: Partial<WindowSortPlan> = {}): WindowSortPlan => ({
  pinnedCount: 0,
  targetIds: [10, 11],
  blocks: [{ tabIds: [10, 11], group: { title: 'Work', color: 'blue' } }],
  strays: 0,
  syncedGroupIds: [],
  ...over,
});

function fake(tabs: SortTab[][]) {
  const calls: string[] = [];
  let query = 0;
  const adapter: WindowSortAdapter = {
    queryTabs: jest.fn(async () => {
      calls.push('queryTabs');
      return tabs[Math.min(query++, tabs.length - 1)];
    }),
    move: jest.fn(async () => {
      calls.push('move');
    }),
    group: jest.fn(async () => {
      calls.push('group');
      return 9;
    }),
    updateGroup: jest.fn(async () => {
      calls.push('updateGroup');
    }),
    groupInto: jest.fn(async () => {
      calls.push('groupInto');
    }),
    ungroup: jest.fn(async () => {
      calls.push('ungroup');
    }),
  };
  return { adapter, calls };
}

test('moves once, after the pinned prefix, before any grouping', async () => {
  const { adapter, calls } = fake([
    [live(11, { index: 0 }), live(10, { index: 1 })],
    [live(10, { groupId: 9 }), live(11, { groupId: 9 })],
  ]);
  const result = await applyWindowSort(
    adapter,
    1,
    plan({ pinnedCount: 1, targetIds: [99, 10, 11] }),
  );
  expect(calls).toEqual(['queryTabs', 'move', 'queryTabs', 'updateGroup']);
  expect(adapter.move).toHaveBeenCalledWith(1, [99, 10, 11], 1);
  expect(result).toEqual({ moved: 2, grouped: 1, strays: 0 });
});

test('does not move when the unpinned order already matches (WS11)', async () => {
  const { adapter, calls } = fake([[live(10, { groupId: 9 }), live(11, { groupId: 9 })]]);
  await applyWindowSort(adapter, 1, plan());
  expect(adapter.move).not.toHaveBeenCalled();
  expect(calls).toEqual(['queryTabs', 'updateGroup']);
  expect(adapter.updateGroup).toHaveBeenCalledWith(9, { title: 'Work', color: 'blue' });
});

test('reuses a group whose membership is exactly the block', async () => {
  const { adapter } = fake([[live(10, { groupId: 5 }), live(11, { groupId: 5 })]]);
  await applyWindowSort(adapter, 1, plan());
  expect(adapter.group).not.toHaveBeenCalled();
  expect(adapter.updateGroup).toHaveBeenCalledWith(5, { title: 'Work', color: 'blue' });
});

test('regroups a block whose membership is broken or mixed', async () => {
  const { adapter } = fake([
    [live(11, { index: 0 }), live(10, { index: 1 })],
    [live(10, { groupId: 5 }), live(11, { groupId: 5 }), live(12, { groupId: 5 })],
  ]);
  await applyWindowSort(adapter, 1, plan());
  expect(adapter.move).toHaveBeenCalledWith(1, [10, 11], 0);
  expect(adapter.group).toHaveBeenCalledWith(1, [10, 11]);
  expect(adapter.updateGroup).toHaveBeenCalledWith(9, { title: 'Work', color: 'blue' });
});

test('leaves an ungrouped block ungrouped', async () => {
  const { adapter } = fake([
    [live(11, { index: 0 }), live(10, { index: 1 })],
    [live(10), live(11)],
  ]);
  await applyWindowSort(adapter, 1, plan({ blocks: [{ tabIds: [10, 11], group: null }] }));
  expect(adapter.group).not.toHaveBeenCalled();
  expect(adapter.updateGroup).not.toHaveBeenCalled();
});

test('does nothing at all when there is nothing to sort', async () => {
  const { adapter, calls } = fake([[]]);
  const result = await applyWindowSort(
    adapter,
    1,
    plan({ targetIds: [], blocks: [], strays: 0 }),
  );
  expect(calls).toEqual(['queryTabs']);
  expect(result).toEqual({ moved: 0, grouped: 0, strays: 0 });
});

test('surfaces a rejected move instead of reporting a sort', async () => {
  const { adapter } = fake([[live(11, { index: 0 }), live(10, { index: 1 })]]);
  (adapter.move as jest.Mock).mockRejectedValue(new Error('move-incomplete'));
  await expect(applyWindowSort(adapter, 1, plan())).rejects.toThrow('move-incomplete');
});

test('flat sorting orders the tabs but never creates or updates a group', async () => {
  const { adapter, calls } = fake([
    [live(11, { index: 0 }), live(10, { index: 1 })],
    [live(10, { groupId: 5 }), live(11, { groupId: 5 })],
  ]);
  const result = await applyWindowSort(adapter, 1, plan(), 'flat');
  expect(adapter.move).toHaveBeenCalledWith(1, [10, 11], 0);
  expect(adapter.group).not.toHaveBeenCalled();
  expect(adapter.updateGroup).not.toHaveBeenCalled();
  expect(calls).toEqual(['queryTabs', 'move', 'queryTabs']);
  expect(result).toEqual({ moved: 2, grouped: 0, strays: 0 });
});

test('flat sorting ungroups the synthetic Synced group and leaves real groups alone', async () => {
  const { adapter } = fake([
    [
      live(10, { groupId: 5 }),
      live(11, { groupId: 5 }),
      live(12, { groupId: 8 }),
      live(13, { groupId: -1 }),
    ],
  ]);
  await applyWindowSort(
    adapter,
    1,
    plan({
      targetIds: [10, 11, 12, 13],
      blocks: [
        { tabIds: [10, 11], group: { title: 'Work', color: 'blue' } },
        { tabIds: [12], group: { title: 'Synced', color: 'grey' } },
        { tabIds: [13], group: null },
      ],
      syncedGroupIds: [8],
    }),
    'flat',
  );
  expect(adapter.ungroup).toHaveBeenCalledTimes(1);
  expect(adapter.ungroup).toHaveBeenCalledWith([12]);
  expect(adapter.group).not.toHaveBeenCalled();
});

test('flat sorting calls no ungroup when the window holds no Synced group', async () => {
  const { adapter } = fake([[live(10, { groupId: 5 }), live(11, { groupId: 5 })]]);
  await applyWindowSort(adapter, 1, plan(), 'flat');
  expect(adapter.ungroup).not.toHaveBeenCalled();
});

test('flat sorting repairs group membership the move broke, without creating a group', async () => {
  const { adapter } = fake([
    [live(11, { index: 0 }), live(10, { index: 1 })],
    [live(10, { groupId: 5 }), live(11, { groupId: -1 })],
  ]);
  await applyWindowSort(adapter, 1, plan(), 'flat');
  expect(adapter.groupInto).toHaveBeenCalledWith(5, [11]);
  expect(adapter.group).not.toHaveBeenCalled();
  expect(adapter.updateGroup).not.toHaveBeenCalled();
});

test('flat sorting creates nothing when none of a block is still in a group', async () => {
  const { adapter } = fake([[live(10), live(11)]]);
  await applyWindowSort(adapter, 1, plan(), 'flat');
  expect(adapter.groupInto).not.toHaveBeenCalled();
  expect(adapter.group).not.toHaveBeenCalled();
});

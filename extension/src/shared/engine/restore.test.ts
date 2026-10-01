import { planRestore, executeRestore } from './restore';
import { CHROME_GROUP_COLORS, groupColorIndex } from '../tabGroupColor';
import { BackendSession, RestoreCursor } from '../types';

const session: BackendSession = {
  id: 's',
  name: 'Dev',
  updatedAt: 0,
  groups: [
    {
      id: 'g1',
      name: 'Backend',
      tabs: [
        { id: '1', title: 'a', url: 'https://a.com', groupId: 'g1' },
        { id: '2', title: 'b', url: 'https://b.com', groupId: 'g1' },
      ],
    },
    {
      id: 'g2',
      name: 'Research',
      tabs: [
        { id: '3', title: 'c', url: 'https://a.com', groupId: 'g2' },
        { id: '4', title: 'd', url: 'https://d.com', groupId: 'g2' },
      ],
    },
  ],
};

test('mode missing filters out urls that are still open (which tabs need restore)', () => {
  const plan = planRestore(session, ['https://a.com'], 'missing');
  const urls = plan.flatMap((g) => g.urls);
  expect(urls).toEqual(['https://b.com', 'https://d.com']);
});

test('mode all does not filter', () => {
  const plan = planRestore(session, ['https://a.com'], 'all');
  expect(plan.flatMap((g) => g.urls).sort()).toEqual(['https://a.com', 'https://b.com', 'https://d.com']);
});

test('colorIndex always falls inside the 9 Chrome colors (Review Focus #4)', () => {
  const plan = planRestore(session, [], 'missing');
  for (const g of plan) {
    expect(g.colorIndex).toBeGreaterThanOrEqual(0);
    expect(g.colorIndex).toBeLessThan(CHROME_GROUP_COLORS.length);
    expect(CHROME_GROUP_COLORS[g.colorIndex]).toBeDefined();
  }
});

test('a group with no missing tabs is absent; cross-group dedupe prefers the first group (Review Focus #4 secondary)', () => {
  const plan = planRestore(session, ['https://b.com'], 'missing');
  expect(plan.flatMap((g) => g.urls).sort()).toEqual(['https://a.com', 'https://d.com']);
  const g1 = plan.find((g) => g.backendGroupId === 'g1')!;
  const g2 = plan.find((g) => g.backendGroupId === 'g2')!;
  expect(g1.urls).toEqual(['https://a.com']);
  expect(g2.urls).toEqual(['https://d.com']);
});

test('a group with no missing tabs at all does not appear in the plan', () => {
  const plan = planRestore(session, ['https://b.com', 'https://d.com'], 'missing');
  expect(plan.map((g) => g.backendGroupId)).toEqual(['g1']);
  expect(plan[0].urls).toEqual(['https://a.com']);
});

const mkAdapter = () => {
  const created: number[] = [];
  const groupCalls: { tabIds: number[]; title: string; color: string }[] = [];
  let tabId = 100;
  return {
    created,
    groupCalls,
    adapter: {
      createWindow: async () => 77,
      createTab: async (_: { windowId: number; url: string }) => {
        created.push(tabId);
        return tabId++;
      },
      groupTabs: async (tabIds: number[], chromeGroupId?: string) => {
        groupCalls.push({ tabIds, title: '', color: '' });
        return chromeGroupId ?? 'chromeGroup1';
      },
      updateGroup: async (chromeGroupId: string, opts: { title: string; color: string }) => {
        const last = groupCalls[groupCalls.length - 1];
        if (last) {
          last.title = opts.title;
          last.color = opts.color;
        }
        return undefined;
      },
    },
  };
};

const cursorOf = (urls: string[]): RestoreCursor => ({
  sessionId: 's',
  style: 'native',
  windowId: 77,
  groups: [
    { backendGroupId: 'g1', name: 'G', colorIndex: 1, urls, titles: urls.map((_, i) => `t${i}`) },
  ],
  tabCursor: 0,
  total: urls.length,
  status: 'running',
});

test('chunks 10 per tick and the cursor advances after each chunk', async () => {
  const { adapter, created } = mkAdapter();
  const urls = Array.from({ length: 25 }, (_, i) => `https://x${i}.com`);
  const final = await executeRestore(adapter, cursorOf(urls), {});
  expect(created).toHaveLength(25);
  expect(final.tabCursor).toBe(25);
  expect(final.status).toBe('done');
});

test('resuming from a mid-way cursor does not re-create finished chunks', async () => {
  const { adapter, created } = mkAdapter();
  const urls = Array.from({ length: 25 }, (_, i) => `https://x${i}.com`);
  const mid: RestoreCursor = { ...cursorOf(urls), windowId: 77, tabCursor: 10 };
  const final = await executeRestore(adapter, mid, {});
  expect(created).toHaveLength(15);
  expect(final.tabCursor).toBe(25);
});

test('cancelling mid-way stops and the cursor keeps the cancelled status', async () => {
  const { adapter } = mkAdapter();
  const urls = Array.from({ length: 30 }, (_, i) => `https://x${i}.com`);
  const c = cursorOf(urls);
  let calls = 0;
  const cancel = () => {
    calls++;
    return calls >= 2;
  };
  const final = await executeRestore(adapter, c, { shouldCancel: cancel });
  expect(final.status).toBe('cancelled');
  expect(final.tabCursor).toBe(10);
});

test('2 groups × 15 tabs → tabGroups.update is called exactly twice, each group intact (Step 4b boundary)', async () => {
  const { adapter, created, groupCalls } = mkAdapter();
  const g1 = Array.from({ length: 15 }, (_, i) => `https://a${i}.com`);
  const g2 = Array.from({ length: 15 }, (_, i) => `https://b${i}.com`);
  const cursor: RestoreCursor = {
    sessionId: 's',
    style: 'native',
    windowId: 77,
    groups: [
      {
        backendGroupId: 'g1',
        name: 'Backend',
        colorIndex: 0,
        urls: g1,
        titles: g1.map((_, i) => `a${i}`),
      },
      {
        backendGroupId: 'g2',
        name: 'Research',
        colorIndex: 1,
        urls: g2,
        titles: g2.map((_, i) => `b${i}`),
      },
    ],
    tabCursor: 0,
    total: 30,
    status: 'running',
  };
  const final = await executeRestore(adapter, cursor, {});
  expect(final.tabCursor).toBe(30);
  expect(created).toHaveLength(30);
  expect(groupCalls).toHaveLength(2);
  expect(groupCalls[0].tabIds).toHaveLength(15);
  expect(groupCalls[1].tabIds).toHaveLength(15);
  expect(groupCalls[0].title).toBe('Backend');
  expect(groupCalls[1].title).toBe('Research');
});

test('flat style creates no groups', async () => {
  const { adapter, created, groupCalls } = mkAdapter();
  const urls = Array.from({ length: 5 }, (_, i) => `https://x${i}.com`);
  const flat: RestoreCursor = { ...cursorOf(urls), style: 'flat' };
  const final = await executeRestore(adapter, flat, {});
  expect(created).toHaveLength(5);
  expect(groupCalls).toHaveLength(0);
  expect(final.status).toBe('done');
});

/**
 * The colour reaches Chrome as a *name*, and nothing above tested that string: the plan carried an
 * index, executeRestore turned it into a name, and the adapter threw it at tabGroups.update
 * untested. A wrong name is not a cosmetic slip - chrome.tabGroups rejects a value outside its nine
 * colours, so the whole group silently fails to take its colour at restore time, which is exactly
 * when the user is watching the window fill up and cannot see a report.
 */

const restoreWithColor = async (colorIndex: number) => {
  const { adapter, groupCalls } = mkAdapter();
  const urls = ['https://a0.com'];
  const cursor: RestoreCursor = {
    ...cursorOf(urls),
    groups: [{ backendGroupId: 'g1', name: 'G', colorIndex, urls, titles: ['t0'] }],
  };
  await executeRestore(adapter, cursor, {});
  expect(groupCalls).toHaveLength(1);
  return groupCalls[0];
};

test('the colour handed to tabGroups.update is the Chrome name for that index', async () => {
  // Spelled out rather than read back from the list: repeating CHROME_GROUP_COLORS[3] here would
  // only restate the implementation and stay green if the list itself were wrong.
  expect((await restoreWithColor(3)).color).toBe('yellow');
  expect((await restoreWithColor(0)).color).toBe('grey');
  expect((await restoreWithColor(8)).color).toBe('orange');
});

test('grp_7 resolves to orange, and the plan carries the index that says so', () => {
  expect(groupColorIndex('grp_7')).toBe(8);
  expect(CHROME_GROUP_COLORS[groupColorIndex('grp_7')]).toBe('orange');
  const plan = planRestore(
    {
      ...session,
      groups: [
        {
          id: 'grp_7',
          name: 'Backend',
          tabs: [{ id: '1', title: 'a', url: 'https://a.com', groupId: 'grp_7' }],
        },
      ],
    },
    [],
    'missing',
  );
  expect(plan[0].colorIndex).toBe(8);
});

test('every one of the nine colours is reachable from some group id', () => {
  // The palette was eight long once and orange was appended. Truncating it again would not fail the
  // reachability sweep if both sides were read from the same array - they would shrink together and
  // still agree - so the nine names are spelled out here. The question this answers is separate from
  // the palette test's: not what the list contains, but whether the hash actually lands on all of it.
  // Compared as sets, because the sweep finds them in whatever order the hash hands them over.
  const reached = new Set<string>();
  for (let i = 0; i < 500; i += 1) reached.add(CHROME_GROUP_COLORS[groupColorIndex(`grp_${i}`)]);
  expect(reached).toEqual(
    new Set(['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange']),
  );
});
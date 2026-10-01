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
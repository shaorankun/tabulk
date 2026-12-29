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

test('planRestore skips non-http(s) URL schemes', () => {
  const unsafeSession: BackendSession = {
    id: 's',
    name: 'Unsafe',
    updatedAt: 0,
    groups: [
      {
        id: 'g1',
        name: 'G',
        tabs: [
          { id: '1', title: 'JS', url: 'javascript:alert(1)', groupId: 'g1' },
          { id: '2', title: 'Data', url: 'data:text/html,hi', groupId: 'g1' },
          { id: '3', title: 'File', url: 'file:///etc/passwd', groupId: 'g1' },
          { id: '4', title: 'Chrome', url: 'chrome://extensions', groupId: 'g1' },
          { id: '5', title: 'HTTPS', url: 'https://ok.com', groupId: 'g1' },
          { id: '6', title: 'HTTP', url: 'http://localhost:3000', groupId: 'g1' },
        ],
      },
    ],
  };
  const plan = planRestore(unsafeSession, [], 'all');
  expect(plan.flatMap((g) => g.urls)).toEqual(['https://ok.com', 'http://localhost:3000']);
});

const mkAdapter = (opts: { neverCommit?: number[]; discardThrows?: number[] } = {}) => {
  const created: number[] = [];
  const groupCalls: { tabIds: number[]; chromeGroupId: string; title: string; color: string }[] = [];
  const updateCalls: { chromeGroupId: string; title: string; color: string }[] = [];
  const discardCalls: number[] = [];
  const waitCalls: number[] = [];
  const events: string[] = [];
  let tabId = 100;
  let groupSeq = 0;
  return {
    created,
    groupCalls,
    updateCalls,
    discardCalls,
    waitCalls,
    events,
    adapter: {
      createTab: async (_: { windowId: number; url: string }) => {
        const id = tabId++;
        created.push(id);
        events.push(`create:${id}`);
        return id;
      },
      groupTabs: async (tabIds: number[], chromeGroupId?: string) => {
        const gid = chromeGroupId ?? `chromeGroup${++groupSeq}`;
        events.push('group');
        groupCalls.push({ tabIds, chromeGroupId: gid, title: '', color: '' });
        return gid;
      },
      updateGroup: async (chromeGroupId: string, o: { title: string; color: string }) => {
        updateCalls.push({ chromeGroupId, title: o.title, color: o.color });
        const call = groupCalls.find((g) => g.chromeGroupId === chromeGroupId);
        if (call) {
          call.title = o.title;
          call.color = o.color;
        }
      },
      waitForCommit: async (id: number) => {
        waitCalls.push(id);
        return !(opts.neverCommit ?? []).includes(id);
      },
      discard: async (id: number) => {
        events.push(`discard:${id}`);
        if ((opts.discardThrows ?? []).includes(id)) throw new Error('no such tab');
        discardCalls.push(id);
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

test('2 groups × 15 tabs → tabGroups.update is called exactly twice, appending chunks to each Chrome group', async () => {
  const { adapter, created, groupCalls, updateCalls } = mkAdapter();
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
  expect(updateCalls).toHaveLength(2);
  expect(updateCalls[0].title).toBe('Backend');
  expect(updateCalls[1].title).toBe('Research');
  expect(groupCalls.map((g) => [g.chromeGroupId, g.tabIds.length])).toEqual([
    ['chromeGroup1', 10],
    ['chromeGroup1', 5],
    ['chromeGroup2', 10],
    ['chromeGroup2', 5],
  ]);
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
const urls = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `https://${prefix}${i}.com`);

test('suspend keeps the first ten tabs live, skips waiting on warm tabs, and discards the rest per chunk after grouping', async () => {
  const { adapter, discardCalls, waitCalls, events } = mkAdapter();
  const list = urls('x', 25);
  const final = await executeRestore(adapter, cursorOf(list), {
    suspend: { enabled: true },
  });
  expect(final.status).toBe('done');
  expect(waitCalls).toHaveLength(15);
  expect(discardCalls).toEqual([110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124]);
  const groupAt = events.indexOf('group');
  const firstDiscardAt = events.findIndex((e) => e.startsWith('discard:'));
  expect(groupAt).toBeGreaterThan(-1);
  expect(firstDiscardAt).toBeGreaterThan(groupAt);
});

test('a tab that never commits is not discarded', async () => {
  const { adapter, discardCalls } = mkAdapter({ neverCommit: [111] });
  await executeRestore(adapter, cursorOf(urls('x', 12)), { suspend: { enabled: true } });
  expect(discardCalls).toEqual([110]);
});

test('a rejected discard does not fail the restore', async () => {
  const { adapter, discardCalls } = mkAdapter({ discardThrows: [110] });
  const final = await executeRestore(adapter, cursorOf(urls('x', 12)), {
    suspend: { enabled: true },
  });
  expect(final.status).toBe('done');
  expect(discardCalls).toEqual([111]);
});

test('disabled never waits or discards', async () => {
  const { adapter, discardCalls, waitCalls } = mkAdapter();
  await executeRestore(adapter, cursorOf(urls('x', 25)), {
    suspend: { enabled: false },
  });
  expect(waitCalls).toHaveLength(0);
  expect(discardCalls).toHaveLength(0);
});

test('a group spanning several chunks groups per chunk into one Chrome group and discards past warmTabs', async () => {
  const { adapter, discardCalls, groupCalls, updateCalls } = mkAdapter();
  const g1 = urls('a', 15);
  const g2 = urls('b', 15);
  const cursor: RestoreCursor = {
    sessionId: 's',
    style: 'native',
    windowId: 77,
    groups: [
      { backendGroupId: 'g1', name: 'Backend', colorIndex: 0, urls: g1, titles: g1.map((u) => u) },
      { backendGroupId: 'g2', name: 'Research', colorIndex: 1, urls: g2, titles: g2.map((u) => u) },
    ],
    tabCursor: 0,
    total: 30,
    status: 'running',
  };
  await executeRestore(adapter, cursor, { suspend: { enabled: true } });
  expect(updateCalls).toHaveLength(2);
  expect(groupCalls.map((g) => [g.chromeGroupId, g.tabIds])).toEqual([
    ['chromeGroup1', [100, 101, 102, 103, 104, 105, 106, 107, 108, 109]],
    ['chromeGroup1', [110, 111, 112, 113, 114]],
    ['chromeGroup2', [115, 116, 117, 118, 119, 120, 121, 122, 123, 124]],
    ['chromeGroup2', [125, 126, 127, 128, 129]],
  ]);
  expect(discardCalls).toEqual([
    110, 111, 112, 113, 114,
    115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129,
  ]);
});

test('flat style discards past the first ten and creates no groups', async () => {
  const { adapter, discardCalls, groupCalls } = mkAdapter();
  const flat: RestoreCursor = { ...cursorOf(urls('x', 12)), style: 'flat' };
  await executeRestore(adapter, flat, { suspend: { enabled: true } });
  expect(groupCalls).toHaveLength(0);
  expect(discardCalls).toEqual([110, 111]);
});
test('reports each discarded tab with its url, after the discard succeeds', async () => {
  const { adapter } = mkAdapter();
  const list = urls('x', 12);
  const suspended: { url: string; tabId: number }[] = [];
  await executeRestore(adapter, cursorOf(list), {
    suspend: { enabled: true },
    onSuspended: (tabs) => suspended.push(...tabs),
  });
  expect(suspended).toEqual([
    { url: list[10], tabId: 110 },
    { url: list[11], tabId: 111 },
  ]);
});

test('does not report a tab whose discard was rejected', async () => {
  const { adapter } = mkAdapter({ discardThrows: [110] });
  const list = urls('x', 12);
  const suspended: { url: string; tabId: number }[] = [];
  await executeRestore(adapter, cursorOf(list), {
    suspend: { enabled: true },
    onSuspended: (tabs) => suspended.push(...tabs),
  });
  expect(suspended).toEqual([{ url: list[11], tabId: 111 }]);
});

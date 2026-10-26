# Window Sort Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `SORT_SESSION` action that reorders the open tabs of the session's bound window in place - tab order, group membership, group titles and colours - to match the stored session, without closing, opening or reloading anything.

**Architecture:** A pure planner (`planWindowSort`) turns the stored session plus the current tab/group snapshot into a flat target id list and a list of blocks; an adapter-driven `applyWindowSort` issues one batch `tabs.move` (skipped when the order already matches), then reconciles each block - reusing an intact Chrome group or regrouping a broken one. The background handler only resolves the binding, fetches the session and maps errors. The manager adds a topbar button and a palette command that send the message for the selected session.

**Tech Stack:** TypeScript, Manifest V3 service worker, `chrome.tabs` / `chrome.tabGroups`, React (manager), Jest + jsdom (unit), Playwright with the real backend and the built extension (e2e).

**Spec:** `docs/superpowers/specs/2026-10-26-window-sort-design.md` (decisions WS1-WS11 in `docs/decisions.md`)

## Global Constraints

- Only `extension/` changes. `backend/` and `ai-service/` must stay byte-identical: `git diff --stat -- backend ai-service` prints nothing after every task.
- No new dependency. No new backend endpoint, DTO or message field shared with the backend.
- All user-facing copy goes through `extension/src/shared/i18n/messages.ts`, with both `en` and `vi` values; Vietnamese is the default locale. No Vietnamese anywhere else (comments, test names, docs) - `node scripts/check-english.mjs` must stay clean.
- Pinned tabs are never moved, grouped or unpinned. The batch move starts at `index = pinnedCount`.
- One batch `tabs.move` first, then grouping. Never call `chrome.tabGroups.move`.
- Group colour for a session group is `CHROME_GROUP_COLORS[groupColorIndex(storedGroupId)]`; do not hardcode a colour.
- A stale or dead binding is refused (`session-not-loaded` / `window-gone`), never auto-loaded.
- Tab ids are stable across move/group/ungroup; matching is by exact URL by occurrence.
- Every new test must be proved by mutation (break the line, watch the named test fail, restore, re-run green) before its task commits.
- TDD order in every task: write the failing test, run it, see it fail, then implement.

## Review Focus

- **A pinned tab whose URL is stored in the session**: a reasonable user expects the pinned tab untouched and the stored row treated as "not open". Pinned in Task 1 ("pinned tabs ... never satisfy a stored tab").
- **A URL open more times than the session stores it**: expect the first copies (current order) to take the stored slots and the extra copies to land at the end, not to swap into the session block. Pinned in Task 1 ("matches a duplicate url by occurrence").
- **A Chrome group that mixes session tabs and stray tabs**: expect both halves to end up in their own correct groups (the session half under the stored title, the stray half under its own), never one stealing the other's membership. Pinned by the Task 2 broken/reuse tests and the e2e `Loose` group.
- **A window with nothing to do (already ordered, or only pinned tabs)**: expect no move, no error, no group churn. Pinned in Task 2 ("does not move when the order already matches") and Task 3's reuse test.
- **Chrome silently refusing a move** (the measured pinned-prefix no-op): expect a visible `sort-failed`, never a success toast for a strip that did not change. Pinned in Task 2 ("rejects when the move did not happen") and Task 3 ("maps a silent no-op move to sort-failed").

---

### Task 1: Pure planner `planWindowSort`

**Files:**
- Create: `extension/src/shared/engine/windowSort.ts`
- Test: `extension/src/shared/engine/windowSort.test.ts`

**Interfaces:**
- Consumes: `BackendSession`/`BackendGroup` from `../types`; `CHROME_GROUP_COLORS`, `groupColorIndex` from `../tabGroupColor`; `TAB_GROUP_ID_NONE` from `./maintenance`.
- Produces:
  - `interface SortTab { id: number; url: string; pinned: boolean; groupId: number; index: number }`
  - `interface SortGroup { id: number; title: string; color: string }`
  - `interface SortBlock { tabIds: number[]; group: { title: string; color: string } | null }`
  - `interface WindowSortPlan { pinnedCount: number; targetIds: number[]; blocks: SortBlock[]; strays: number }`
  - `function planWindowSort(input: { session: BackendSession; tabs: SortTab[]; groups: SortGroup[] }): WindowSortPlan`

- [ ] **Step 1: Write the failing tests**

Create `extension/src/shared/engine/windowSort.test.ts`:

```ts
import { planWindowSort, type SortGroup, type SortTab } from './windowSort';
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
```

- [ ] **Step 2: Run the tests to verify they fail**

Run (in `extension/`): `npx jest src/shared/engine/windowSort.test.ts`
Expected: FAIL - `Cannot find module './windowSort'`.

- [ ] **Step 3: Write the planner**

Create `extension/src/shared/engine/windowSort.ts`:

```ts
import type { BackendSession } from '../types';
import { CHROME_GROUP_COLORS, groupColorIndex } from '../tabGroupColor';
import { TAB_GROUP_ID_NONE } from './maintenance';

/** The live window, as the Chrome adapter reports it. */
export interface SortTab {
  id: number;
  url: string;
  pinned: boolean;
  groupId: number;
  index: number;
}

export interface SortGroup {
  id: number;
  title: string;
  color: string;
}

/** One contiguous run of tabs in the target order, with the group it must end up in. */
export interface SortBlock {
  tabIds: number[];
  group: { title: string; color: string } | null;
}

export interface WindowSortPlan {
  pinnedCount: number;
  /** Pinned ids first, then every block, in order. */
  targetIds: number[];
  blocks: SortBlock[];
  strays: number;
}

/**
 * Turns "what the session stores" plus "what the window has" into the flat order the window must
 * end up in (WS1-WS5). Pure: the caller owns Chrome and the backend.
 */
export function planWindowSort({
  session,
  tabs,
  groups,
}: {
  session: BackendSession;
  tabs: SortTab[];
  groups: SortGroup[];
}): WindowSortPlan {
  const ordered = [...tabs].sort((a, b) => a.index - b.index);
  const pinned = ordered.filter((t) => t.pinned);
  const pool = ordered.filter((t) => !t.pinned);
  const used = new Set<number>();

  const sessionBlocks: SortBlock[] = [];
  for (const group of session.groups) {
    const tabIds: number[] = [];
    for (const stored of group.tabs) {
      const hit = pool.find((t) => !used.has(t.id) && t.url === stored.url);
      if (!hit) continue;
      used.add(hit.id);
      tabIds.push(hit.id);
    }
    if (!tabIds.length) continue;
    sessionBlocks.push({
      tabIds,
      group: { title: group.name, color: CHROME_GROUP_COLORS[groupColorIndex(group.id)] },
    });
  }

  // Stray groups follow the session blocks in the order their first tab currently sits, so the
  // strip reads the same way before and after a sort for everything the session does not own.
  const strayGroups = [...groups].sort((a, b) => {
    const first = (id: number) => pool.find((t) => t.groupId === id && !used.has(t.id))?.index ?? -1;
    return first(a.id) - first(b.id);
  });
  const strayBlocks: SortBlock[] = [];
  for (const group of strayGroups) {
    const tabIds = pool.filter((t) => t.groupId === group.id && !used.has(t.id)).map((t) => t.id);
    if (!tabIds.length) continue;
    tabIds.forEach((id) => used.add(id));
    strayBlocks.push({ tabIds, group: { title: group.title, color: group.color } });
  }
  const loose = pool.filter((t) => t.groupId === TAB_GROUP_ID_NONE && !used.has(t.id)).map((t) => t.id);
  loose.forEach((id) => used.add(id));
  if (loose.length) strayBlocks.push({ tabIds: loose, group: null });

  const blocks = [...sessionBlocks, ...strayBlocks];
  return {
    pinnedCount: pinned.length,
    targetIds: [...pinned.map((t) => t.id), ...blocks.flatMap((b) => b.tabIds)],
    blocks,
    strays: strayBlocks.reduce((n, b) => n + b.tabIds.length, 0),
  };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx jest src/shared/engine/windowSort.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Mutation proof**

In `planWindowSort`, change `const pool = ordered.filter((t) => !t.pinned);` to
`const pool = ordered;` - "pinned tabs stay in front and never satisfy a stored tab" must fail.
Restore. Then change `t.url === stored.url` to `t.url !== stored.url` - the ordering and duplicate
tests must fail. Restore and re-run green.

- [ ] **Step 6: Commit**

```bash
git add extension/src/shared/engine/windowSort.ts extension/src/shared/engine/windowSort.test.ts
git commit -m "feat(extension): plan the window sort order"
```

---

### Task 2: `applyWindowSort` over a Chrome adapter

**Files:**
- Modify: `extension/src/shared/engine/windowSort.ts`
- Test: `extension/src/shared/engine/windowSort.apply.test.ts`

**Interfaces:**
- Consumes: `WindowSortPlan`, `SortTab` from Task 1; `TAB_GROUP_ID_NONE` from `./maintenance`.
- Produces:
  - `interface WindowSortAdapter { queryTabs(windowId: number): Promise<SortTab[]>; move(windowId: number, tabIds: number[], index: number): Promise<void>; group(windowId: number, tabIds: number[]): Promise<number>; updateGroup(groupId: number, opts: { title: string; color: string }): Promise<void> }`
  - `interface WindowSortResult { moved: number; grouped: number; strays: number }`
  - `function applyWindowSort(adapter: WindowSortAdapter, windowId: number, plan: WindowSortPlan): Promise<WindowSortResult>`

- [ ] **Step 1: Write the failing tests**

Create `extension/src/shared/engine/windowSort.apply.test.ts`:

```ts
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
  };
  return { adapter, calls };
}

test('moves once, after the pinned prefix, before any grouping', async () => {
  const { adapter, calls } = fake([
    [live(11, { index: 0 }), live(10, { index: 1 })],
    [live(10, { groupId: 9 }), live(11, { groupId: 9 })],
  ]);
  const result = await applyWindowSort(adapter, 1, plan({ pinnedCount: 1, targetIds: [99, 10, 11] }));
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
  await applyWindowSort(
    adapter,
    1,
    plan({ blocks: [{ tabIds: [10, 11], group: null }] }),
  );
  expect(adapter.group).not.toHaveBeenCalled();
  expect(adapter.updateGroup).not.toHaveBeenCalled();
});

test('does nothing at all when there is nothing to sort', async () => {
  const { adapter, calls } = fake([[]]);
  const result = await applyWindowSort(adapter, 1, plan({ targetIds: [], blocks: [], strays: 0 }));
  expect(calls).toEqual(['queryTabs']);
  expect(result).toEqual({ moved: 0, grouped: 0, strays: 0 });
});

test('surfaces a rejected move instead of reporting a sort', async () => {
  const { adapter } = fake([[live(11, { index: 0 }), live(10, { index: 1 })]]);
  (adapter.move as jest.Mock).mockRejectedValue(new Error('move-incomplete'));
  await expect(applyWindowSort(adapter, 1, plan())).rejects.toThrow('move-incomplete');
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/shared/engine/windowSort.apply.test.ts`
Expected: FAIL - `applyWindowSort` is not exported.

- [ ] **Step 3: Implement the adapter-driven apply**

Append to `extension/src/shared/engine/windowSort.ts`:

```ts
/** Everything `applyWindowSort` needs from Chrome; the handler supplies the real calls. */
export interface WindowSortAdapter {
  queryTabs(windowId: number): Promise<SortTab[]>;
  move(windowId: number, tabIds: number[], index: number): Promise<void>;
  group(windowId: number, tabIds: number[]): Promise<number>;
  updateGroup(groupId: number, opts: { title: string; color: string }): Promise<void>;
}

export interface WindowSortResult {
  moved: number;
  grouped: number;
  strays: number;
}

export async function applyWindowSort(
  adapter: WindowSortAdapter,
  windowId: number,
  plan: WindowSortPlan,
): Promise<WindowSortResult> {
  const unpinned = plan.targetIds.slice(plan.pinnedCount);
  const before = await adapter.queryTabs(windowId);
  const current = before
    .filter((t) => !t.pinned)
    .sort((a, b) => a.index - b.index)
    .map((t) => t.id);
  const ordered = current.length === unpinned.length && current.every((id, i) => id === unpinned[i]);

  if (!ordered && unpinned.length) await adapter.move(windowId, plan.targetIds, plan.pinnedCount);
  const after = ordered ? before : await adapter.queryTabs(windowId);
  const groupIdOf = new Map(after.map((t) => [t.id, t.groupId]));

  let grouped = 0;
  for (const block of plan.blocks) {
    if (!block.group) continue;
    const ids = block.tabIds;
    const memberOf = ids.map((id) => groupIdOf.get(id) ?? TAB_GROUP_ID_NONE);
    const only = memberOf[0];
    const sameGroup = memberOf.every((g) => g === only);
    const members = after.filter((t) => t.groupId === only).map((t) => t.id);
    const intact =
      sameGroup &&
      only !== TAB_GROUP_ID_NONE &&
      members.length === ids.length &&
      members.every((id) => ids.includes(id));
    const groupId = intact ? only : await adapter.group(windowId, ids);
    await adapter.updateGroup(groupId, block.group);
    grouped += 1;
  }

  return { moved: unpinned.length, grouped, strays: plan.strays };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx jest src/shared/engine/windowSort.apply.test.ts src/shared/engine/windowSort.test.ts`
Expected: PASS (7 + 7 tests).

- [ ] **Step 5: Mutation proof**

- `const ordered = ...` -> `const ordered = false;` must fail "does not move when the unpinned order already matches".
- `const intact = ...` -> `const intact = true;` must fail "regroups a block whose membership is broken or mixed".
- `if (!block.group) continue;` -> removed, must fail "leaves an ungrouped block ungrouped".
Restore after each and re-run green.

- [ ] **Step 6: Commit**

```bash
git add extension/src/shared/engine/windowSort.ts extension/src/shared/engine/windowSort.apply.test.ts
git commit -m "feat(extension): apply the window sort through an adapter"
```

---

### Task 3: `SORT_SESSION` in the background

**Files:**
- Modify: `extension/src/shared/protocol.ts` (add the message)
- Modify: `extension/src/shared/i18n/messages.ts` (both locales: `error.sortFailed`)
- Modify: `extension/src/shared/i18n/errors.ts` (map `sort-failed`)
- Modify: `extension/src/background/handlers.ts` (adapter + case)
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `planWindowSort`, `applyWindowSort`, `WindowSortAdapter` from Task 1/2; `getBindingForSession` from `../shared/storage`; `apiClientFor(...).getSession(token, sessionId)`.
- Produces: `SORT_SESSION { sessionId: string }` -> `{ ok: true, data: { moved: number; grouped: number; strays: number } }` or `{ ok: false, error: 'session-not-loaded' | 'window-gone' | 'sort-failed' | 'not-authenticated' }`.

- [ ] **Step 1: Write the failing tests**

Append to `extension/src/background/handlers.test.ts` (it already mocks `../shared/chromeAdapter`, `../shared/apiClient` and `../shared/storage`):

```ts
describe('SORT_SESSION', () => {
  const client = () =>
    (jest.requireMock('../shared/apiClient') as any).apiClientFor('http://localhost:3000');

  const setWindow = (
    tabs: Array<{ id: number; url: string; index: number; pinned?: boolean; groupId?: number }>,
    groups: Array<{ id: number; title: string; color: string }> = [],
  ) => {
    (chrome.tabs.query as jest.Mock).mockResolvedValue(
      tabs.map((t) => ({ pinned: false, groupId: -1, ...t })),
    );
    (chrome as any).tabGroups = {
      query: jest.fn().mockResolvedValue(groups),
      update: jest.fn().mockResolvedValue({}),
    };
    (chrome.tabs as any).move = jest.fn().mockResolvedValue(tabs);
    (chrome.tabs as any).group = jest.fn().mockResolvedValue(7);
  };

  test('refuses a session with no bound window', async () => {
    const { getBindingForSession } = jest.requireMock('../shared/storage');
    (getBindingForSession as jest.Mock).mockResolvedValueOnce(undefined);
    const res = await handleMessage({ type: 'SORT_SESSION', sessionId: 's1' });
    expect(res).toEqual({ ok: false, error: 'session-not-loaded' });
    expect(chrome.tabs.move).not.toHaveBeenCalled();
  });

  test('refuses when the bound window is gone or not a normal window', async () => {
    (chrome.windows as any).get = jest.fn().mockResolvedValueOnce(null);
    expect(await handleMessage({ type: 'SORT_SESSION', sessionId: 's1' })).toEqual({
      ok: false,
      error: 'window-gone',
    });
    (chrome.windows as any).get = jest.fn().mockResolvedValueOnce({ id: 1, type: 'popup' });
    expect(await handleMessage({ type: 'SORT_SESSION', sessionId: 's1' })).toEqual({
      ok: false,
      error: 'window-gone',
    });
  });

  test('moves, groups the session block and leaves the stray loose', async () => {
    client().getSession.mockResolvedValueOnce({
      id: 's1',
      name: 'S1',
      updatedAt: 0,
      groups: [
        {
          id: 'g1',
          name: 'Work',
          tabs: [{ id: 't1', title: 'A', url: 'https://a.com', groupId: 'g1' }],
        },
      ],
    });
    setWindow([
      { id: 11, url: 'https://x.com', index: 0 },
      { id: 10, url: 'https://a.com', index: 1 },
    ]);
    const res = await handleMessage({ type: 'SORT_SESSION', sessionId: 's1' });
    expect(res).toEqual({ ok: true, data: { moved: 2, grouped: 1, strays: 1 } });
    expect(chrome.tabs.move).toHaveBeenCalledWith([10, 11], { windowId: 1, index: 0 });
    expect((chrome.tabs as any).group).toHaveBeenCalledWith({
      tabIds: [10],
      createProperties: { windowId: 1 },
    });
    expect((chrome as any).tabGroups.update).toHaveBeenCalledWith(7, {
      title: 'Work',
      color: expect.any(String),
    });
  });

  test('reuses an intact group instead of recreating it', async () => {
    client().getSession.mockResolvedValueOnce({
      id: 's1',
      name: 'S1',
      updatedAt: 0,
      groups: [
        {
          id: 'g1',
          name: 'Work',
          tabs: [{ id: 't1', title: 'A', url: 'https://a.com', groupId: 'g1' }],
        },
      ],
    });
    setWindow([{ id: 10, url: 'https://a.com', index: 0, groupId: 7 }], [
      { id: 7, title: 'Work', color: 'blue' },
    ]);
    const res = await handleMessage({ type: 'SORT_SESSION', sessionId: 's1' });
    expect(res).toEqual({ ok: true, data: { moved: 1, grouped: 1, strays: 0 } });
    expect(chrome.tabs.move).not.toHaveBeenCalled();
    expect((chrome.tabs as any).group).not.toHaveBeenCalled();
    expect((chrome as any).tabGroups.update).toHaveBeenCalledWith(7, {
      title: 'Work',
      color: expect.any(String),
    });
  });

  test('maps a silent no-op move to sort-failed', async () => {
    client().getSession.mockResolvedValueOnce({
      id: 's1',
      name: 'S1',
      updatedAt: 0,
      groups: [
        {
          id: 'g1',
          name: 'Work',
          tabs: [{ id: 't1', title: 'A', url: 'https://a.com', groupId: 'g1' }],
        },
      ],
    });
    setWindow([
      { id: 11, url: 'https://x.com', index: 0 },
      { id: 10, url: 'https://a.com', index: 1 },
    ]);
    (chrome.tabs as any).move = jest.fn().mockResolvedValue([]);
    expect(await handleMessage({ type: 'SORT_SESSION', sessionId: 's1' })).toEqual({
      ok: false,
      error: 'sort-failed',
    });
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/background/handlers.test.ts -t "SORT_SESSION"`
Expected: FAIL - the message is unhandled (`{ ok: false, error: 'unknown message' }`), and TypeScript
rejects the message literal.

- [ ] **Step 3: Add the message and the error catalog entry**

In `extension/src/shared/protocol.ts`, after the `LOAD_SESSION` line:

```ts
  // Sorts the open tabs of the session's bound window to the stored order (WS1-WS11). Refused
  // rather than loaded when the session is dormant.
  | { type: 'SORT_SESSION'; sessionId: string }
```

In `extension/src/shared/i18n/messages.ts`, in the `en` block next to `error.windowGone`:

```ts
  'error.sortFailed': 'Could not sort the window.',
```

and in the `vi` block next to its `error.windowGone`:

```ts
  'error.sortFailed': 'Không thể sắp xếp cửa sổ.',
```

In `extension/src/shared/i18n/errors.ts`, after `'window-gone'`:

```ts
  'sort-failed': 'error.sortFailed',
```

- [ ] **Step 4: Add the Chrome adapter and the handler case**

In `extension/src/background/handlers.ts`, extend the engine import:

```ts
import { applyWindowSort, planWindowSort, type WindowSortAdapter } from '../shared/engine/windowSort';
```

After the `clientUndoAdapter` definition add:

```ts
const windowSortAdapter: WindowSortAdapter = {
  queryTabs: async (windowId) =>
    (await chrome.tabs.query({ windowId })).map((t, i) => ({
      id: t.id ?? -1,
      url: t.url ?? '',
      pinned: t.pinned === true,
      groupId: t.groupId ?? TAB_GROUP_ID_NONE,
      index: t.index ?? i,
    })),
  move: async (windowId, tabIds, index) => {
    const moved = await chrome.tabs.move(tabIds, { windowId, index });
    // Starting inside the pinned prefix resolves with fewer tabs and changes nothing (measured
    // on Edge 156), so a short result is a failed sort, not a successful one.
    if (moved.length !== tabIds.length) throw new Error('move-incomplete');
  },
  group: async (windowId, tabIds) =>
    chrome.tabs.group({ tabIds, createProperties: { windowId } }),
  updateGroup: async (groupId, opts) => {
    await chrome.tabGroups.update(groupId, {
      title: opts.title,
      color: opts.color as chrome.tabGroups.ColorEnum,
    });
  },
};
```

Immediately before `case 'GROUP_ORDER': {` add:

```ts
      case 'SORT_SESSION': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const binding = await getBindingForSession(msg.sessionId);
        if (!binding?.sessionId) return { ok: false, error: 'session-not-loaded' };
        const win = await chrome.windows.get(binding.windowId).catch(() => null);
        if (!win || win.type !== 'normal') return { ok: false, error: 'window-gone' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        try {
          const session = await client.getSession(token, msg.sessionId);
          const [tabs, groups] = await Promise.all([
            windowSortAdapter.queryTabs(binding.windowId),
            chrome.tabGroups.query({ windowId: binding.windowId }).then((gs) =>
              gs.map((g) => ({ id: g.id, title: g.title ?? '', color: g.color ?? 'grey' })),
            ),
          ]);
          const plan = planWindowSort({ session, tabs, groups });
          return {
            ok: true,
            data: await applyWindowSort(windowSortAdapter, binding.windowId, plan),
          };
        } catch {
          return { ok: false, error: 'sort-failed' };
        }
      }
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx jest src/background/handlers.test.ts -t "SORT_SESSION"`
Expected: PASS (5 tests). Then `npx tsc --noEmit` -> 0 errors, and the full file:
`npx jest src/background/handlers.test.ts` -> all green (no existing test regressed).

- [ ] **Step 6: Mutation proof**

- `if (!binding?.sessionId)` -> `if (false)` must fail "refuses a session with no bound window".
- Remove `throw new Error('move-incomplete');` must fail "maps a silent no-op move to sort-failed".
- Replace the whole `try` body's `return` with `return { ok: true }` must fail the grouping test.
Restore after each and re-run green.

- [ ] **Step 7: Commit**

```bash
git add extension/src/shared/protocol.ts extension/src/shared/i18n/messages.ts extension/src/shared/i18n/errors.ts extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): sort a session window from the background"
```

---

### Task 4: Manager button and palette command

**Files:**
- Modify: `extension/src/shared/i18n/messages.ts` (both locales: `sort.aria`, `sort.title`, `sort.done`, `palette.sortSession`)
- Modify: `extension/src/manager/commands.ts`
- Modify: `extension/src/manager/App.tsx`
- Test: `extension/src/manager/commands.test.ts`
- Test: `extension/src/manager/App.test.tsx`

**Interfaces:**
- Consumes: `SORT_SESSION` from Task 3; `errorMessage`; `toast`; `activeId`.
- Produces: `CommandActions.sortSession: () => void`, the command `action:sort-session`, and a topbar button whose accessible name is `sort.aria`.

- [ ] **Step 1: Write the failing tests**

In `extension/src/manager/commands.test.ts`, add `sortSession: jest.fn(),` to the `actions()` fixture
(next to `importSession`), then append:

```ts
test('the palette offers sorting the open window', () => {
  const a = actions();
  const list = buildCommands(ctx({ actions: a }), t);
  expect(byId(list, 'action:sort-session').label).toBe('palette.sortSession');
  byId(list, 'action:sort-session').run();
  expect(a.sortSession).toHaveBeenCalled();
});
```

In `extension/src/manager/App.test.tsx`, append:

```ts
test('Sort sends SORT_SESSION for the selected session and toasts the counts', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'SORT_SESSION') cb?.({ ok: true, data: { moved: 7, grouped: 2, strays: 1 } });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'sort.aria') }));
  await waitFor(() =>
    expect(gChrome.runtime.sendMessage).toHaveBeenCalledWith(
      { type: 'SORT_SESSION', sessionId: 's1' },
      expect.any(Function),
    ),
  );
  expect(
    await screen.findByText(translate('vi', 'sort.done', { tabs: 7, groups: 2 })),
  ).toBeTruthy();
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/manager/commands.test.ts src/manager/App.test.tsx -t "sort"`
Expected: FAIL - unknown key `palette.sortSession` in the type, and no button named `sort.aria`.

- [ ] **Step 3: Add the catalog keys**

In `extension/src/shared/i18n/messages.ts`, `en` block (next to `import.done`):

```ts
  'sort.aria': 'Sort the tabs of this session window',
  'sort.title': 'Put this window in the session order',
  'sort.done': 'Sorted {tabs} tabs into {groups} groups',
  'palette.sortSession': 'Sort the open window...',
```

`vi` block (same positions):

```ts
  'sort.aria': 'Sắp xếp tab của cửa sổ phiên này',
  'sort.title': 'Đưa cửa sổ về đúng thứ tự của phiên',
  'sort.done': 'Đã sắp xếp {tabs} tab thành {groups} nhóm',
  'palette.sortSession': 'Sắp xếp cửa sổ đang mở...',
```

- [ ] **Step 4: Add the palette command**

In `extension/src/manager/commands.ts`, add to `CommandActions`:

```ts
  sortSession: () => void;
```

and in `buildCommands`'s `actionsFirst`, after `action:import-session`:

```ts
    { id: 'action:sort-session', label: t('palette.sortSession'), run: actions.sortSession },
```

- [ ] **Step 5: Add the topbar button and the action**

In `extension/src/manager/App.tsx`:

1. Next to the other `useState` hooks add `const [sorting, setSorting] = useState(false);`.
2. After `importSessionFile`, add:

```ts
  const sortActiveSession = (id: string) => {
    setSorting(true);
    void send({ type: 'SORT_SESSION', sessionId: id })
      .then((res) => {
        if (!res.ok) {
          toast(errorMessage(res.error, t), 'error');
          return;
        }
        const data = res.data as { moved: number; grouped: number };
        toast(t('sort.done', { tabs: data.moved, groups: data.grouped }), 'success');
      })
      .catch((e) => toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error'))
      .finally(() => setSorting(false));
  };
```

3. In the palette `actions` object, after `importSession: () => importRef.current?.click(),`:

```ts
                sortSession: () => {
                  if (activeId) sortActiveSession(activeId);
                },
```

4. In the topbar `.meta` cluster, immediately before the import icon button:

```tsx
            <button
              type="button"
              className="icon-btn"
              aria-label={t('sort.aria')}
              title={t('sort.title')}
              disabled={sorting}
              onClick={() => activeId && sortActiveSession(activeId)}
            >
              <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
                <path d="M40 64h96" />
                <path d="M40 128h176" />
                <path d="M40 192h128" />
              </svg>
            </button>
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx jest src/manager/commands.test.ts src/manager/App.test.tsx` -> PASS.
Then `npx tsc --noEmit` -> 0, and `npx jest src/shared/i18n` (catalog parity) -> PASS.

- [ ] **Step 7: Mutation proof**

- Delete the topbar button -> the App test fails (no accessible name).
- Change `sessionId: id` to `sessionId: ''` -> the App test fails on the exact message.
- Remove the `action:sort-session` entry -> the commands test fails.

- [ ] **Step 8: Commit**

```bash
git add extension/src/shared/i18n/messages.ts extension/src/manager/commands.ts extension/src/manager/commands.test.ts extension/src/manager/App.tsx extension/src/manager/App.test.tsx
git commit -m "feat(extension): sort the session window from the manager"
```

---

### Task 5: End-to-end proof in a real window

**Files:**
- Create: `extension/e2e/sort.spec.ts`

**Interfaces:**
- Consumes: the built extension (`npm run build`), the real backend on `localhost:3000`, `SORT_SESSION` from Task 3, `CHROME_GROUP_COLORS`/`groupColorIndex` from `../src/shared/tabGroupColor`.

- [ ] **Step 1: Write the spec**

Create `extension/e2e/sort.spec.ts`:

```ts
import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync } from 'fs';
import { loadSession } from './support';
import { CHROME_GROUP_COLORS, groupColorIndex } from '../src/shared/tabGroupColor';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API = 'http://localhost:3000';

const W1 = 'https://example.com/sort-work-1';
const W2 = 'https://example.com/sort-work-2';
const R1 = 'https://example.com/sort-read-1';
const R2 = 'https://example.com/sort-read-2';
const PINNED = 'https://example.com/sort-pinned';
const LOOSE = 'https://example.com/sort-loose';
const SESSION_URLS = [W1, W2, R1, R2];

async function api(p: string, init?: RequestInit) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers ?? {}) };
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body };
}

/** Registers a user and seeds two stored groups through the sync endpoint. */
async function seed(email: string) {
  const password = 'password123';
  const reg = await api('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };
  const sess = await api('/sessions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Sort spec' }),
  });
  expect(sess.status).toBe(201);
  const sid = (sess.body as { id: string }).id;
  const nowIso = new Date().toISOString();
  // Real TLD on purpose: the sync DTO is @IsUrl() with require_tld.
  const sync = await api(`/sessions/${sid}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      tabs: [
        { title: 'Work 1', url: W1, groupTitle: 'Work', lastAccessedAt: nowIso },
        { title: 'Work 2', url: W2, groupTitle: 'Work', lastAccessedAt: nowIso },
        { title: 'Read 1', url: R1, groupTitle: 'Reading', lastAccessedAt: nowIso },
        { title: 'Read 2', url: R2, groupTitle: 'Reading', lastAccessedAt: nowIso },
      ],
    }),
  });
  expect(sync.status).toBe(200);
  const detail = await api(`/sessions/${sid}`, { headers: auth });
  const groups = (detail.body as { groups: { id: string; name: string }[] }).groups;
  return { email, password, sid, groups };
}

/** Boots a fresh profile, logs the popup in and loads `sid` into the popup's window. */
async function boot(email: string, password: string, sid?: string) {
  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-sort-'));
  const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: false,
    reducedMotion: 'reduce',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 1280, height: 800 },
  });
  const [sw] = context.serviceWorkers();
  const worker = sw ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }));
  const extId = new URL(worker.url()).host;
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extId}/src/popup/index.html`);
  const login = await popup.evaluate(
    async ({ email, password }) =>
      new Promise<any>((r) =>
        chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, r),
      ),
    { email, password },
  );
  expect(login).toMatchObject({ ok: true });
  if (sid) await loadSession(popup, sid);
  return { context, profileDir, popup };
}

const sort = (popup: any, sessionId: string) =>
  popup.evaluate(
    async (id: string) =>
      new Promise<any>((r) =>
        chrome.runtime.sendMessage({ type: 'SORT_SESSION', sessionId: id } as any, r),
      ),
    sessionId,
  );

test('sorts the open window to the session order without reloading', async () => {
  test.setTimeout(180_000);
  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const { email, password, sid, groups } = await seed(`sort_${uid}@test.com`);
  const { context, profileDir, popup } = await boot(email, password, sid);

  try {
    // Scramble: reading before work, w2 sitting in the Reading group, plus a pinned stray and a
    // stray in its own group - the state a long-lived window drifts into.
    await popup.evaluate(
      async ({ w2Url, r1Url, r2Url, pinnedUrl, looseUrl }) => {
        const tabs = await chrome.tabs.query({});
        const idOf = (u: string) => tabs.find((t) => t.url === u)!.id!;
        const reading = (await chrome.tabGroups.query({})).find((g) => g.title === 'Reading')!;
        await chrome.tabs.move([idOf(r1Url), idOf(r2Url)], { index: 0 });
        await chrome.tabs.group({ tabIds: [idOf(w2Url)], groupId: reading.id });
        const pinned = await chrome.tabs.create({ url: pinnedUrl, active: false });
        await chrome.tabs.update(pinned.id!, { pinned: true });
        const loose = await chrome.tabs.create({ url: looseUrl, active: false });
        const looseGroup = await chrome.tabs.group({
          tabIds: [loose.id!],
          createProperties: { windowId: pinned.windowId },
        });
        await chrome.tabGroups.update(looseGroup, { title: 'Loose', color: 'cyan' });
      },
      { w2Url: W2, r1Url: R1, r2Url: R2, pinnedUrl: PINNED, looseUrl: LOOSE },
    );

    // tabs.create resolves before the navigation commits, so wait for the real urls.
    await expect
      .poll(() => popup.evaluate(async () => (await chrome.tabs.query({})).filter((t) => t.url === LOOSE).length))
      .toBe(1);

    const before: { url: string; pinned: boolean }[] = await popup.evaluate(async () =>
      (await chrome.tabs.query({})).map((t) => ({ url: t.url ?? '', pinned: t.pinned === true })),
    );
    const unpinnedBefore = before.filter((t) => !t.pinned);
    const expectedMoved = unpinnedBefore.length;
    const expectedStrays = unpinnedBefore.filter((t) => !SESSION_URLS.includes(t.url)).length;
    const looseColor = await popup.evaluate(
      async () => (await chrome.tabGroups.query({})).find((g) => g.title === 'Loose')!.color,
    );

    const workPage = context.pages().find((p) => p.url() === W1)!;
    await workPage.evaluate(() => {
      (window as any).__sortProbe = 'kept';
    });

    const res = await sort(popup, sid);
    expect(res).toEqual({
      ok: true,
      data: { moved: expectedMoved, grouped: 2, strays: expectedStrays },
    });

    const tabs: { id: number; url: string; pinned: boolean; groupId: number }[] = await popup.evaluate(
      async () =>
        (await chrome.tabs.query({})).map((t) => ({
          id: t.id!,
          url: t.url ?? '',
          pinned: t.pinned === true,
          groupId: t.groupId ?? -1,
        })),
    );
    const urls = tabs.map((t) => t.url);
    expect(tabs[0]).toMatchObject({ pinned: true, url: PINNED });
    expect(urls.slice(1, 5)).toEqual([W1, W2, R1, R2]);
    // Everything else keeps its relative order, after the session blocks.
    expect(urls.slice(5)).toEqual(
      unpinnedBefore.filter((t) => !SESSION_URLS.includes(t.url)).map((t) => t.url),
    );

    const chromeGroups: { id: number; title: string; color: string }[] = await popup.evaluate(
      async () => (await chrome.tabGroups.query({})).map((g) => ({ id: g.id, title: g.title ?? '', color: g.color })),
    );
    const only = (title: string) => chromeGroups.filter((g) => g.title === title);
    expect(only('Work')).toHaveLength(1);
    expect(only('Reading')).toHaveLength(1);
    expect(only('Loose')).toHaveLength(1);
    const members = (gid: number) => tabs.filter((t) => t.groupId === gid).map((t) => t.url);
    expect(members(only('Work')[0].id)).toEqual([W1, W2]);
    expect(members(only('Reading')[0].id)).toEqual([R1, R2]);
    expect(members(only('Loose')[0].id)).toEqual([LOOSE]);
    expect(only('Loose')[0].color).toBe(looseColor);
    expect(only('Work')[0].color).toBe(
      CHROME_GROUP_COLORS[groupColorIndex(groups.find((g) => g.name === 'Work')!.id)],
    );
    expect(only('Reading')[0].color).toBe(
      CHROME_GROUP_COLORS[groupColorIndex(groups.find((g) => g.name === 'Reading')!.id)],
    );

    // Nothing was reloaded: the page variable survives, and so does the page.
    expect(workPage.url()).toBe(W1);
    expect(await workPage.evaluate(() => (window as any).__sortProbe)).toBe('kept');

    // A second sort is a no-op through the reuse path: order and group ids stay identical.
    const idsBefore = new Map(chromeGroups.map((g) => [g.title, g.id]));
    expect((await sort(popup, sid)).ok).toBe(true);
    const afterSecond: { url: string; groupId: number }[] = await popup.evaluate(async () =>
      (await chrome.tabs.query({})).map((t) => ({ url: t.url ?? '', groupId: t.groupId ?? -1 })),
    );
    expect(afterSecond.map((t) => t.url)).toEqual(urls);
    const chromeGroups2: { id: number; title: string }[] = await popup.evaluate(async () =>
      (await chrome.tabGroups.query({})).map((g) => ({ id: g.id, title: g.title ?? '' })),
    );
    for (const [title, id] of idsBefore) {
      expect(chromeGroups2.find((g) => g.title === title)?.id).toBe(id);
    }
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test('a dormant session is refused, not loaded', async () => {
  test.setTimeout(120_000);
  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const { email, password, sid } = await seed(`sort_dormant_${uid}@test.com`);
  const { context, profileDir, popup } = await boot(email, password);
  try {
    expect(await sort(popup, sid)).toEqual({ ok: false, error: 'session-not-loaded' });
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run the spec**

Run (in `extension/`): `npm run build; npx playwright test e2e/sort.spec.ts`
Expected: PASS (2 tests). This is the round's integration check, not its RED: Tasks 1-4 already
implement the behaviour, so the failing run that proves the spec can fail is the mutation in Step 4.
If it fails with `fetch failed`, the backend container is down - start Docker Desktop and
`docker compose up -d`; that is the environment, not the spec.

- [ ] **Step 3: Read the assertions critically**

Confirm every assertion reads real browser state (`chrome.tabs.query`, `chrome.tabGroups.query`,
the page variable) and that no expected count was hardcoded from the seed: the extension's own tabs
and the launch tab are strays, which is exactly why `expectedMoved`/`expectedStrays` come from the
live snapshot.

- [ ] **Step 4: Mutation proof**

Two mutations, each rebuilt, run, and restored:

1. In the handler adapter's `move`, replace the `chrome.tabs.move(...)` call with nothing - the spec
   must fail at `urls.slice(1, 5)` (the scramble is not undone).
2. In `planWindowSort`, change the session block's `title: group.name` to `title: 'x'` - the spec
   must fail at `expect(only('Work')).toHaveLength(1)`.

Restore, `npm run build`, re-run green.

- [ ] **Step 5: Commit**

```bash
git add extension/e2e/sort.spec.ts
git commit -m "test(extension): sort a real window end to end"
```

---

### Task 6: Documentation and the full gate

**Files:**
- Modify: `AGENTS.md` (History block, and the Owed/not-done note)
- Modify: `docs/decisions.md` only if this round's review reverses a decision

- [ ] **Step 1: Write the History block**

Append to `AGENTS.md` after the load-suspend History block: a "History of the 2026-10-26 window sort
round" block with - the spec and plan paths, decisions WS1-WS11, what shipped, the six measured
Edge 156 facts, the traps hit, the mutation proofs, and the final counts read from output.

- [ ] **Step 2: Run the whole gate**

```bash
cd extension
npx jest
npx tsc --noEmit
npm run build
npx playwright test
cd ..
node scripts/check-english.mjs
node scripts/check-english.test.mjs
git diff --stat -- backend ai-service
```

Expected: jest all green (694 + ~20 new), tsc 0, build OK, Playwright 26/26 (24 + 2), guard clean
(274 files + the new spec, self-test passes), and an empty `backend`/`ai-service` diff. Record the
numbers actually printed; do not copy these placeholders.

- [ ] **Step 3: Commit**

```bash
git add AGENTS.md docs/decisions.md
git commit -m "docs: record the window sort round"
```

---

## Execution notes

- Run unit tests from `extension/`; the English guard from the repo root.
- `npm run build` must precede any `npx playwright test`; the specs load `dist`.
- Docker Desktop and `docker compose up -d` are a prerequisite for the e2e only.
- The manager's own tab and the popup tab are strays and are moved to the end by design (WS10); the
  e2e dispatches from the popup and computes expected counts from the live snapshot so the extra
  extension tabs cannot make it brittle.
- Do not add `chrome.tabGroups.move` (WS7); it throws when the index lands inside the pinned prefix.

# Session Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use
> checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make a window binding mean "this session is loaded here", so loading a session swaps the
window's tabs, sessions stay independent across windows, and switching away never deletes the
outgoing session.

**Architecture:** A binding gains an `observedUrls` set; cleanup only deletes rows that were seen
open in that session's window and then closed there. Every live operation (`capture`, `GET_STATE`,
cleanup, restore, keep, close, maintenance, history) resolves one session's bound window. A new pure
`planLoad` computes the close/keep/open set, and `LOAD_SESSION` saves the outgoing session and any
strays before it closes anything.

**Tech Stack:** TypeScript, React, Chrome MV3, Jest + ts-jest, Playwright, NestJS backend (not
changed).

**Spec:** `docs/superpowers/specs/2026-10-19-session-workspace-design.md`

## Global Constraints

- Work from `extension/` for all commands except the English guard (`node scripts/check-english.mjs`
  from the repo root).
- Every task: RED first, run the failing test, then GREEN, then the full Jest suite, then commit.
  Never report a task done without reading the command output.
- All code, comments, test names and commit messages are English. The only Vietnamese in the repo
  is inside `src/shared/i18n/messages.ts`; this plan therefore gives the `en` value for every new
  key and says "author the vi value in the catalog", never quoting it.
- Do not change `backend/` or `ai-service/`; the client remains the only authority for window state.
- `chrome.runtime.sendMessage` is always called with a callback.
- New catalog keys must exist in both `en` and `vi`; `catalogParity.test.ts` enforces it.
- Never use PowerShell `Set-Content`/`Add-Content`/`>` for source files.
- Before a commit: `npx jest`, `npx tsc --noEmit`, and (from the repo root)
  `node scripts/check-english.mjs`. Playwright runs in Task 16 and after any task that changes a
  real browser path.

## Review Focus

These are the inputs the spec implies but no single test owns; each line is pinned in the task
named after it.

1. **A second window's tab is captured into the wrong session** — capture must use the sender or the
   binding's window, never `windows.getCurrent()` (Task 4).
2. **Loading a session with zero overlapping tabs closes the outgoing session's rows on the next
   sweep** — the observed-set guard must survive a switch with no shared URL (Tasks 3, 11).
3. **A duplicate copy of a target URL** — one copy is reused, the others must stay open and must not
   be counted as missing (Tasks 2, 11).
4. **A stale binding after the browser restarts** — no tab may be auto-opened or auto-closed; all
   sessions are dormant (Task 13).
5. **A dormant session in the History panel** — Undo/Redo must not reopen its tabs in the current
   window (Task 9).

---

### Task 1: Data model and per-session storage

**Files:**
- Modify: `extension/src/shared/types.ts:58-63,103-113`
- Modify: `extension/src/shared/storage.ts`
- Test: `extension/src/shared/storage.test.ts`

**Interfaces:**
- Produces: `WindowBinding.observedUrls?: string[]`, `ClientHistoryEntry.sessionId?: string`,
  `getBindingForWindow`, `getBindingForSession`, `removeBindingForWindow`, `clearAllBindings`,
  `getKeepBySession`, `getSessionKeep`, `setSessionKeep`, `seedSessionKeep`,
  `getSessionClosedSince`, `setSessionClosedSince`, `getMaintenanceBySession`, `setSessionReport`.
- Consumes: the existing `getBindings`/`setBindings`, `getKeepTabUrls`.

- [ ] **Step 1: Write the failing storage tests**

Add to `extension/src/shared/storage.test.ts`:

```ts
import {
  getBindingForWindow, getBindingForSession, clearAllBindings, getSessionKeep,
  setSessionKeep, seedSessionKeep, getSessionClosedSince, setSessionClosedSince,
  getMaintenanceBySession, setSessionReport,
} from './storage';

test('session keep round-trips and leaves other sessions alone', async () => {
  await setSessionKeep('s1', ['https://b.com', 'https://a.com', 'https://b.com']);
  await setSessionKeep('s2', ['https://c.com']);
  expect(await getSessionKeep('s1')).toEqual(['https://a.com', 'https://b.com']);
  expect(await getSessionKeep('s2')).toEqual(['https://c.com']);
});

test('seedSessionKeep intersects the legacy keep set once, then stops seeding', async () => {
  await setKeepTabUrls(['https://a.com', 'https://other.com']);
  await seedSessionKeep('s1', ['https://a.com', 'https://b.com']);
  expect(await getSessionKeep('s1')).toEqual(['https://a.com']);
  await setKeepTabUrls(['https://a.com', 'https://b.com']);
  await seedSessionKeep('s1', ['https://a.com', 'https://b.com']);
  expect(await getSessionKeep('s1')).toEqual(['https://a.com']); // existing key wins
});

test('closedSinceBySession round-trips per session', async () => {
  await setSessionClosedSince('s1', { 'https://a.com': 1 });
  await setSessionClosedSince('s2', { 'https://b.com': 2 });
  expect(await getSessionClosedSince('s1')).toEqual({ 'https://a.com': 1 });
  expect(await getSessionClosedSince('s2')).toEqual({ 'https://b.com': 2 });
  expect(await getSessionClosedSince('s3')).toEqual({});
});

test('maintenanceBySession caps at the ten most recent reports', async () => {
  for (let i = 0; i < 12; i++) {
    await setSessionReport(`s${i}`, {
      duplicates: [], staleTabs: [], staleThresholdDays: 30, generatedAt: i, liveDuplicates: [],
    });
  }
  const map = await getMaintenanceBySession();
  expect(Object.keys(map)).toHaveLength(10);
  expect(map.s0).toBeUndefined();
  expect(map.s1).toBeUndefined();
  expect(map.s11).toBeDefined();
});

test('binding lookups ignore a null sessionId and clearAllBindings empties the store', async () => {
  await chrome.storage.local.set({
    windowBindings: [
      { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
      { windowId: 2, sessionId: null, dirty: false, lastSyncAt: null },
    ],
  });
  expect(await getBindingForWindow(1)).toMatchObject({ sessionId: 's1' });
  expect(await getBindingForSession('s1')).toMatchObject({ windowId: 1 });
  expect(await getBindingForSession('nope')).toBeNull();
  await clearAllBindings();
  expect((await chrome.storage.local.get('windowBindings')).windowBindings).toEqual([]);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/shared/storage.test.ts`
Expected: FAIL — the new functions are not exported.

- [ ] **Step 3: Implement the model and helpers**

`types.ts`:

```ts
export interface WindowBinding {
  windowId: number;
  sessionId: string | null;
  dirty: boolean;
  lastSyncAt: number | null;
  /** http(s) urls observed open in this bound window since the load (W1/W5). */
  observedUrls?: string[];
}

export interface ClientHistoryEntry {
  id: string;
  kind: ClientActionKind;
  tabIds: number[];
  tabs: { url: string; windowId: number }[];
  createdAt: number;
  /** The loaded session this mutation belongs to; absent on pre-workspace entries (W11). */
  sessionId?: string;
}
```

`storage.ts` (add below the existing binding helpers):

```ts
import type { MaintenanceReport } from './engine/maintenance';

type StringMap = Record<string, string[]>;
type ClosedMap = Record<string, Record<string, number>>;
type ReportMap = Record<string, MaintenanceReport>;

async function objectRecord<T>(key: string): Promise<Record<string, T>> {
  const value = (await chrome.storage.local.get(key))[key];
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, T>)
    : {};
}

export const getKeepBySession = () => objectRecord<string[]>('keepBySession');

export const getSessionKeep = async (sessionId: string): Promise<string[]> =>
  (await getKeepBySession())[sessionId] ?? [];

export const setSessionKeep = async (sessionId: string, urls: string[]) => {
  const map = await getKeepBySession();
  await chrome.storage.local.set({
    keepBySession: { ...map, [sessionId]: [...new Set(urls)].sort() } satisfies StringMap,
  });
};

/** Seeds a session's keep set from the legacy global set exactly once (W6). */
export const seedSessionKeep = async (sessionId: string, sessionUrls: string[]): Promise<string[]> => {
  const map = await getKeepBySession();
  if (sessionId in map) return map[sessionId];
  const legacy = await getKeepTabUrls();
  const seeded = legacy.filter((u) => sessionUrls.includes(u));
  await setSessionKeep(sessionId, seeded);
  return seeded;
};

export const getSessionClosedSince = async (sessionId: string): Promise<Record<string, number>> =>
  (await objectRecord<Record<string, number>>('closedSinceBySession'))[sessionId] ?? {};

export const setSessionClosedSince = async (sessionId: string, value: Record<string, number>) => {
  const map = await objectRecord<Record<string, number>>('closedSinceBySession');
  await chrome.storage.local.set({
    closedSinceBySession: { ...map, [sessionId]: value } satisfies ClosedMap,
  });
};

export const getMaintenanceBySession = () => objectRecord<MaintenanceReport>('maintenanceBySession');

export const setSessionReport = async (sessionId: string, report: MaintenanceReport) => {
  const map = await getMaintenanceBySession();
  const next = Object.entries({ ...map, [sessionId]: report })
    .sort((a, b) => (b[1].generatedAt ?? 0) - (a[1].generatedAt ?? 0))
    .slice(0, 10);
  await chrome.storage.local.set({ maintenanceBySession: Object.fromEntries(next) });
};

export const getBindingForWindow = async (windowId: number): Promise<WindowBinding | null> =>
  (await getBindings()).find((b) => b.windowId === windowId) ?? null;

export const getBindingForSession = async (sessionId: string): Promise<WindowBinding | null> =>
  (await getBindings()).find((b) => b.sessionId === sessionId) ?? null;

export const removeBindingForWindow = async (windowId: number) => {
  await setBindings((await getBindings()).filter((b) => b.windowId !== windowId));
};

export const clearAllBindings = async () => chrome.storage.local.set({ windowBindings: [] });
```

- [ ] **Step 4: Run the tests and the type check**

Run: `npx jest src/shared/storage.test.ts; npx tsc --noEmit`
Expected: PASS; 0 type errors.

- [ ] **Step 5: Commit**

```bash
git add extension/src/shared/types.ts extension/src/shared/storage.ts extension/src/shared/storage.test.ts
git commit -m "feat(extension): add per-session workspace state"
```

---

### Task 2: Pure load and observe engine

**Files:**
- Create: `extension/src/shared/engine/load.ts`
- Test: `extension/src/shared/engine/load.test.ts`

**Interfaces:**
- Produces:
  - `isHttpUrl(url?: string): url is string`
  - `planLoad({ targetUrls, windowTabs, fromBound }): { close: number[]; keep: number[]; open: string[]; strays: number[] }`
  - `observeWindow({ previous, windowUrls, closedSince }): { observed: string[]; closedSince: Record<string, number> }`
- Consumes: nothing.

- [ ] **Step 1: Write the failing engine tests**

Create `extension/src/shared/engine/load.test.ts`:

```ts
import { observeWindow, planLoad } from './load';

const tabs = [
  { id: 1, url: 'https://shared.com' },
  { id: 2, url: 'https://only-target.com' },
  { id: 3, url: 'https://stray.com' },
  { id: 4, url: 'chrome-extension://abc/manager.html' },
  { id: 5, url: 'https://stray.com' },
];

test('a bound window reuses shared urls, opens missing ones and closes every non-target tab', () => {
  expect(planLoad({
    targetUrls: ['https://shared.com', 'https://only-target.com', 'https://new.com'],
    windowTabs: tabs,
    fromBound: true,
  })).toEqual({
    close: [3, 5],
    keep: [1],
    open: ['https://new.com', 'https://only-target.com'],
    strays: [],
  });
});

test('an unbound window reports strays but keeps them out of the close set decision', () => {
  expect(planLoad({
    targetUrls: ['https://shared.com'],
    windowTabs: tabs,
    fromBound: false,
  })).toMatchObject({ close: [2, 3, 5], keep: [1], open: [], strays: [2, 3, 5] });
});

test('a second copy of a target url is neither reused nor closed', () => {
  const plan = planLoad({
    targetUrls: ['https://a.com'],
    windowTabs: [{ id: 1, url: 'https://a.com' }, { id: 2, url: 'https://a.com' }],
    fromBound: true,
  });
  expect(plan.keep).toEqual([1]);
  expect(plan.close).toEqual([]);
  expect(plan.open).toEqual([]);
});

test('non-http tabs and empty urls are never touched', () => {
  const plan = planLoad({
    targetUrls: [],
    windowTabs: [{ id: 1, url: 'chrome://newtab/' }, { id: 2 }, { id: 3, url: '' }],
    fromBound: true,
  });
  expect(plan).toEqual({ close: [], keep: [], open: [], strays: [] });
});

test('observeWindow only grows and prunes a reopened url from closedSince', () => {
  expect(observeWindow({
    previous: ['https://old.com', 'https://open.com'],
    windowUrls: ['https://open.com', 'https://new.com'],
    closedSince: { 'https://old.com': 10, 'https://open.com': 20 },
  })).toEqual({
    observed: ['https://old.com', 'https://open.com', 'https://new.com'],
    closedSince: { 'https://old.com': 10 },
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx jest src/shared/engine/load.test.ts`
Expected: FAIL — Cannot find module `./load`.

- [ ] **Step 3: Implement the engine**

```ts
export const isHttpUrl = (url?: string): url is string => !!url && /^https?:\/\//.test(url);

export interface WindowTab {
  id: number;
  url?: string;
}

export interface LoadPlan {
  /** Every non-target http(s) tab id, used when the strays are already saved or discarded. */
  close: number[];
  /** One tab id per target url that is already open. */
  keep: number[];
  /** Target urls with no open copy. */
  open: string[];
  /** Non-target tab ids in an unbound window; always empty for a bound one. */
  strays: number[];
}

export function planLoad(input: {
  targetUrls: string[];
  windowTabs: WindowTab[];
  fromBound: boolean;
}): LoadPlan {
  const target = [...new Set(input.targetUrls.filter(isHttpUrl))];
  const targetSet = new Set(target);
  const keep: number[] = [];
  const open: string[] = [];
  const strays: number[] = [];
  const close: number[] = [];
  const seen = new Set<string>();

  for (const tab of input.windowTabs) {
    if (typeof tab.id !== 'number' || !isHttpUrl(tab.url)) continue;
    if (targetSet.has(tab.url)) {
      // Only the first copy is reused; extra copies are left alone (a load never closes one).
      if (!seen.has(tab.url)) {
        seen.add(tab.url);
        keep.push(tab.id);
      }
      continue;
    }
    strays.push(tab.id);
    close.push(tab.id);
  }

  for (const url of target) if (!seen.has(url)) open.push(url);
  return { close, keep, open, strays: input.fromBound ? [] : strays };
}

export function observeWindow(input: {
  previous: string[];
  windowUrls: string[];
  closedSince: Record<string, number>;
}): { observed: string[]; closedSince: Record<string, number> } {
  const open = new Set(input.windowUrls.filter(isHttpUrl));
  const observed = [...new Set([...input.previous, ...open])];
  const closedSince = { ...input.closedSince };
  for (const url of open) delete closedSince[url];
  return { observed, closedSince };
}
```

- [ ] **Step 4: Run the tests and the type check**

Run: `npx jest src/shared/engine/load.test.ts; npx tsc --noEmit`
Expected: PASS; 0 type errors.

- [ ] **Step 5: Commit**

```bash
git add extension/src/shared/engine/load.ts extension/src/shared/engine/load.test.ts
git commit -m "feat(extension): add the pure load planner"
```

---

### Task 3: Observed-set cleanup and per-session cleanup state

**Files:**
- Modify: `extension/src/shared/engine/cleanup.ts`
- Test: `extension/src/shared/engine/cleanup.test.ts`
- Modify: `extension/src/background/handlers.ts:98-124,321-364,519-530`
- Test: `extension/src/background/handlers.test.ts:382-549`

**Interfaces:**
- Consumes: `observeWindow`, `getSessionKeep`/`seedSessionKeep`, `getSessionClosedSince`,
  `setSessionClosedSince`, `getBindingForSession`, `isHttpUrl`.
- Produces: `CleanupInput.observedUrls: string[]`;
  `cleanupSession(token, client, session, binding: WindowBinding | null): Promise<number>` (no
  cleanup when the binding is null, i.e. the session is dormant).

- [ ] **Step 1: Write the failing engine test and update the fixture**

In `cleanup.test.ts`, every existing `planCleanup({ ... })` call gains
`observedUrls: existing.map((t) => t.url)`, except the new case below. Add:

```ts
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
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx jest src/shared/engine/cleanup.test.ts`
Expected: FAIL — `observedUrls` is not part of `CleanupInput` / the row is deleted.

- [ ] **Step 3: Implement the guard**

```ts
export interface CleanupInput {
  existing: { id: string; url: string }[];
  openUrls: string[];
  keepUrls: string[];
  closedSince: Record<string, number>;
  /** Urls seen open in this session's window since the load (W5). */
  observedUrls: string[];
  now: number;
  graceMs?: number;
}

export function planCleanup(input: CleanupInput): CleanupResult {
  const graceMs = input.graceMs ?? GRACE_MS;
  const open = new Set(input.openUrls);
  const keep = new Set(input.keepUrls);
  const observed = new Set(input.observedUrls);
  // ...existing loop, with one new first line:
  for (const tab of input.existing) {
    if (!observed.has(tab.url)) continue;
    if (open.has(tab.url)) continue;
    if (keep.has(tab.url)) continue;
    // ...unchanged
  }
}
```

- [ ] **Step 4: Rewrite `cleanupSession` and its two call sites**

Replace the function at `handlers.ts:98-124` with:

```ts
async function cleanupSession(
  token: string,
  client: ApiClient,
  session: { groups: { tabs: { id: string; url: string }[] }[] },
  binding: WindowBinding | null,
): Promise<number> {
  // Dormant sessions are never cleaned (W5): no binding means no live window to observe.
  if (!binding?.sessionId) return 0;
  const sessionId = binding.sessionId;
  let open: chrome.tabs.Tab[] = [];
  try {
    open = await chrome.tabs.query({ windowId: binding.windowId });
  } catch {
    return 0;
  }
  const openUrls = [...new Set(open.map((t) => t.url ?? '').filter(isHttpUrl))];
  const existing = session.groups.flatMap((g) => g.tabs.map((t) => ({ id: t.id, url: t.url })));
  const keepUrls = await seedSessionKeep(sessionId, existing.map((t) => t.url));
  const previousClosed = await getSessionClosedSince(sessionId);
  const { observed, closedSince } = observeWindow({
    previous: binding.observedUrls ?? [],
    windowUrls: openUrls,
    closedSince: previousClosed,
  });
  const { toDelete, closedSinceNext } = planCleanup({
    existing,
    openUrls,
    keepUrls,
    closedSince,
    observedUrls: observed,
    now: Date.now(),
  });
  await setSessionClosedSince(sessionId, closedSinceNext);
  // A legacy binding starts with no observedUrls: this first pass observes the window and
  // deletes nothing, because every observed url is open (W5/W14).
  await setBindings(
    (await getBindings()).map((b) =>
      b.windowId === binding.windowId ? { ...b, observedUrls: observed } : b,
    ),
  );
  for (const id of toDelete) {
    try {
      await client.deleteTab(token, id, 'cleanup');
    } catch {
      // skip: cleanup must not fail capture/sync, retry on the next pass
    }
  }
  if (toDelete.length) await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
  return toDelete.length;
}
```

At `CAPTURE_NOW` the call becomes `await cleanupSession(token, client, session, binding)`.
At `GET_SESSION`, resolve the binding first:

```ts
const binding = await getBindingForSession(msg.sessionId);
const session = await client.getSession(token, msg.sessionId);
await cleanupSession(token, client, session, binding);
```

- [ ] **Step 5: Update the cleanup handler tests**

In `handlers.test.ts:449-549` replace the legacy state setup:
- `keepTabUrls: [...]` becomes `keepBySession: { s1: [...] }`;
- `closedSince: {...}` becomes `closedSinceBySession: { s1: {...} }`;
- each test that expects a deletion also seeds the binding's observed set, because the mocked
  `getBindings` does not read storage:

```ts
const { getBindings } = jest.requireMock('../shared/storage');
(getBindings as jest.Mock).mockResolvedValueOnce([
  { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null, observedUrls: ['https://old.com'] },
]);
```

For the "newly closed" test, observe `https://new.com`; for the kept test, observe
`https://keep.com`. Add one new handler test:

```ts
test('GET_SESSION does not clean a dormant session', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['old']));
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  await chrome.storage.local.set({
    closedSinceBySession: { s1: { 'https://old.com': Date.now() - 121_000 } },
  });
  const { getBindingForSession } = jest.requireMock('../shared/storage');
  (getBindingForSession as jest.Mock).mockResolvedValueOnce(null);
  (client.deleteTab as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(client.deleteTab).not.toHaveBeenCalled();
});
```

- [ ] **Step 6: Run the focused tests, then the whole suite**

Run: `npx jest src/shared/engine/cleanup.test.ts src/background/handlers.test.ts; npx jest; npx tsc --noEmit`
Expected: PASS; 0 type errors.

- [ ] **Step 7: Commit**

```bash
git add extension/src/shared/engine/cleanup.ts extension/src/shared/engine/cleanup.test.ts extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "fix(extension): only clean tabs observed in the session window"
```

---

### Task 4: Window plumbing and per-binding capture

**Files:**
- Modify: `extension/src/background/index.ts:8-15`
- Modify: `extension/src/background/alarms.ts`
- Modify: `extension/src/background/handlers.ts:275,321-364`
- Modify: `extension/src/shared/protocol.ts:4`
- Test: `extension/src/background/handlers.test.ts`
- Test: `extension/src/background/alarms.test.ts` (new)

**Interfaces:**
- Produces: `handleMessage(msg: UiToSw, senderWindowId?: number)`; every handler that needs a
  window resolves it as `msg.windowId ?? senderWindowId ?? (await windows.getCurrent()).id`.
- Consumes: `getBindingForWindow`, `removeBindingForWindow`, `isHttpUrl`.

- [ ] **Step 1: Write the failing tests**

Create `extension/src/background/alarms.test.ts`:

```ts
import { flushIfDirty } from './alarms';
import { getBindings, getBuffer, getSettings } from '../shared/storage';

jest.mock('../shared/storage', () => ({
  getSettings: jest.fn(),
  getBuffer: jest.fn(),
  getBindings: jest.fn(),
}));

beforeEach(() => jest.clearAllMocks());

test('flushIfDirty captures every dirty binding, then flushes', async () => {
  (getSettings as jest.Mock).mockResolvedValue({ captureMode: 'auto', snapshotIntervalSec: 60 });
  (getBuffer as jest.Mock).mockResolvedValue([]);
  (getBindings as jest.Mock).mockResolvedValue([
    { windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: null },
    { windowId: 2, sessionId: 's2', dirty: true, lastSyncAt: null },
    { windowId: 3, sessionId: 's3', dirty: false, lastSyncAt: null },
  ]);
  const dispatch = jest.fn().mockResolvedValue({ ok: true });
  await flushIfDirty(dispatch);
  expect(dispatch.mock.calls.map((c) => c[0])).toEqual([
    { type: 'CAPTURE_NOW', windowId: 1 },
    { type: 'CAPTURE_NOW', windowId: 2 },
    { type: 'SYNC_FLUSH' },
  ]);
});
```

Add to `handlers.test.ts`:

```ts
test('CAPTURE_NOW uses the sender window, not the focused window', async () => {
  const { chromeAdapter } = await import('../shared/chromeAdapter');
  (chrome.windows.getCurrent as jest.Mock).mockResolvedValue({ id: 999 });
  await handleMessage({ type: 'CAPTURE_NOW' }, 1);
  expect(chromeAdapter.queryWindowTabs).toHaveBeenCalledWith(1);
  expect(chrome.windows.getCurrent).not.toHaveBeenCalled();
});

test('CAPTURE_NOW removes a binding whose window is gone', async () => {
  const { chromeAdapter } = await import('../shared/chromeAdapter');
  (chromeAdapter.queryWindowTabs as jest.Mock).mockRejectedValueOnce(new Error('No window'));
  (chrome.windows as any).get = jest.fn().mockRejectedValueOnce(new Error('No window'));
  const { getBindings } = jest.requireMock('../shared/storage');
  getBindings.mockResolvedValueOnce([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
  ]);
  const res = await handleMessage({ type: 'CAPTURE_NOW' }, 1);
  expect(res).toEqual({ ok: false, error: 'window-gone' });
  const stored = (await chrome.storage.local.get('windowBindings')).windowBindings;
  expect(stored).toEqual([]);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx jest src/background/alarms.test.ts src/background/handlers.test.ts -t "CAPTURE_NOW uses|flushIfDirty captures|window is gone"`
Expected: FAIL — the alarm still dispatches one capture, and `handleMessage` ignores the sender.

- [ ] **Step 3: Pass the sender and resolve the window**

`index.ts`:

```ts
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handleMessage(msg, sender.tab?.windowId).then(sendResponse);
  return true;
});
```

`handlers.ts`:

```ts
export async function handleMessage(msg: UiToSw, senderWindowId?: number): Promise<SwResponse> {
```

At the top of `CAPTURE_NOW` (after the token check):

```ts
const settings = await getSettings();
const windowId =
  msg.windowId ?? senderWindowId ?? (await chrome.windows.getCurrent()).id ?? -1;
const bindings = await getBindings();
const binding = bindings.find((b) => b.windowId === windowId) ?? null;
if (!binding?.sessionId) return { ok: false, error: 'no-session-binding' };
if (msg.sessionId && msg.sessionId !== binding.sessionId) {
  return { ok: false, error: 'no-session-binding' };
}
const sessionId = binding.sessionId;
let tabs;
try {
  tabs = await captureWindow(chromeAdapter, windowId);
} catch (e) {
  if (!(await chrome.windows.get(windowId).catch(() => null))) {
    await removeBindingForWindow(windowId);
    await syncBadge();
    return { ok: false, error: 'window-gone' };
  }
  throw e;
}
```

Replace the rest of the handler's `win.id` usages with `windowId`; `setBindings` stores
`{ ...b, dirty: false, lastSyncAt: Date.now() }` for that window; the cleanup call passes
`binding`. Add `windowId?: number` to the `CAPTURE_NOW` protocol member and import
`getBindingForSession`, `removeBindingForWindow`.

- [ ] **Step 4: Rewrite the alarm**

```ts
export async function flushIfDirty(dispatch: Dispatch): Promise<void> {
  const settings = await getSettings();
  const buffer = await getBuffer();
  if (buffer.length > 0) await dispatch({ type: 'SYNC_FLUSH' });
  if (settings.captureMode !== 'auto') return;
  const bindings = await getBindings();
  for (const binding of bindings.filter((b) => b.dirty)) {
    await dispatch({ type: 'CAPTURE_NOW', windowId: binding.windowId });
  }
  await dispatch({ type: 'SYNC_FLUSH' });
}
```

Add `getBindings` to the alarm's imports.

- [ ] **Step 5: Run the focused tests, then the whole suite**

Run: `npx jest src/background/alarms.test.ts src/background/handlers.test.ts; npx jest; npx tsc --noEmit`
Expected: PASS; 0 type errors. If an existing CAPTURE_NOW test now hits the `windows.get` fallback,
give `chrome.windows.get` a resolving mock in `beforeEach`.

- [ ] **Step 6: Commit**

```bash
git add extension/src/background/index.ts extension/src/background/alarms.ts extension/src/background/alarms.test.ts extension/src/background/handlers.ts extension/src/background/handlers.test.ts extension/src/shared/protocol.ts
git commit -m "fix(extension): capture the window that owns the binding"
```

---

### Task 5: Per-session state payload

**Files:**
- Modify: `extension/src/shared/protocol.ts:56-66`
- Modify: `extension/src/background/handlers.ts:278-320,461-467`
- Modify: `extension/src/manager/App.tsx:158-159,470-480`
- Test: `extension/src/background/handlers.test.ts`
- Test: `extension/src/manager/App.test.tsx`
- Test: `extension/src/popup/App.test.tsx`, `extension/src/popup/QuickActions.test.tsx`

**Interfaces:**
- Produces: `StatePayload.openUrlsBySession: Record<string, string[]>` and
  `StatePayload.keepBySession: Record<string, string[]>` (both replace `openUrls`/`keepUrls`).
- Consumes: `getKeepBySession`, `isHttpUrl`.

- [ ] **Step 1: Write the failing handler tests**

Replace the two payload tests (`handlers.test.ts:164-168,435-440`) with:

```ts
test('GET_STATE returns open urls per loaded session, not per url', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 10, url: 'https://a.com' }]);
  const res = await handleMessage({ type: 'GET_STATE' });
  expect(res.ok).toBe(true);
  expect((res as any).data.openUrlsBySession).toEqual({ s1: ['https://a.com'] });
});

test('GET_STATE returns keep urls per session', async () => {
  await chrome.storage.local.set({ keepBySession: { s1: ['https://b.com', 'https://a.com'] } });
  const res = await handleMessage({ type: 'GET_STATE' });
  expect((res as any).data.keepBySession.s1).toEqual(['https://a.com', 'https://b.com']);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx jest src/background/handlers.test.ts -t "per loaded session|keep urls per session"`
Expected: FAIL — `openUrlsBySession`/`keepBySession` are undefined.

- [ ] **Step 3: Change the payload and the handler**

`protocol.ts`:

```ts
export interface StatePayload {
  settings: Settings;
  bindings: WindowBinding[];
  /** Loaded session id -> the http(s) urls open in its bound window. */
  openUrlsBySession: Record<string, string[]>;
  keepBySession: Record<string, string[]>;
  tokenPresent: boolean;
  dirty: boolean;
  sessions: SessionMeta[];
  currentWindowId: number;
  groupCount: number;
}
```

`GET_STATE`:

```ts
const windowId = senderWindowId ?? (await chrome.windows.getCurrent()).id ?? -1;
const bindings = await getBindings();
const openUrlsBySession: Record<string, string[]> = {};
await Promise.all(
  bindings.map(async (b) => {
    if (!b.sessionId) return;
    const tabs = await chrome.tabs.query({ windowId: b.windowId }).catch(() => []);
    openUrlsBySession[b.sessionId] = [
      ...new Set(tabs.map((t) => t.url ?? '').filter(isHttpUrl)),
    ];
  }),
);
const keepBySession = await getKeepBySession();
const activeBinding = bindings.find((b) => b.windowId === windowId);
const data: StatePayload = {
  settings,
  bindings,
  tokenPresent,
  sessions,
  currentWindowId: windowId,
  groupCount: activeSession?.groupCount ?? 0,
  openUrlsBySession,
  keepBySession,
  dirty: bindings.some((b) => b.dirty),
};
```

`RESTORE` currently reads `(state.data as StatePayload).openUrls`; while it is being moved to a
window-scoped implementation in Task 8, replace that read with the session's window query now:

```ts
const binding = await getBindingForSession(msg.sessionId);
if (!binding?.sessionId) return { ok: false, error: 'session-not-loaded' };
const openTabs = await chrome.tabs.query({ windowId: binding.windowId }).catch(() => []);
const openUrls = [...new Set(openTabs.map((t) => t.url ?? '').filter(isHttpUrl))];
const groups = planRestore(session, openUrls, msg.mode);
const win = { id: binding.windowId };
```

Remove the now-unused `GET_STATE` call in `RESTORE`; keep the rest of its cursor logic.

- [ ] **Step 4: Update the UI consumers and fixtures**

`manager/App.tsx`:

```ts
const openUrls = state.openUrlsBySession[activeId ?? ''] ?? [];
const keepUrls = state.keepBySession[activeId ?? ''] ?? [];
```

Pass them to `SessionDetail`. In `App.test.tsx`, `openUrls`/`keepUrls` in the fixture become
`openUrlsBySession: { s1: openUrls }` / `keepBySession: { s1: keepUrls }` (use the fixture's actual
session id); tests that mutate `openUrls` keep working. Do the same in `popup/App.test.tsx` and
`popup/QuickActions.test.tsx`.

- [ ] **Step 5: Run the focused tests, the whole suite, and the type check**

Run: `npx jest src/background/handlers.test.ts src/manager/App.test.tsx src/popup; npx jest; npx tsc --noEmit`
Expected: PASS; 0 type errors.

- [ ] **Step 6: Commit**

```bash
git add extension/src/shared/protocol.ts extension/src/background/handlers.ts extension/src/background/handlers.test.ts extension/src/manager/App.tsx extension/src/manager/App.test.tsx extension/src/popup/App.test.tsx extension/src/popup/QuickActions.test.tsx
git commit -m "feat(extension): report open and kept urls per session"
```

---

### Task 6: Maintenance stored per session and swept per window

**Files:**
- Modify: `extension/src/background/handlers.ts:196-255,352-354,526-528`
- Modify: `extension/src/manager/App.tsx:39,108-136`
- Test: `extension/src/background/handlers.test.ts`
- Test: `extension/src/manager/App.test.tsx`

**Interfaces:**
- Produces: `sweepAndStoreReport(client, token, sessionId, settings, windowId: number | null)`.
- Consumes: `setSessionReport`.

- [ ] **Step 1: Write the failing handler test**

Replace the `maintenanceReport` expectations in `handlers.test.ts:807-830` with:

```ts
test('CAPTURE_NOW stores the report under the session id', async () => {
  await chrome.storage.local.remove('maintenanceBySession');
  await handleMessage({ type: 'CAPTURE_NOW', sessionId: 's1' });
  const stored = (await chrome.storage.local.get('maintenanceBySession')).maintenanceBySession;
  expect(stored.s1).toMatchObject({
    duplicates: expect.any(Array),
    staleTabs: expect.any(Array),
    liveDuplicates: expect.any(Array),
  });
  expect(typeof stored.s1.generatedAt).toBe('number');
});
```

Apply the same change to the other sweep tests in that file: read
`(await chrome.storage.local.get('maintenanceBySession')).maintenanceBySession.s1` instead of
`maintenanceReport`.

- [ ] **Step 2: Run it to verify it fails**

Run: `npx jest src/background/handlers.test.ts -t "under the session id"`
Expected: FAIL — nothing is written under `maintenanceBySession`.

- [ ] **Step 3: Scope the sweep and store per session**

```ts
async function sweepAndStoreReport(
  client: ApiClient,
  token: string,
  sessionId: string,
  settings: Settings,
  windowId: number | null,
): Promise<void> {
  try {
    const fresh = await client.getSession(token, sessionId);
    const rowReport = runMaintenance(fresh.groups, settings.staleThresholdDays ?? 30);
    let live: LiveTab[] = [];
    if (windowId !== null) {
      try {
        live = (await chrome.tabs.query({ windowId }))
          .map(toLiveTab)
          .filter((t): t is LiveTab => t !== null);
      } catch {
        // no live view: the row-only report below still gets written
      }
    }
    // ...the existing cluster/archive/stale block is unchanged...
    await setSessionReport(sessionId, { ...rowReport, staleTabs, liveDuplicates });
  } catch {
    // keep the previous report
  }
}
```

Callers: `CAPTURE_NOW` passes `windowId`; `GET_SESSION` passes `binding?.windowId ?? null` (a
dormant session therefore has no live block and never archives).

- [ ] **Step 4: Read the report per active session in the manager**

`App.tsx`:

```ts
const [maintenanceBySession, setMaintenanceBySession] = useState<Record<string, MaintenanceReport>>({});
```

Seed it once next to the existing storage read:

```ts
void chrome.storage.local.get('maintenanceBySession').then((stored) => {
  setMaintenanceBySession((stored.maintenanceBySession as Record<string, MaintenanceReport>) ?? {});
});
```

In the `storage.onChanged` listener replace the `maintenanceReport` branch with:

```ts
if (changes.maintenanceBySession) {
  setMaintenanceBySession(
    (changes.maintenanceBySession.newValue as Record<string, MaintenanceReport>) ?? {},
  );
}
```

Derive `const maintenanceReport = activeId ? maintenanceBySession[activeId] ?? null : null;` and
keep the existing fallback object passed to `MaintenancePanel`. Update `App.test.tsx` to seed
`maintenanceBySession` in the mocked storage instead of `maintenanceReport`.

- [ ] **Step 5: Run the focused tests, the whole suite, and the type check**

Run: `npx jest src/background/handlers.test.ts src/manager/App.test.tsx; npx jest; npx tsc --noEmit`
Expected: PASS; 0 type errors.

- [ ] **Step 6: Commit**

```bash
git add extension/src/background/handlers.ts extension/src/background/handlers.test.ts extension/src/manager/App.tsx extension/src/manager/App.test.tsx
git commit -m "feat(extension): keep maintenance reports per session"
```

---

### Task 7: Window-scoped live actions and per-session keep

**Files:**
- Modify: `extension/src/shared/protocol.ts:25-34`
- Modify: `extension/src/background/handlers.ts:531-568,644-698`
- Modify: `extension/src/manager/TabRow.tsx`, `GroupRow.tsx`, `MaintenancePanel.tsx`, `App.tsx`
- Test: `extension/src/background/handlers.test.ts`, `TabRow.test.tsx`, `GroupRow.test.tsx`,
  `MaintenancePanel.test.tsx`, `App.test.tsx`

**Interfaces:**
- Produces: `sessionId` on `ACTIVATE_TAB`, `RESTORE_TABS`, `TAB_KEEP`, `TAB_CLOSE_KEEP`,
  `TAB_CLOSE_DUPES`.
- Consumes: `getBindingForSession`, `getSessionKeep`, `setSessionKeep`, `isHttpUrl`.

- [ ] **Step 1: Write the failing handler tests**

Add four focused tests:

```ts
test('ACTIVATE_TAB only searches the session window', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 10, url: 'https://target.com', active: false, windowId: 1 },
  ]);
  const res = await handleMessage({ type: 'ACTIVATE_TAB', url: 'https://target.com', sessionId: 's1' });
  expect(res).toEqual({ ok: true });
  expect(chrome.tabs.query).toHaveBeenCalledWith({ windowId: 1 });
});

test('ACTIVATE_TAB on a dormant session is refused', async () => {
  const { getBindingForSession } = jest.requireMock('../shared/storage');
  (getBindingForSession as jest.Mock).mockResolvedValueOnce(null);
  const res = await handleMessage({ type: 'ACTIVATE_TAB', url: 'https://a.com', sessionId: 's1' });
  expect(res).toEqual({ ok: false, error: 'session-not-loaded' });
});

test('TAB_KEEP writes the session keep set, not the global one', async () => {
  await chrome.storage.local.set({ keepBySession: { s1: [] } });
  await handleMessage({ type: 'TAB_KEEP', url: 'https://x.com', keep: true, sessionId: 's1' });
  expect((await chrome.storage.local.get('keepBySession')).keepBySession.s1).toEqual(['https://x.com']);
});

test('TAB_CLOSE_KEEP closes only in the session window', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([{ id: 4, url: 'https://target.com' }]);
  const res = await handleMessage({ type: 'TAB_CLOSE_KEEP', url: 'https://target.com', sessionId: 's1' });
  expect(res).toEqual({ ok: true, data: { closed: 1 } });
  expect(chrome.tabs.query).toHaveBeenCalledWith({ windowId: 1 });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx jest src/background/handlers.test.ts -t "session window|dormant session is refused|session keep set"`
Expected: FAIL — the messages have no `sessionId` and the handlers query all windows.

- [ ] **Step 3: Scope the handlers**

```ts
async function loadedBinding(sessionId: string): Promise<WindowBinding | null> {
  const binding = await getBindingForSession(sessionId);
  return binding?.sessionId ? binding : null;
}
```

- `ACTIVATE_TAB`: `const binding = await loadedBinding(msg.sessionId); if (!binding) return {ok:false,error:'session-not-loaded'};` then `chrome.tabs.query({ windowId: binding.windowId })`.
- `RESTORE_TABS`: same guard; query that window; `chrome.tabs.create({ windowId: binding.windowId, url })`; pass `sessionId` to `appendClientAction`.
- `TAB_KEEP`: `const keep = await getSessionKeep(msg.sessionId);` then `setSessionKeep(msg.sessionId, next)`.
- `TAB_CLOSE_KEEP`: guard binding; `const keep = await getSessionKeep(msg.sessionId);` add if needed; query `{ windowId: binding.windowId }`; close.
- `TAB_CLOSE_DUPES`: guard binding; query `{ windowId: binding.windowId }`; pass `sessionId` to `appendClientAction`.
- `CLOSE_TO_SAVE` keeps its own implementation until Task 12.

- [ ] **Step 4: Thread `sessionId` through the UI**

- `TabRow` gains `sessionId: string`; add it to `ACTIVATE_TAB`, `RESTORE_TABS`, `TAB_KEEP`,
  `TAB_CLOSE_KEEP`.
- `GroupRow` already receives `sessionId`; pass it to each `TabRow`.
- `MaintenancePanel` gains `sessionId: string`; add it to `TAB_CLOSE_DUPES`. `App.tsx` passes
  `sessionId={activeId ?? ''}` and only renders the panel when `activeId` exists.
- Update the component tests' expected message objects with `sessionId: 's1'`.

- [ ] **Step 5: Run the focused tests, the whole suite, and the type check**

Run: `npx jest src/background/handlers.test.ts src/manager; npx jest; npx tsc --noEmit`
Expected: PASS; 0 type errors.

- [ ] **Step 6: Commit**

```bash
git add extension/src/shared/protocol.ts extension/src/background/handlers.ts extension/src/background/handlers.test.ts extension/src/manager/TabRow.tsx extension/src/manager/GroupRow.tsx extension/src/manager/MaintenancePanel.tsx extension/src/manager/App.tsx extension/src/manager/*.test.tsx
git commit -m "fix(extension): scope live tab actions to the session window"
```

---

### Task 8: Restore and reveal target the loaded window

**Files:**
- Modify: `extension/src/shared/protocol.ts` (`FOCUS_WINDOW`)
- Modify: `extension/src/background/handlers.ts:415-491`
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Produces: `{ type: 'FOCUS_WINDOW'; windowId: number }` → `{ ok: true }` or
  `{ ok: false, error: 'window-gone' }`.
- Consumes: `getBindingForSession`, `isHttpUrl`.

- [ ] **Step 1: Write the failing tests**

```ts
test('RESTORE opens in the binding window even when another window is focused', async () => {
  (chrome.windows.getCurrent as jest.Mock).mockResolvedValue({ id: 9 });
  (chrome.windows.get as any) = jest.fn().mockResolvedValue({ id: 1 });
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['a']));
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  (chrome.tabs.create as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'all' });
  expect(res.ok).toBe(true);
  expect(chrome.tabs.create).toHaveBeenCalledWith({ windowId: 1, url: 'https://a.com' });
  expect(chrome.windows.getCurrent).not.toHaveBeenCalled();
});

test('FOCUS_WINDOW focuses a live window and reports a dead one', async () => {
  (chrome.windows as any).get = jest.fn().mockResolvedValueOnce({ id: 4 });
  expect(await handleMessage({ type: 'FOCUS_WINDOW', windowId: 4 })).toEqual({ ok: true });
  expect(chrome.windows.update).toHaveBeenCalledWith(4, { focused: true });

  (chrome.windows as any).get = jest.fn().mockRejectedValueOnce(new Error('No window'));
  expect(await handleMessage({ type: 'FOCUS_WINDOW', windowId: 4 }))
    .toEqual({ ok: false, error: 'window-gone' });
});

test('a restore cursor for another window is discarded', async () => {
  await chrome.storage.session.set({
    restoreCursor: {
      sessionId: 's1', style: 'native', windowId: 9, groups: [], tabCursor: 0, total: 0,
      status: 'running',
    },
  });
  (chrome.windows.get as any) = jest.fn().mockResolvedValue({ id: 1 });
  const res = await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'missing' });
  expect(res.ok).toBe(true);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx jest src/background/handlers.test.ts -t "binding window|FOCUS_WINDOW|another window is discarded"`
Expected: FAIL — restore still uses `getCurrent`, and `FOCUS_WINDOW` is unknown.

- [ ] **Step 3: Implement**

- In `RESTORE`, after resolving `binding` (Task 5), validate the previous cursor with
  `existing.windowId === binding.windowId && (await chrome.windows.get(binding.windowId).catch(() => null))`.
- Build the new cursor with `windowId: binding.windowId`; delete the `windows.getCurrent()` call.
- Add the protocol member and handler:

```ts
case 'FOCUS_WINDOW': {
  const win = await chrome.windows.get(msg.windowId).catch(() => null);
  if (!win) return { ok: false, error: 'window-gone' };
  await chrome.windows.update(msg.windowId, { focused: true });
  return { ok: true };
}
```

- [ ] **Step 4: Run the focused tests, the whole suite, and the type check**

Run: `npx jest src/background/handlers.test.ts; npx jest; npx tsc --noEmit`
Expected: PASS; 0 type errors.

- [ ] **Step 5: Commit**

```bash
git add extension/src/shared/protocol.ts extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "fix(extension): restore tabs in the session window"
```

---

### Task 9: Client history belongs to a session

**Files:**
- Modify: `extension/src/shared/types.ts` (`ClientHistoryListResult`)
- Modify: `extension/src/background/handlers.ts:240-245,415-491,531-549,654-698,768-821`
- Modify: `extension/src/manager/HistoryPanel.tsx:16-29,89-148`
- Test: `extension/src/background/handlers.test.ts`
- Test: `extension/src/manager/HistoryPanel.test.tsx`

**Interfaces:**
- Produces: `ClientHistoryListResult.needsLoad: Record<string, boolean>`;
  `CLIENT_UNDO`/`CLIENT_HISTORY_STEP` return `session-not-loaded` for a dormant or legacy
  live-id step.
- Consumes: `getBindingForSession`.

- [ ] **Step 1: Write the failing tests**

```ts
test('CLIENT_HISTORY_LIST marks a dormant and a legacy entry as needing a load', async () => {
  await chrome.storage.local.set({
    windowBindings: [{ windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null }],
    clientHistory: {
      cursor: 2,
      entries: [
        { id: 'a', kind: 'restore', tabIds: [1], tabs: [], createdAt: 1, sessionId: 's2' },
        { id: 'b', kind: 'restore', tabIds: [2], tabs: [], createdAt: 2 },
      ],
    },
  });
  const res = await handleMessage({ type: 'CLIENT_HISTORY_LIST' });
  expect((res as any).data.needsLoad).toEqual({ a: true, b: true });
});

test('CLIENT_UNDO refuses a live step for a dormant session', async () => {
  await chrome.storage.local.set({
    windowBindings: [],
    clientHistory: {
      cursor: 1,
      entries: [{
        id: 'a', kind: 'restore', tabIds: [1],
        tabs: [{ url: 'https://a.com', windowId: 9 }], createdAt: 1, sessionId: 's2',
      }],
    },
  });
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: false, error: 'session-not-loaded' });
  expect((await chrome.storage.local.get('clientHistory')).clientHistory.cursor).toBe(1);
});
```

Add a `HistoryPanel.test.tsx` case: a row with `needsLoad` shows the `history.needsLoad` label and
no Undo/Redo buttons.

- [ ] **Step 2: Run them to verify they fail**

Run: `npx jest src/background/handlers.test.ts src/manager/HistoryPanel.test.tsx -t "needing a load|dormant session"`
Expected: FAIL — no `needsLoad` field, and the undo runs.

- [ ] **Step 3: Implement the gate**

In every `appendClientAction` site pass the session:

```ts
await appendClientAction({ kind: 'restore', tabIds: createdIds, tabs: createdTabs, sessionId: msg.sessionId });
```

`sweepAndStoreReport` passes its own `sessionId` for `stale-archive`; `CLOSE_TO_SAVE` gains it in
Task 12.

In `CLIENT_UNDO`/`CLIENT_HISTORY_STEP`, after `canStep`:

```ts
const binding = entry.sessionId ? await getBindingForSession(entry.sessionId) : null;
if (entry.sessionId && !binding) return { ok: false, error: 'session-not-loaded' };
if (!entry.sessionId && needsLiveIds(entry.kind, direction)) {
  return { ok: false, error: 'session-not-loaded' };
}
const acting = binding
  ? { ...resolved.entry, tabs: resolved.entry.tabs.map((t) => ({ ...t, windowId: binding.windowId })) }
  : resolved.entry;
const { createdIds } = await applyClientAction(clientUndoAdapter, acting, direction);
```

`CLIENT_HISTORY_LIST`:

```ts
const bindings = await getBindings();
const loaded = new Set(bindings.map((b) => b.sessionId).filter((id): id is string => !!id));
const needsLoad: Record<string, boolean> = {};
for (const entry of entries) needsLoad[entry.id] = entry.sessionId ? !loaded.has(entry.sessionId) : true;
return { ok: true, data: { entries, cursor: history.cursor, found, needsLoad } };
```

Update the `ClientHistoryListResult` type and every fixture that constructs it
(`HistoryPanel.tsx` default state, `HistoryPanel.test.tsx`).

- [ ] **Step 4: Gate the panel**

`HistoryPanel.tsx`: carry `needsLoad` in the row, render
`{r.needsLoad && <span className="history-badge">{t('history.needsLoad')}</span>}`, and change both
client buttons to `!r.needsLoad && ...`. Set the default state to include `needsLoad: {}`.

- [ ] **Step 5: Update the existing CLIENT_* tests**

Every test that seeds `clientHistory` and calls `CLIENT_UNDO`/`CLIENT_HISTORY_STEP` must either add
`sessionId: 's1'` to the entries and seed a matching binding, or mock
`getBindingForSession` to return that binding. The entry's `tabs[].windowId` no longer has to match
the live window; the handler rewrites it.

- [ ] **Step 6: Run the focused tests, the whole suite, and the type check**

Run: `npx jest src/background/handlers.test.ts src/manager/HistoryPanel.test.tsx; npx jest; npx tsc --noEmit`
Expected: PASS; 0 type errors.

- [ ] **Step 7: Commit**

```bash
git add extension/src/shared/types.ts extension/src/background/handlers.ts extension/src/background/handlers.test.ts extension/src/manager/HistoryPanel.tsx extension/src/manager/HistoryPanel.test.tsx
git commit -m "feat(extension): bind client history entries to a session"
```

---

### Task 10: Capture helper and load preview

**Files:**
- Modify: `extension/src/shared/protocol.ts`
- Modify: `extension/src/background/handlers.ts:321-364`
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Produces:
  ```ts
  interface LoadPreview {
    targetName: string;
    close: number;
    open: number;
    strays: number;
    targetEmpty: boolean;
    alreadyLoaded: boolean;
    loadedInWindowId?: number;
  }
  ```
  and `{ type: 'LOAD_PREVIEW'; sessionId: string }`.
- Also produces `captureIntoSession(token, client, windowId, sessionId): Promise<{
  tabs: CapturedTab[]; session: BackendSession; result?: SyncResult; error?: string }>`.
- Consumes: `planLoad`, `isHttpUrl`, `getBindingForSession`.

- [ ] **Step 1: Write the failing preview tests**

```ts
test('LOAD_PREVIEW counts close/open/strays for an unbound window', async () => {
  const { getBindings } = jest.requireMock('../shared/storage');
  getBindings.mockResolvedValueOnce([]);
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValueOnce({
    id: 's2', name: 'Target', updatedAt: 0,
    groups: [{ id: 'g', name: 'G', tabs: [{ id: 'a', title: 'A', url: 'https://a.com' }] }],
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 1, url: 'https://a.com' },
    { id: 2, url: 'https://stray.com' },
  ]);
  const res = await handleMessage({ type: 'LOAD_PREVIEW', sessionId: 's2' }, 1);
  expect((res as any).data).toEqual({
    targetName: 'Target', close: 1, open: 0, strays: 1, targetEmpty: false,
    alreadyLoaded: false,
  });
});

test('LOAD_PREVIEW reports the window that already holds the session', async () => {
  const { getBindings } = jest.requireMock('../shared/storage');
  getBindings.mockResolvedValueOnce([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null },
    { windowId: 7, sessionId: 's2', dirty: false, lastSyncAt: null },
  ]);
  (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 7 });
  const res = await handleMessage({ type: 'LOAD_PREVIEW', sessionId: 's2' }, 1);
  expect((res as any).data.loadedInWindowId).toBe(7);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx jest src/background/handlers.test.ts -t "LOAD_PREVIEW"`
Expected: FAIL — unknown message.

- [ ] **Step 3: Extract the capture helper**

Add above `handleMessage`:

```ts
interface CaptureOutcome {
  tabs: CapturedTab[];
  session: BackendSession;
  result?: { added: number; duplicates: number; total: number };
  error?: 'queued-offline' | 'session-expired';
}

async function captureIntoSession(
  token: string,
  client: ApiClient,
  windowId: number,
  sessionId: string,
): Promise<CaptureOutcome> {
  const tabs = await captureWindow(chromeAdapter, windowId);
  const session = await client.getSession(token, sessionId);
  const existing = session.groups.flatMap((g) =>
    g.tabs.map((t) => ({ url: t.url, title: t.title, favIconUrl: t.favIconUrl, groupName: g.name })),
  );
  const { toAdd, toRefresh, toMove } = mergeTabs(existing, tabs);
  try {
    const result = await client.syncMerge(token, sessionId, [...toAdd, ...toRefresh, ...toMove]);
    return { tabs, session, result };
  } catch (e: any) {
    if (e?.kind === 'network' || e?.kind === 'auth') {
      await pushBuffer({ sessionId, tabs: [...toAdd, ...toRefresh, ...toMove], queuedAt: Date.now() });
      if (e.kind === 'auth') await clearToken();
      return { tabs, session, error: e.kind === 'auth' ? 'session-expired' : 'queued-offline' };
    }
    throw e;
  }
}
```

Rewrite the `CAPTURE_NOW` body after the binding resolution to call it, and keep the existing
success/failure behavior (`queued-offline`/`session-expired` do not clear `dirty`); on success clear
only that binding, `syncBadge`, write `sessionTouchedAt`, `cleanupSession` and the sweep.

- [ ] **Step 4: Implement `LOAD_PREVIEW`**

```ts
case 'LOAD_PREVIEW': {
  const token = await getToken();
  if (!token) return { ok: false, error: 'not-authenticated' };
  const settings = await getSettings();
  const client = apiClientFor(settings.apiBaseUrl);
  const session = await client.getSession(token, msg.sessionId);
  const windowId = senderWindowId ?? (await chrome.windows.getCurrent()).id ?? -1;
  const bindings = await getBindings();
  const mine = bindings.find((b) => b.windowId === windowId) ?? null;
  const other = bindings.find(
    (b) => b.sessionId === msg.sessionId && b.windowId !== windowId,
  ) ?? null;
  const loadedInWindowId = other && (await chrome.windows.get(other.windowId).catch(() => null))
    ? other.windowId
    : undefined;
  const targetUrls = session.groups.flatMap((g) => g.tabs.map((t) => t.url));
  if (mine?.sessionId === msg.sessionId) {
    return {
      ok: true,
      data: {
        targetName: session.name, close: 0, open: 0, strays: 0,
        targetEmpty: targetUrls.length === 0, alreadyLoaded: true,
      } satisfies LoadPreview,
    };
  }
  const tabs = await chrome.tabs.query({ windowId }).catch(() => []);
  const plan = planLoad({
    targetUrls,
    windowTabs: tabs
      .filter((t): t is chrome.tabs.Tab & { id: number } => typeof t.id === 'number')
      .map((t) => ({ id: t.id, url: t.url })),
    fromBound: Boolean(mine?.sessionId),
  });
  return {
    ok: true,
    data: {
      targetName: session.name,
      close: plan.close.length,
      open: plan.open.length,
      strays: plan.strays.length,
      targetEmpty: targetUrls.length === 0,
      alreadyLoaded: false,
      ...(loadedInWindowId !== undefined ? { loadedInWindowId } : {}),
    } satisfies LoadPreview,
  };
}
```

- [ ] **Step 5: Run the focused tests, the whole suite, and the type check**

Run: `npx jest src/background/handlers.test.ts; npx jest; npx tsc --noEmit`
Expected: PASS; 0 type errors. Every existing CAPTURE_NOW expectation still holds because the
helper preserves the response shape and the buffer behavior.

- [ ] **Step 6: Commit**

```bash
git add extension/src/shared/protocol.ts extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): preview a session load"
```

---

### Task 11: Load a session into a window

**Files:**
- Modify: `extension/src/shared/protocol.ts`
- Modify: `extension/src/background/handlers.ts` (new case)
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Produces: `{ type: 'LOAD_SESSION'; sessionId: string; strays: 'new' | 'merge' | 'discard' }` →
  `{ closed: number; opened: number; reused: number; savedSessionId?: string; focused?: boolean }`.
- Consumes: `planLoad`, `captureIntoSession`, `planRestore`, `executeRestore`, `observeWindow`,
  `setSessionClosedSince`, `setBindings`.

- [ ] **Step 1: Write the failing tests**

```ts
describe('LOAD_SESSION', () => {
  const target = {
    id: 's2', name: 'Target', updatedAt: 0,
    groups: [{ id: 'g', name: 'G', tabs: [{ id: 'a', title: 'A', url: 'https://a.com' }] }],
  };

  test('captures the outgoing session before closing anything', async () => {
    const m = (await import('../shared/apiClient')).apiClientFor;
    const client = m('http://localhost:3000');
    (client.getSession as jest.Mock).mockResolvedValue(target);
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      { id: 1, url: 'https://old.com' },
    ]);
    (chrome.tabs.remove as jest.Mock).mockClear();
    await handleMessage({ type: 'LOAD_SESSION', sessionId: 's2', strays: 'discard' }, 1);
    const syncOrder = (client.syncMerge as jest.Mock).mock.invocationCallOrder[0];
    const closeOrder = (chrome.tabs.remove as jest.Mock).mock.invocationCallOrder[0];
    expect(syncOrder).toBeLessThan(closeOrder);
    expect(chrome.tabs.remove).toHaveBeenCalledWith([1]);
  });

  test('aborts with no tab change when the final capture fails', async () => {
    const m = (await import('../shared/apiClient')).apiClientFor;
    const client = m('http://localhost:3000');
    (client.getSession as jest.Mock).mockResolvedValue(target);
    (client.syncMerge as jest.Mock).mockRejectedValueOnce({ kind: 'http' });
    (chrome.tabs.remove as jest.Mock).mockClear();
    const res = await handleMessage({ type: 'LOAD_SESSION', sessionId: 's2', strays: 'discard' }, 1);
    expect(res).toEqual({ ok: false, error: 'load-capture-failed' });
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
  });

  test('saves strays as a new session, then loads the target', async () => {
    const m = (await import('../shared/apiClient')).apiClientFor;
    const client = m('http://localhost:3000');
    (client.getSession as jest.Mock).mockResolvedValue(target);
    (chrome.tabs.query as jest.Mock)
      .mockResolvedValueOnce([{ id: 2, url: 'https://stray.com' }]) // before
      .mockResolvedValue([{ id: 9, url: 'https://a.com' }]);        // after open
    const { getBindings } = jest.requireMock('../shared/storage');
    getBindings.mockResolvedValue([]);
    (client.createSession as jest.Mock).mockResolvedValueOnce({ id: 'new1', name: 'Strays' });
    const res = await handleMessage({ type: 'LOAD_SESSION', sessionId: 's2', strays: 'new' }, 1);
    expect(client.createSession).toHaveBeenCalled();
    expect(client.syncMerge).toHaveBeenCalledWith('tok', 'new1', expect.any(Array));
    expect((res as any).data.savedSessionId).toBe('new1');
    const stored = (await chrome.storage.local.get('windowBindings')).windowBindings;
    expect(stored.at(-1)).toMatchObject({ windowId: 1, sessionId: 's2' });
  });

  test('merge keeps the strays open and does not close them', async () => {
    const m = (await import('../shared/apiClient')).apiClientFor;
    const client = m('http://localhost:3000');
    (client.getSession as jest.Mock).mockResolvedValue(target);
    (chrome.tabs.query as jest.Mock).mockResolvedValue([
      { id: 2, url: 'https://stray.com' },
    ]);
    (chrome.tabs.remove as jest.Mock).mockClear();
    await handleMessage({ type: 'LOAD_SESSION', sessionId: 's2', strays: 'merge' }, 1);
    expect(client.syncMerge).toHaveBeenCalledWith('tok', 's2', expect.any(Array));
    expect(chrome.tabs.remove).not.toHaveBeenCalledWith([2]);
  });

  test('a session loaded elsewhere is focused instead of loaded twice', async () => {
    const { getBindings } = jest.requireMock('../shared/storage');
    getBindings.mockResolvedValueOnce([
      { windowId: 7, sessionId: 's2', dirty: false, lastSyncAt: null },
    ]);
    (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 7 });
    (chrome.tabs.remove as jest.Mock).mockClear();
    const res = await handleMessage({ type: 'LOAD_SESSION', sessionId: 's2', strays: 'discard' }, 1);
    expect((res as any).data.focused).toBe(true);
    expect(chrome.windows.update).toHaveBeenCalledWith(7, { focused: true });
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
  });

  test('loading the already-bound session is a no-op', async () => {
    (chrome.tabs.remove as jest.Mock).mockClear();
    const res = await handleMessage({ type: 'LOAD_SESSION', sessionId: 's1', strays: 'discard' }, 1);
    expect(res).toMatchObject({ ok: true, data: { closed: 0, opened: 0, reused: 0 } });
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx jest src/background/handlers.test.ts -t "LOAD_SESSION"`
Expected: FAIL — unknown message.

- [ ] **Step 3: Implement the load**

Structure (the exact code; keep helper functions above `handleMessage`):

```ts
async function syncTabsInto(
  token: string,
  client: ApiClient,
  sessionId: string,
  tabs: CapturedTab[],
): Promise<void> {
  const session = await client.getSession(token, sessionId);
  const existing = session.groups.flatMap((g) =>
    g.tabs.map((t) => ({ url: t.url, title: t.title, favIconUrl: t.favIconUrl, groupName: g.name })),
  );
  const { toAdd, toRefresh, toMove } = mergeTabs(existing, tabs);
  try {
    await client.syncMerge(token, sessionId, [...toAdd, ...toRefresh, ...toMove]);
  } catch (e: any) {
    if (e?.kind === 'network') {
      await pushBuffer({ sessionId, tabs: [...toAdd, ...toRefresh, ...toMove], queuedAt: Date.now() });
      return;
    }
    throw e; // auth and http abort the load, nothing has been closed yet
  }
}

function tabPlanInput(tabs: chrome.tabs.Tab[]) {
  return tabs
    .filter((t): t is chrome.tabs.Tab & { id: number } => typeof t.id === 'number')
    .map((t) => ({ id: t.id, url: t.url }));
}

case 'LOAD_SESSION': {
  const token = await getToken();
  if (!token) return { ok: false, error: 'not-authenticated' };
  const settings = await getSettings();
  const client = apiClientFor(settings.apiBaseUrl);
  const windowId = senderWindowId ?? (await chrome.windows.getCurrent()).id ?? -1;
  const session = await client.getSession(token, msg.sessionId);
  let bindings = await getBindings();
  const other = bindings.find(
    (b) => b.sessionId === msg.sessionId && b.windowId !== windowId,
  );
  if (other) {
    if (await chrome.windows.get(other.windowId).catch(() => null)) {
      await chrome.windows.update(other.windowId, { focused: true });
      return { ok: true, data: { closed: 0, opened: 0, reused: 0, focused: true } };
    }
    await setBindings(bindings.filter((b) => b.windowId !== other.windowId));
    bindings = await getBindings();
  }
  const mine = bindings.find((b) => b.windowId === windowId) ?? null;
  if (mine?.sessionId === msg.sessionId) {
    return { ok: true, data: { closed: 0, opened: 0, reused: 0 } };
  }

  if (mine?.sessionId) {
    const outcome = await captureIntoSession(token, client, windowId, mine.sessionId);
    if (outcome.error) return { ok: false, error: 'load-capture-failed' };
  }

  let targetUrls = session.groups.flatMap((g) => g.tabs.map((t) => t.url));
  let tabs = await chrome.tabs.query({ windowId }).catch(() => []);
  let plan = planLoad({
    targetUrls, windowTabs: tabPlanInput(tabs), fromBound: Boolean(mine?.sessionId),
  });
  let savedSessionId: string | undefined;

  if (!mine?.sessionId && plan.strays.length) {
    const strayUrls = new Set(
      tabs.filter((t) => t.id != null && plan.strays.includes(t.id)).map((t) => t.url ?? ''),
    );
    const captured = (await captureWindow(chromeAdapter, windowId))
      .filter((t) => strayUrls.has(t.url));
    if (msg.strays === 'new') {
      const created = await client.createSession(
        token, `Session ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
      );
      savedSessionId = created.id;
      await syncTabsInto(token, client, created.id, captured);
    } else if (msg.strays === 'merge') {
      await syncTabsInto(token, client, msg.sessionId, captured);
      targetUrls = [...new Set([...targetUrls, ...strayUrls])];
    }
    tabs = await chrome.tabs.query({ windowId }).catch(() => []);
    plan = planLoad({
      targetUrls, windowTabs: tabPlanInput(tabs), fromBound: Boolean(mine?.sessionId),
    });
  }

  for (const id of plan.close) {
    try {
      await chrome.tabs.remove(id);
    } catch {
      // best effort: a tab that will not close is captured into the target next time
    }
  }

  const keptUrls = tabs
    .filter((t) => t.id != null && plan.keep.includes(t.id))
    .map((t) => t.url ?? '')
    .filter(isHttpUrl);
  const binding: WindowBinding = {
    windowId,
    sessionId: msg.sessionId,
    dirty: false,
    lastSyncAt: null,
    observedUrls: keptUrls,
  };
  // Rebind before opening: if the worker dies mid-open, the outgoing session is already safe and
  // the target's unopened urls are not observed, so cleanup can never delete them (W5).
  const fresh = await getBindings();
  await setBindings([
    ...fresh.filter((b) => b.windowId !== windowId && b.sessionId !== msg.sessionId),
    binding,
  ]);
  await setSessionClosedSince(msg.sessionId, {});
  await chrome.storage.local.set({ sessionTouchedAt: Date.now() });

  const groups = planRestore(session, keptUrls, 'missing');
  let opened = 0;
  if (groups.length) {
    const cursor: RestoreCursor = {
      sessionId: msg.sessionId,
      style: settings.restoreStyle,
      windowId,
      groups,
      tabCursor: 0,
      total: groups.reduce((n, g) => n + g.urls.length, 0),
      status: 'running',
    };
    const final = await executeRestore(restorationAdapter, cursor, {
      shouldCancel: async () => (await getRestoreCursor())?.status === 'cancelled',
      onProgress: (c) => void setRestoreCursor(c),
    });
    if (final.status === 'done') await setRestoreCursor(null);
    opened = final.tabCursor;
  }

  const after = await chrome.tabs.query({ windowId }).catch(() => []);
  const observed = observeWindow({
    previous: keptUrls,
    windowUrls: after.map((t) => t.url ?? '').filter(isHttpUrl),
    closedSince: {},
  }).observed;
  await setBindings([
    ...(await getBindings()).filter((b) => b.windowId !== windowId),
    { ...binding, observedUrls: observed },
  ]);
  return {
    ok: true,
    data: { closed: plan.close.length, opened, reused: plan.keep.length, savedSessionId },
  };
}
```

Add `CapturedTab`, `BackendSession`, `RestoreCursor`, `WindowBinding` to the type imports, and
`createSession` exists on `ApiClient` (used by `SESSION_CREATE`).

- [ ] **Step 4: Run the focused tests, the whole suite, and the type check**

Run: `npx jest src/background/handlers.test.ts; npx jest; npx tsc --noEmit`
Expected: PASS; 0 type errors. If the restore path creates tabs in a test, give `chrome.tabs.create`
a resolving mock and clear it in `beforeEach`.

- [ ] **Step 5: Commit**

```bash
git add extension/src/shared/protocol.ts extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): load a session as the window workspace"
```

---

### Task 12: Close-to-save keeps the binding and stays in its window

**Files:**
- Modify: `extension/src/background/handlers.ts:498-517`
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- `CLOSE_TO_SAVE` gains `sessionId` on its client-history entry and uses the binding;
  returns `session-not-loaded` when the window has none.
- Consumes: `captureIntoSession`, `getBindingForSession`.

- [ ] **Step 1: Write the failing tests**

```ts
describe('CLOSE_TO_SAVE is window-scoped', () => {
  test('captures first, closes only this window, and keeps the binding', async () => {
    const m = (await import('../shared/apiClient')).apiClientFor;
    const client = m('http://localhost:3000');
    (client.getSession as jest.Mock).mockResolvedValue({
      id: 's1', name: 'S', updatedAt: 0,
      groups: [{ id: 'g1', name: 'G', tabs: [{ id: 'a', title: 'A', url: 'https://a.com' }] }],
    });
    (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 1, url: 'https://a.com' }]);
    (chrome.tabs.remove as jest.Mock).mockClear();
    const res = await handleMessage({ type: 'CLOSE_TO_SAVE', groupId: 'g1' }, 1);
    expect(res).toMatchObject({ ok: true, data: { closed: 1 } });
    expect(chrome.tabs.query).toHaveBeenCalledWith({ windowId: 1 });
    expect(chrome.tabs.remove).toHaveBeenCalledWith([1]);
    const bindings = (await chrome.storage.local.get('windowBindings')).windowBindings;
    expect(bindings).toHaveLength(1);
    expect(bindings[0].sessionId).toBe('s1');
    expect(bindings[0].observedUrls).not.toContain('https://a.com');
    const history = (await chrome.storage.local.get('clientHistory')).clientHistory;
    expect(history.entries.at(-1)).toMatchObject({ kind: 'close-to-save', sessionId: 's1' });
  });

  test('a dormant window cannot close to save', async () => {
    const { getBindings } = jest.requireMock('../shared/storage');
    getBindings.mockResolvedValueOnce([]);
    expect(await handleMessage({ type: 'CLOSE_TO_SAVE', groupId: 'g1' }, 1))
      .toEqual({ ok: false, error: 'session-not-loaded' });
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx jest src/background/handlers.test.ts -t "CLOSE_TO_SAVE is window-scoped"`
Expected: FAIL — the handler still uses `getCurrent` and writes no binding/history session.

- [ ] **Step 3: Implement**

Replace the body with the load flow's front half:

```ts
case 'CLOSE_TO_SAVE': {
  const token = await getToken();
  if (!token) return { ok: false, error: 'not-authenticated' };
  const settings = await getSettings();
  const client = apiClientFor(settings.apiBaseUrl);
  const windowId = senderWindowId ?? (await chrome.windows.getCurrent()).id ?? -1;
  const binding = await getBindingForSession((await getBindings()).find((b) => b.windowId === windowId)?.sessionId ?? '');
  if (!binding) return { ok: false, error: 'session-not-loaded' };
  const outcome = await captureIntoSession(token, client, windowId, binding.sessionId);
  if (outcome.error) return { ok: false, error: outcome.error };
  const group = msg.groupId
    ? outcome.session.groups.find((g) => g.id === msg.groupId)
    : null;
  if (msg.groupId && !group) return { ok: false, error: 'group-not-found' };
  const targets = new Set(
    (group ? group.tabs : outcome.session.groups.flatMap((g) => g.tabs)).map((t) => t.url),
  );
  const tabs = await chrome.tabs.query({ windowId }).catch(() => []);
  const closing = tabs.filter(
    (t): t is chrome.tabs.Tab & { id: number } => typeof t.id === 'number' && !!t.url && targets.has(t.url),
  );
  for (const t of closing) {
    try {
      await chrome.tabs.remove(t.id);
    } catch {
      // one unclosable tab should not abort the rest
    }
  }
  const closedUrls = new Set(closing.map((t) => t.url));
  await setBindings((await getBindings()).map((b) =>
    b.windowId === windowId
      ? {
          ...b,
          dirty: false,
          lastSyncAt: Date.now(),
          observedUrls: (b.observedUrls ?? []).filter((u) => !closedUrls.has(u)),
        }
      : b,
  ));
  await appendClientAction({
    kind: 'close-to-save',
    tabIds: closing.map((t) => t.id),
    tabs: closing.map((t) => ({ url: t.url as string, windowId })),
    sessionId: binding.sessionId,
  });
  await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
  return { ok: true, data: { closed: closing.length } };
}
```

`group-not-found` is new: add `'group-not-found': 'error.groupNotFound'` to `ERROR_KEYS` in
`shared/i18n/errors.ts` and `error.groupNotFound` to both catalogs (Task 14 lists the whole set).

- [ ] **Step 4: Run the focused tests, the whole suite, and the type check**

Run: `npx jest src/background/handlers.test.ts; npx jest; npx tsc --noEmit`
Expected: PASS; 0 type errors. Existing CLOSE_TO_SAVE tests must switch their `chrome.tabs.query`
mock to return only the window's tabs and expect `{ windowId: 1 }`.

- [ ] **Step 5: Commit**

```bash
git add extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "fix(extension): close-to-save inside the session window"
```

---

### Task 13: Binding lifecycle on startup, wake, and window close

**Files:**
- Add: `extension/src/background/bindings.ts`
- Add: `extension/src/background/bindings.test.ts`
- Modify: `extension/src/background/index.ts:25-27`
- Test: `extension/src/background/index.test.ts` (only if one exists; otherwise the pure tests)

**Interfaces:**
- Produces:
  ```ts
  export async function validateBindings(
    getWindow: (id: number) => Promise<unknown>,
  ): Promise<WindowBinding[]>;
  export async function resetOnStartup(): Promise<void>;
  ```
- Consumes: `getBindings`, `setBindings`, `getRestoreCursor`, `setRestoreCursor`.

- [ ] **Step 1: Write the failing tests**

```ts
import { getBindings, setBindings } from '../shared/storage';
import { resetOnStartup, validateBindings } from './bindings';

test('startup clears every binding', async () => {
  await setBindings([{ windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: null }]);
  await resetOnStartup();
  expect(await getBindings()).toEqual([]);
});

test('validation drops dead windows, sessions bound twice, and empty ids', async () => {
  await setBindings([
    { windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: 10 },
    { windowId: 2, sessionId: 's1', dirty: false, lastSyncAt: 20 },
    { windowId: 3, sessionId: 's2', dirty: false, lastSyncAt: null },
    { windowId: 4, sessionId: null as any, dirty: false, lastSyncAt: null },
  ]);
  const alive = new Set([1, 2]);
  const kept = await validateBindings(async (id) => (alive.has(id) ? { id } : Promise.reject()));
  expect(kept).toEqual([{ windowId: 2, sessionId: 's1', dirty: false, lastSyncAt: 20 }]);
  expect(await getBindings()).toEqual(kept);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx jest src/background/bindings.test.ts`
Expected: FAIL — module does not exist.

- [ ] **Step 3: Implement**

```ts
import { getBindings, setBindings } from '../shared/storage';
import { getRestoreCursor, setRestoreCursor } from '../shared/storage';
import type { WindowBinding } from '../shared/types';

export async function validateBindings(
  getWindow: (id: number) => Promise<unknown>,
): Promise<WindowBinding[]> {
  const bindings = await getBindings();
  const ordered = [...bindings].sort((a, b) => (b.lastSyncAt ?? 0) - (a.lastSyncAt ?? 0));
  const seen = new Set<string>();
  const kept: WindowBinding[] = [];
  for (const b of ordered) {
    if (!b.sessionId || seen.has(b.sessionId)) continue;
    if (!(await getWindow(b.windowId).catch(() => null))) continue;
    seen.add(b.sessionId);
    kept.push(b);
  }
  if (kept.length !== bindings.length) await setBindings(kept);
  return kept;
}

export async function resetOnStartup(): Promise<void> {
  await setBindings([]);
  await setRestoreCursor(null);
}
```

`index.ts`:

```ts
import { resetOnStartup, validateBindings } from './bindings';

chrome.runtime.onStartup.addListener(() => void resetOnStartup());
void validateBindings((id) => chrome.windows.get(id));

chrome.windows.onRemoved.addListener((windowId) => {
  void (async () => {
    const cursor = await getRestoreCursor();
    if (cursor?.windowId === windowId) await setRestoreCursor(null);
    await removeBindingForWindow(windowId);
  })();
});
```

- [ ] **Step 4: Run the focused tests, the whole suite, and the type check**

Run: `npx jest src/background/bindings.test.ts; npx jest; npx tsc --noEmit`
Expected: PASS; 0 type errors. If `index.test.ts` imports the worker, add `chrome.runtime.onStartup`
to its mock (jest-chrome already exposes it).

- [ ] **Step 5: Commit**

```bash
git add extension/src/background/bindings.ts extension/src/background/bindings.test.ts extension/src/background/index.ts
git commit -m "feat(extension): validate window bindings across restarts"
```

---

### Task 14: Manager load flow and dormant state

**Files:**
- Add: `extension/src/manager/LoadDialog.tsx`
- Add: `extension/src/manager/LoadDialog.test.tsx`
- Modify: `extension/src/manager/App.tsx:91-127,130-330`
- Modify: `extension/src/manager/SessionRail.tsx:100-125`
- Modify: `extension/src/manager/SessionDetail.tsx`
- Modify: `extension/src/manager/GroupRow.tsx`
- Modify: `extension/src/manager/TabRow.tsx`
- Modify: `extension/src/styles.css`
- Modify: `extension/src/shared/i18n/messages.ts`
- Test: `extension/src/manager/App.test.tsx`, `SessionRail.test.tsx`, `TabRow.test.tsx`

**Interfaces:**
- `LoadDialog` props:
  ```ts
  interface LoadDialogProps {
    preview: LoadPreview;
    onConfirm: (strays: 'new' | 'merge' | 'discard') => void;
    onCancel: () => void;
    onShowWindow: () => void;
  }
  ```
- `SessionRail` gains `onLoad(sessionId: string)` and `liveSessionId`; the bind button becomes Load.
- `TabRow` gains `live: boolean` (the row's session is the loaded one); `GroupRow` gains
  `live: boolean`; dormant rows disable Activate/Restore/Close-to-save and keep Keep enabled.

- [ ] **Step 1: Add the catalog keys**

In `extension/src/shared/i18n/messages.ts`, add to both catalogs (the `vi` values are authored by
the implementer, following the existing technical-term style):

```ts
'load.title': 'Load session',
'load.body': 'Load {name} into this window?',
'load.countClose': { one: 'Closes {count} tab', other: 'Closes {count} tabs' },
'load.countOpen': { one: 'Opens {count} tab', other: 'Opens {count} tabs' },
'load.countStrays': { one: '{count} tab is in no session', other: '{count} tabs are in no session' },
'load.straysNew': 'Save them as a new session',
'load.straysMerge': 'Add them to this session',
'load.straysDiscard': 'Close them without saving',
'load.confirm': 'Load',
'load.loadedElsewhere': 'This session is already loaded in another window.',
'load.showWindow': 'Show that window',
'load.nothing': 'This window already matches the session.',
'session.load': 'Load',
'popup.loadFirst': 'Load a session into this window first.',
'popup.saveWindow': 'Save this window',
'history.needsLoad': 'Load its session to step',
```

The interpolation and plural syntax is `{count}` / `{name}`, matching the existing catalog
(`history.splitDesc`); do not invent `{{ }}`.

Then add the five new codes to `ERROR_KEYS` in `shared/i18n/errors.ts` and their messages to both
catalogs:

```ts
'session-not-loaded': 'error.sessionNotLoaded',
'window-gone': 'error.windowGone',
'load-capture-failed': 'error.loadCaptureFailed',
'group-not-found': 'error.groupNotFound',
'no-tabs': 'error.noTabs',
// catalog
'error.sessionNotLoaded': 'Load the session into a window first.',
'error.windowGone': 'That window is no longer open.',
'error.loadCaptureFailed': 'Could not save the current session, so nothing was closed.',
'error.groupNotFound': 'That group no longer exists.',
'error.noTabs': 'This window has no tabs to save.',
```

`catalogParity.test.ts` requires the same key set in both locales. `messages.ts` has a
`MessageKey` union, so a missing catalog entry is a `tsc` error, not a silent fallback.

- [ ] **Step 2: Write the failing `LoadDialog` test**

```tsx
it('shows the counts and defaults strays to a new session', () => {
  const onConfirm = jest.fn();
  render(<LoadDialog
    preview={{ targetName: 'Work', close: 2, open: 1, strays: 1, targetEmpty: false, alreadyLoaded: false }}
    onConfirm={onConfirm} onCancel={jest.fn()} onShowWindow={jest.fn()} />);
  expect(screen.getByText(/Closes 2 tabs/)).toBeTruthy();
  expect(screen.getByText(/Opens 1 tab/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Load' }));
  expect(onConfirm).toHaveBeenCalledWith('new');
});

it('offers to show the other window instead of loading twice', () => {
  const onShowWindow = jest.fn();
  render(<LoadDialog
    preview={{ targetName: 'Work', close: 0, open: 0, strays: 0, targetEmpty: false, alreadyLoaded: false, loadedInWindowId: 7 }}
    onConfirm={jest.fn()} onCancel={jest.fn()} onShowWindow={onShowWindow} />);
  expect(screen.queryByRole('button', { name: 'Load' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show that window' }));
  expect(onShowWindow).toHaveBeenCalled();
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `npx jest src/manager/LoadDialog.test.tsx`
Expected: FAIL — module does not exist.

- [ ] **Step 4: Implement `LoadDialog.tsx`**

```tsx
import { useState } from 'react';
import { Modal } from './Modal';
import { t } from '../shared/i18n';
import type { LoadPreview } from '../shared/protocol';

export function LoadDialog({ preview, onConfirm, onCancel, onShowWindow }: LoadDialogProps) {
  const [strays, setStrays] = useState<'new' | 'merge' | 'discard'>(
    preview.targetEmpty ? 'merge' : 'new',
  );
  const elsewhere = preview.loadedInWindowId !== undefined;
  const nothing = preview.close === 0 && preview.open === 0 && preview.strays === 0;
  return (
    <Modal title={t('load.title')} onClose={onCancel}>
      <div className="load-dialog">
        <p>{t('load.body', { name: preview.targetName })}</p>
        {elsewhere ? (
          <>
            <p className="load-note">{t('load.loadedElsewhere')}</p>
            <div className="modal-actions">
              <button onClick={onCancel}>{t('common.cancel')}</button>
              <button className="primary" onClick={onShowWindow}>{t('load.showWindow')}</button>
            </div>
          </>
        ) : nothing ? (
          <>
            <p className="load-note">{t('load.nothing')}</p>
            <div className="modal-actions">
              <button className="primary" onClick={onCancel}>{t('common.close')}</button>
            </div>
          </>
        ) : (
          <>
            <ul className="load-counts">
              {preview.close > 0 && <li>{t('load.countClose', { count: preview.close })}</li>}
              {preview.open > 0 && <li>{t('load.countOpen', { count: preview.open })}</li>}
              {preview.strays > 0 && <li>{t('load.countStrays', { count: preview.strays })}</li>}
            </ul>
            {preview.strays > 0 && (
              <fieldset className="load-strays">
                <legend>{t('load.countStrays', { count: preview.strays })}</legend>
                {(['new', 'merge', 'discard'] as const).map((v) => (
                  <label key={v}>
                    <input type="radio" name="strays" checked={strays === v}
                      onChange={() => setStrays(v)} />
                    {t(`load.strays${v === 'new' ? 'New' : v === 'merge' ? 'Merge' : 'Discard'}`)}
                  </label>
                ))}
              </fieldset>
            )}
            <div className="modal-actions">
              <button onClick={onCancel}>{t('common.cancel')}</button>
              <button className="primary" onClick={() => onConfirm(strays)}>{t('load.confirm')}</button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
```

Use `t` with interpolation (already supported), or return the object to a `plural()` helper if the
catalog type demands it. Verify the existing plural call style in `TabRow`/`MaintenancePanel` and
copy it exactly; do not invent a new one.

- [ ] **Step 5: Wire the manager**

- `SessionRail`: replace the bind icon with
  `<button title={t('session.load')} aria-label={t('session.load')} onClick={() => onLoad(s.id)}>⇩</button>`,
  and drop `onBind` from props and `App`.
- `App`: add `loadPreview` state, `beginLoad`, `confirmLoad`, and `focusWindow`.
  ```ts
  const beginLoad = (sessionId: string) => {
    send<LoadPreview>({ type: 'LOAD_PREVIEW', sessionId }).then((res) => {
      if (!res.ok || !res.data) return alert(errorMessage(res.error));
      if (res.data.alreadyLoaded) return;
      setLoadPreview({ sessionId, preview: res.data });
    });
  };
  const confirmLoad = (strays: 'new' | 'merge' | 'discard') => {
    if (!loadPreview) return;
    const { sessionId } = loadPreview;
    setLoadPreview(null);
    send({ type: 'LOAD_SESSION', sessionId, strays }).then((res) => {
      if (!res.ok) return alert(errorMessage(res.error));
      setActiveId(sessionId);
      userPicked.current = false;
      setSessionTick((n) => n + 1);
    });
  };
  ```
  Render `<LoadDialog … onShowWindow={() => send({ type: 'FOCUS_WINDOW', windowId: loadPreview.preview.loadedInWindowId! })} />`
  when set.
- Auto-select: extend the existing `storage.onChanged` listener with
  `if (!changes.windowBindings) return; setSessionTick(n => n + 1);`. In the GET_STATE handler, when
  `!userPicked.current`, set the active id to the session bound to `data.currentWindowId`, else keep
  the current selection. Set `userPicked.current = true` in the rail's `onSelect`.
- Dormant disabling: pass `live={s.id === liveSessionId}` from `SessionDetail` into `TabRow`
  (`disabled` on Activate, keep enabled) and `GroupRow` (`disabled` on Restore/Close-to-save, split
  and delete stay enabled). Title/aria label while disabled: `t('error.sessionNotLoaded')`.
- Add `.load-dialog`, `.load-counts`, `.load-strays`, `.load-note` styles; keep them inside the
  existing modal styles and add no new colour.

- [ ] **Step 5b: Load a dormant session before revealing a search hit (W17)**

`SearchBar` calls `onReveal(sessionId, url)` today. In `App`, wrap it:

```ts
const reveal = (sessionId: string, url: string) => {
  const same = sessionId === liveSessionId;
  setActiveId(sessionId);
  if (!same) {
    // W17: a dormant hit loads its session first; the confirm dialog then arms the reveal.
    pendingReveal.current = { sessionId, url };
    beginLoad(sessionId);
    return;
  }
  send({ type: 'ACTIVATE_TAB', sessionId, url }).then((res) => {
    if (!res.ok) alert(errorMessage(res.error));
  });
};
```

`confirmLoad` after a successful `LOAD_SESSION` runs the pending reveal when `pendingReveal.current`
is set (and clears it), so the flash happens only after the session is live. `onCancel` of the
dialog clears `pendingReveal.current`. A cancel leaves the active session switched, per W17.

Add an App test: clicking a cross-session hit calls `LOAD_PREVIEW` and does **not** send
`ACTIVATE_TAB`; confirming the dialog sends `LOAD_SESSION` and then `ACTIVATE_TAB { sessionId, url }`.

- [ ] **Step 6: Write the failing App tests**

```tsx
it('Load asks for a preview and sends the chosen stray option', async () => {
  // existing fixtures: s1 is bound to window 1, s2 exists
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'session.load') }));
  await waitFor(() => expect(screen.getByText(translate('vi', 'load.title'))).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'load.confirm') }));
  await waitFor(() => expect(send).toHaveBeenCalledWith({
    type: 'LOAD_SESSION', sessionId: 's2', strays: 'merge',
  }));
});

it('a dormant session disables Activate but still allows Keep', () => {
  // fixture: s1 loaded in window 1, s2 selected
  expect(screen.getByTitle(translate('vi', 'error.sessionNotLoaded'))).toBeTruthy();
  expect(screen.getByRole('button', { name: translate('vi', 'tab.keep') })).not.toBeDisabled();
});

it('selects the session loaded in this window when the binding changes', async () => {
  // fire a windowBindings change with s2 bound to currentWindowId
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Target');
});
```

- [ ] **Step 7: Run the focused tests, the whole suite, and the type check**

Run: `npx jest src/manager; npx jest; npx tsc --noEmit`
Expected: PASS; 0 type errors. Update every `SessionRail`/`App` fixture that passed `onBind`.

- [ ] **Step 8: Commit**

```bash
git add extension/src/manager extension/src/styles.css extension/src/shared/i18n/messages.ts
git commit -m "feat(extension): load a session from the manager"
```

---

### Task 15: Popup load flow, save-window, and removing `BIND_SESSION`

**Files:**
- Modify: `extension/src/popup/App.tsx:40-120`
- Modify: `extension/src/popup/QuickActions.tsx:20-80`
- Modify: `extension/src/background/handlers.ts` (`BIND_SESSION` out, `SESSION_SAVE_WINDOW` in)
- Modify: `extension/src/shared/protocol.ts`
- Test: `extension/src/popup/App.test.tsx`, `extension/src/popup/QuickActions.test.tsx`
- Test: `extension/src/background/handlers.test.ts`
- Test: `extension/e2e/legibility.spec.ts:217`

**Interfaces:**
- Produces: `{ type: 'SESSION_SAVE_WINDOW' }` →
  `{ ok: true, data: { sessionId: string } }`, or `{ ok: false, error: 'no-tabs' }`.
- Removes: `BIND_SESSION` from `UiToSw`, its handler, `ensureBinding`, and every test/e2e send.
- Consumes: `LOAD_PREVIEW`, `LOAD_SESSION`, `FOCUS_WINDOW`.

- [ ] **Step 1: Write the failing popup tests**

```tsx
it('selecting a session previews instead of binding', async () => {
  render(<App />);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 's2' } });
  await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'LOAD_PREVIEW', sessionId: 's2' }));
  expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'BIND_SESSION' }));
});

it('confirming sends LOAD_SESSION with the default stray option', async () => {
  render(<App />);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 's2' } });
  fireEvent.click(await screen.findByRole('button', { name: translate('vi', 'load.confirm') }));
  expect(send).toHaveBeenCalledWith({ type: 'LOAD_SESSION', sessionId: 's2', strays: 'new' });
});
```

`QuickActions.test.tsx`: replace the `ensureBinding` test with "Sync is disabled while the window
has no session" and "Save this window sends `SESSION_SAVE_WINDOW`".

- [ ] **Step 2: Run them to verify they fail**

Run: `npx jest src/popup`
Expected: FAIL — the popup still sends `BIND_SESSION` and has no save-window action.

- [ ] **Step 3: Implement the popup flow**

- `App`: keep `liveSessionId` (already derived from `windowBindings`); add
  `const [pending, setPending] = useState<{ sessionId: string; preview: LoadPreview } | null>(null);`
  and `const [strays, setStrays] = useState<'new' | 'merge' | 'discard'>('new');`
- `onSelect`: send `LOAD_PREVIEW`; `alreadyLoaded` → no-op; otherwise
  `setPending({ sessionId, preview })` and default `strays` to `preview.targetEmpty ? 'merge' : 'new'`.
- Render the inline confirm under the select (no `Modal` in the popup):
  ```tsx
  {pending && (
    <div className="popup-load">
      {pending.preview.loadedInWindowId !== undefined ? (
        <>
          <p>{t('load.loadedElsewhere')}</p>
          <button onClick={() => send({ type: 'FOCUS_WINDOW', windowId: pending.preview.loadedInWindowId! })}>
            {t('load.showWindow')}
          </button>
        </>
      ) : (
        <>
          {pending.preview.close > 0 && <p>{t('load.countClose', { count: pending.preview.close })}</p>}
          {pending.preview.open > 0 && <p>{t('load.countOpen', { count: pending.preview.open })}</p>}
          {pending.preview.strays > 0 && (
            <fieldset>
              <legend>{t('load.countStrays', { count: pending.preview.strays })}</legend>
              {/* the same three radios as LoadDialog, same defaults */}
            </fieldset>
          )}
          <button className="primary" onClick={() => {
            send({ type: 'LOAD_SESSION', sessionId: pending.sessionId, strays })
              .then((res) => { if (!res.ok) alert(errorMessage(res.error)); else setPending(null); });
          }}>{t('load.confirm')}</button>
          <button onClick={() => setPending(null)}>{t('common.cancel')}</button>
        </>
      )}
    </div>
  )}
  ```
- `QuickActions`: delete `ensureBinding`; take `bound: boolean` and `onSaveWindow`.
  Sync, Restore and Close-to-save render disabled with title `t('popup.loadFirst')` when `!bound`.
  Show "Save this window" only when `!bound`, sending `SESSION_SAVE_WINDOW` and refreshing state.
- The popup has no `sender.tab`, so the worker resolves the window with
  `chrome.windows.getCurrent()` — the window that hosts the popup. Record that in a comment.

- [ ] **Step 4: Add `SESSION_SAVE_WINDOW` and remove `BIND_SESSION`**

```ts
case 'SESSION_SAVE_WINDOW': {
  const token = await getToken();
  if (!token) return { ok: false, error: 'not-authenticated' };
  const settings = await getSettings();
  const client = apiClientFor(settings.apiBaseUrl);
  const windowId = senderWindowId ?? (await chrome.windows.getCurrent()).id ?? -1;
  const tabs = await captureWindow(chromeAdapter, windowId);
  if (!tabs.length) return { ok: false, error: 'no-tabs' };
  const name = `Window ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
  const created = await client.createSession(token, name);
  await syncTabsInto(token, client, created.id, tabs);
  const observed = observeWindow({ previous: [], windowUrls: tabs.map((t) => t.url), closedSince: {} })
    .observed;
  const bindings = await getBindings();
  await setBindings([
    ...bindings.filter((b) => b.windowId !== windowId && b.sessionId !== created.id),
    { windowId, sessionId: created.id, dirty: false, lastSyncAt: Date.now(), observedUrls: observed },
  ]);
  await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
  return { ok: true, data: { sessionId: created.id } };
}
```

Delete the `BIND_SESSION` case and its protocol member, then:

Run: `grep -rn "BIND_SESSION\|ensureBinding" extension/src extension/e2e`
Expected: no hits. Update `extension/e2e/legibility.spec.ts:217` to
`LOAD_SESSION { sessionId, strays: 'discard' }` and keep the assertion that follows (the binding
still appears, because a load binds).

- [ ] **Step 5: Add handler tests for save-window**

```ts
test('SESSION_SAVE_WINDOW creates a session and binds the window to it', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.createSession as jest.Mock).mockResolvedValue({ id: 'new1', name: 'Window' });
  const res = await handleMessage({ type: 'SESSION_SAVE_WINDOW' }, 1);
  expect((res as any).data.sessionId).toBe('new1');
  const b = (await chrome.storage.local.get('windowBindings')).windowBindings;
  expect(b).toEqual([expect.objectContaining({ windowId: 1, sessionId: 'new1' })]);
});
```

- [ ] **Step 6: Run the focused tests, the whole suite, and the type check**

Run: `npx jest src/popup src/background/handlers.test.ts; npx jest; npx tsc --noEmit`
Expected: PASS; 0 type errors.

- [ ] **Step 7: Commit**

```bash
git add extension/src/popup extension/src/background/handlers.ts extension/src/background/handlers.test.ts extension/src/shared/protocol.ts extension/e2e/legibility.spec.ts
git commit -m "feat(extension): load and save windows from the popup"
```

---

### Task 16: Migrate the existing E2E specs and add the two-window workspace spec

Every existing spec that performed a live action now needs a **loaded** window, because "no binding
means no capture / no sweep / no activate" (W7, W8, W12). Two helpers keep the migration honest.

**Files:**
- Add: `extension/e2e/support.ts`
- Add: `extension/e2e/workspace.spec.ts`
- Modify: `extension/e2e/undo.spec.ts`, `restore.spec.ts`, `maintenance.spec.ts`,
  `archive.spec.ts`, `search.spec.ts`, `legibility.spec.ts`

**Interfaces:**
- `loadSession(page, sessionId, strays?)` — runs the real `LOAD_SESSION` from a page in the target
  window (a manager page's `sender.tab.windowId` is that window; a popup resolves to its own).
- `seedBinding(page, sessionId, observedUrls?)` — writes a `windowBindings` entry for the page's
  window directly, with a comment on each caller saying why the spec must not open the session's
  tabs.

- [ ] **Step 1: Add `e2e/support.ts`**

```ts
import { expect, type Page } from '@playwright/test';

/** Loads a session for real into the window that hosts `page` (W2/W3). */
export async function loadSession(
  page: Page,
  sessionId: string,
  strays: 'new' | 'merge' | 'discard' = 'merge',
): Promise<{ closed: number; opened: number; reused: number }> {
  const res = await page.evaluate(
    async ({ sessionId, strays }) =>
      new Promise<any>((resolve) =>
        chrome.runtime.sendMessage({ type: 'LOAD_SESSION', sessionId, strays } as any, resolve),
      ),
    { sessionId, strays },
  );
  expect(res).toMatchObject({ ok: true });
  return res.data;
}

/**
 * Seeds a binding without opening the session's tabs. Only for specs whose subject is the sweep
 * (maintenance/archive): a real load would open their fixture URLs and change what the sweep sees.
 */
export async function seedBinding(page: Page, sessionId: string, observedUrls: string[] = []) {
  await page.evaluate(
    async ({ sessionId, observedUrls }) => {
      const win = await chrome.windows.getCurrent();
      const { windowBindings = [] } = await chrome.storage.local.get('windowBindings');
      await chrome.storage.local.set({
        windowBindings: [
          ...(windowBindings as any[]).filter((b) => b.windowId !== win.id),
          { windowId: win.id, sessionId, dirty: false, lastSyncAt: null, observedUrls },
        ],
      });
    },
    { sessionId, observedUrls },
  );
}
```

- [ ] **Step 2: Migrate each spec**

- `undo.spec.ts`: make `seed()` return the session id; in `openManager`, after login and before the
  manager page opens, `await loadSession(popup, sessionId)` (the fixtures' tabs are not open yet, so
  the load opens them into the window and they become the live rows the UI acts on). The
  group-delete and session-delete tests create extra sessions; load the one they act on. The
  durable-restart test reloads the same profile, so it must load again after the relaunch.
- `restore.spec.ts`: open the fixture tabs first, then `await loadSession(popup, sessionId, 'merge')`
  and assert the backend holds the URLs (this replaces `CAPTURE_NOW { sessionId }`, which no longer
  takes a session id). Then close the tabs and `RESTORE` as today. The group-capture test does the
  same: open the titled tabs, load with `merge`, then `CAPTURE_NOW` (now binding-only) to assert the
  groupTitle behaviour.
- `maintenance.spec.ts` and `archive.spec.ts`: `await seedBinding(popup, sid, [])` before the
  manager mounts, with a comment that a real load would open the fixture URLs. Update every
  `maintenanceReport` read/write to `maintenanceBySession[sid]` (the two `chrome.storage.local` reads
  at `maintenance.spec.ts:114,147` and `archive.spec.ts:133`; the write sets
  `maintenanceBySession: { [sid]: { ... } }`). `archive.spec.ts` still opens its three real tabs -
  they are now the live copies the sweep archives - **after** the binding is seeded.
- `search.spec.ts`: load the search target session before searching (`loadSession` from the manager
  page). For a reveal into a different, dormant session, the manager now opens the `LoadDialog`
  (W17): click `load.confirm` and then assert the switch/reveal. If the spec only ever reveals within
  the loaded session, no dialog appears.
- `legibility.spec.ts:217`: replace the `BIND_SESSION` evaluate with `loadSession(popup, sessionId)`.

- [ ] **Step 3: Run the migrated specs**

Run: `cd extension; npx playwright test e2e/undo.spec.ts e2e/restore.spec.ts e2e/maintenance.spec.ts e2e/archive.spec.ts e2e/search.spec.ts e2e/legibility.spec.ts`
Expected: PASS. Fix each failure by reading it as a real contract change, not by weakening an
assertion; a tab that is unexpectedly open or closed is usually a missing `merge`/`discard` choice.

- [ ] **Step 4: Write `workspace.spec.ts`**

One serial spec that owns a fresh user and profile. Helpers: `api`, `seed` (returning
`{ email, password, sid }`), `openProfile(email, password)` (as in `undo.spec.ts`).

```ts
const EXT_POPUP = (id: string) => `chrome-extension://${id}/src/popup/index.html`;
const EXT_MANAGER = (id: string) => `chrome-extension://${id}/src/manager/index.html`;

// window A = the persistent context's first window; B and C are created through the SW so their
// pages report their own sender.tab.windowId.
const winB = (await worker.evaluate(async (url) => (await chrome.windows.create({ url })).id, EXT_MANAGER(extId)))!;
const managerB = context.pages().find((p) => p.url() === EXT_MANAGER(extId) && p !== managerA)!;
```

Steps (assert through both the UI and the real backend):

1. Seed SA `{ 'A one' a1, 'A two' a2 }` and SB `{ 'B one' b1 }`; `loadSession(managerA, SA)` and
   `loadSession(managerB, SB)`.
2. Independence: open `a3` in A with `chrome.tabs.create({ windowId: A, url: a3 })`, then from
   manager A `CAPTURE_NOW`; poll `GET /sessions/SA` for `a3` and assert SB does not contain it.
3. Cleanup: create and close an observed tab in A; write
   `closedSinceBySession[SA] = { [u]: Date.now() - 200_000 }` through the SW; from manager A send
   `GET_SESSION { sessionId: SA }` and poll `GET /sessions/SA` until the row is gone; assert SB is
   untouched.
4. Loaded elsewhere: from a manager page in a third window call `LOAD_SESSION { sessionId: SA }`;
   expect `data.focused` and no tab count change in that window.
5. Close-to-save: from manager A `CLOSE_TO_SAVE { sessionId: SA }`; A's tabs are closed, SA still
   bound and empty (`GET /sessions/SA` rows still exist), SB untouched.
6. Strays: create window C with one real page `s1`, a manager page in C, then
   `LOAD_SESSION { sessionId: SA, strays: 'new' }`; assert a new session exists holding `s1`, and C
   is now bound to SA.
7. Restart: close the context, relaunch it on the same `profileDir`, open the manager, assert
   `windowBindings` is `[]` and the number of open `http(s)` pages did not grow.
8. Same-session no-op: `loadSession(managerA, SA)` again returns `{ closed: 0, opened: 0 }`.

Keep each assertion on the real extension (`context.serviceWorkers()`), the real backend (`fetch`),
and real Chrome (`chrome.windows`/`chrome.tabs`); plant nothing except the backend rows and the one
aged `closedSince`.

- [ ] **Step 5: Run the whole Playwright suite**

Run: `cd extension; npx playwright test`
Expected: every spec passes, including the two new workspace paths. Report the real count.

- [ ] **Step 6: Commit**

```bash
git add extension/e2e
git commit -m "test(extension): prove two windows stay independent"
```

---

### Task 17: Record the decisions and run the whole gate

**Files:**
- Modify: `docs/decisions.md`
- Modify: `AGENTS.md`
- Test: the whole verification gate (no code change)

- [ ] **Step 1: Add the decisions**

Add a `W1`-`W17` row block to `docs/decisions.md` (one row per ruling, the same table shape as the
P5/N/O rows). Each row: id, short title, the ruling, and the reason. The reasons are already written
in the spec's `**Reason:**` lines; copy the meaning, not the prose. W17 records the dormant-reveal
choice made on 2026-10-19, and the W7 row records that `CAPTURE_NOW` no longer takes a `sessionId`.

- [ ] **Step 2: Write the history block**

Append a `History of the 2026-10-19 session-workspace round` block to `AGENTS.md`, in the shape of
the other blocks: skills used, what shipped (W1-W17 in one paragraph), the bugs the full chain
caught, the mutation proofs actually run, the environment notes, and the **verified counts read from
output**. Update the "Owed / not done yet" section: this round is not a roadmap item; add a line
stating it is complete and what it deliberately left out (the W16 non-goals).

- [ ] **Step 3: Mutation proofs**

Run each by breaking the named line, rebuilding, and watching the named test fail; then restore and
re-run green (the spec lists them at `design.md` "Mutation proofs to run"):

- remove the `observed` guard in `planCleanup` -> the switch-away cleanup test deletes the outgoing
  session;
- capture the focused window instead of the sender's -> the two-window pollution e2e fails;
- skip the final capture in `LOAD_SESSION` -> the opened-only tab is missing from the outgoing
  session e2e;
- clear `closedSince` before the capture instead of on load -> the switched-back load loses rows;
- make `keepBySession` global again -> the cross-session keep test fails;
- put `windows.getCurrent()` back in `RESTORE` -> the reveal/restore e2e targets the wrong window;
- drop `sessionId` from the history gate -> the dormant undo test reopens tabs in the wrong window.

- [ ] **Step 4: Run the whole gate and read every number**

```bash
cd extension; npx jest; npx tsc --noEmit; npm run build; npx playwright test
cd ..; node scripts/check-english.mjs; node scripts/check-english.test.mjs
```

Expected: jest all green (was 564 before this round), `tsc` 0 errors, build OK, Playwright all green
(was 20 before this round, plus the workspace tests), guard clean (was 257 files; this round adds
`.ts`/`.tsx` files and two e2e specs) and `check-english.test.mjs` all rules pass. Backend and
ai-service are untouched, so neither is re-run; confirm with
`git diff --stat <base> HEAD -- backend ai-service` being empty.

- [ ] **Step 5: Verify no dead references remain**

Run: `grep -rn "BIND_SESSION\|maintenanceReport[^B]\|getCurrent" extension/src extension/e2e`
Expected: no `BIND_SESSION`, no bare `maintenanceReport` read, and `getCurrent` only where a popup's
own window is genuinely the answer (the fallback in the handlers and the popup comment). Any other
hit is a window-scoping bug.

- [ ] **Step 6: Commit**

```bash
git add docs/decisions.md AGENTS.md
git commit -m "docs: record the session workspace decisions"
```

Leave the spec (`docs/superpowers/specs/2026-10-19-session-workspace-design.md`) and this plan
untracked until the user orders the docs commit, matching the earlier rounds' convention; mention
that in the report.

- [ ] **Step 7: Report**

Report in Vietnamese: the commit list, the verified counts, the mutation proofs, the deferred
W16 items, and the untracked spec/plan. Do not claim any count that was not read from output.

---

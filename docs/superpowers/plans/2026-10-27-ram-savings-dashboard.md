# RAM Savings Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record estimated RAM freed by closing or suspending tabs, store it net of reopens in the backend, and render a one-page estimate dashboard in the manager.

**Architecture:** A pure domain estimator in the extension feeds a local event queue; the background flushes batches to a new `savings` backend module that owns reversal (reopen cancels the newest unmatched saving) and aggregation. The manager gets a full `savings` view with a hand-written SVG chart.

**Tech Stack:** TypeScript, Chrome MV3, Jest + React Testing Library, Playwright; NestJS + Prisma 5.22 + Postgres, Vitest + supertest.

**Spec:** `docs/superpowers/specs/2026-10-27-ram-savings-dashboard-design.md`

## Global Constraints

- Reply to the user in Vietnamese; all repo content (code, tests, comments, docs, commits) in English.
- No new extension permission (`tabs`, `tabGroups`, `storage`, `alarms` only). No new npm dependency (the chart is SVG).
- User-facing strings live in `extension/src/shared/i18n/messages.ts`, en + vi, same keys.
- Recording savings is best-effort and never changes the result of the action it describes (R9).
- Totals are estimates; no UI copy may imply measured RSS.
- Retention 365 days; queue cap 2,000 events; batches ≤ 500.
- Run `node scripts/check-english.mjs` after every task that edits text, from the repo root.
- Backend source changes require a container rebuild before the extension Playwright suite.

## Review Focus

1. Two tabs share a url, one is closed and one reopened - exactly one saving is reversed, never all of them.
2. A reopen for a url with no recorded saving (tab predates the feature) is ignored, never negative or an error.
3. An event at 23:30 local time lands on today's bar and on `todayMb`, with the same timezone offset.
4. A retried batch (network died after insert, before the response) does not double-count; a dead token keeps the queue.
5. Every visible number is labelled an estimate, and the empty state never fabricates data.

---

### Task 1: Domain estimator

**Files:**
- Create: `extension/src/shared/engine/ramEstimate.ts`
- Test: `extension/src/shared/engine/ramEstimate.test.ts`

**Interfaces:**
- Produces: `DOMAIN_ESTIMATES: DomainEstimate[]`, `hostOf(url: string): string | null`, `estimateTabMb(input: { url: string; discarded?: boolean }): number | null`.

- [ ] **Step 1: Write the failing test**

```ts
import { DOMAIN_ESTIMATES, estimateTabMb, hostOf } from './ramEstimate';

test('a video host estimates the live and suspended figures from the table', () => {
  expect(estimateTabMb({ url: 'https://www.youtube.com/watch?v=1' })).toBe(320);
  expect(estimateTabMb({ url: 'https://youtube.com/watch?v=1', discarded: true })).toBe(40);
});

test('matching is on a dot boundary, not a substring', () => {
  expect(estimateTabMb({ url: 'https://notyoutube.com/' })).toBe(90);
});

test('an unknown http host falls back to the default', () => {
  expect(estimateTabMb({ url: 'https://example.com/' })).toBe(90);
  expect(estimateTabMb({ url: 'https://example.com/', discarded: true })).toBe(20);
});

test('non-http urls have no estimate', () => {
  expect(estimateTabMb({ url: 'chrome://settings' })).toBeNull();
  expect(estimateTabMb({ url: 'not a url' })).toBeNull();
});

test('hostOf strips www and lowercases', () => {
  expect(hostOf('https://WWW.Example.COM/x')).toBe('example.com');
});

test('every table row is well formed and clamped in range', () => {
  for (const rule of DOMAIN_ESTIMATES) {
    expect(rule.match.length).toBeGreaterThan(0);
    expect(rule.live).toBeGreaterThanOrEqual(20);
    expect(rule.suspended).toBeGreaterThanOrEqual(20);
    expect(rule.live).toBeLessThanOrEqual(500);
  }
});
```

- [ ] **Step 2: Run it, expect failure**

Run: `npx jest src/shared/engine/ramEstimate.test.ts` (workdir `extension`)
Expected: cannot find module `./ramEstimate`.

- [ ] **Step 3: Implement**

```ts
export interface DomainEstimate {
  match: string[];
  live: number;
  suspended: number;
}

export const DOMAIN_ESTIMATES: DomainEstimate[] = [
  {
    match: ['youtube.com', 'youtu.be', 'netflix.com', 'twitch.tv', 'vimeo.com', 'meet.google.com', 'zoom.us'],
    live: 320,
    suspended: 40,
  },
  {
    match: ['figma.com', 'notion.so', 'docs.google.com', 'miro.com', 'canva.com', 'airtable.com'],
    live: 220,
    suspended: 35,
  },
  {
    match: ['x.com', 'twitter.com', 'facebook.com', 'instagram.com', 'reddit.com', 'tiktok.com', 'linkedin.com'],
    live: 200,
    suspended: 30,
  },
  { match: ['mail.google.com', 'outlook.com', 'outlook.office.com'], live: 150, suspended: 25 },
  { match: ['github.com', 'gitlab.com', 'stackoverflow.com'], live: 140, suspended: 25 },
];

const DEFAULT_LIVE = 90;
const DEFAULT_SUSPENDED = 20;
const clamp = (mb: number) => Math.min(500, Math.max(20, mb));

export function hostOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return null;
  }
}

export function estimateTabMb(input: { url: string; discarded?: boolean }): number | null {
  const host = hostOf(input.url);
  if (!host) return null;
  const rule = DOMAIN_ESTIMATES.find((r) =>
    r.match.some((m) => host === m || host.endsWith(`.${m}`)),
  );
  if (!rule) return clamp(input.discarded ? DEFAULT_SUSPENDED : DEFAULT_LIVE);
  return clamp(input.discarded ? rule.suspended : rule.live);
}
```

- [ ] **Step 4: Run green, then mutation-prove**

Run the test file; expect all pass. Mutation: change `host.endsWith('.'+m)` to `host.includes(m)`, re-run - the boundary test must fail; restore.
Then `npx jest src/shared/engine/ramEstimate.test.ts` green again.

- [ ] **Step 5: Commit**

`git add extension/src/shared/engine/ramEstimate.ts extension/src/shared/engine/ramEstimate.test.ts` and commit `feat(extension): estimate memory saved per domain`.

---

### Task 2: Queue types and local storage

**Files:**
- Modify: `extension/src/shared/types.ts` (append wire types)
- Modify: `extension/src/shared/storage.ts`
- Test: `extension/src/shared/storage.test.ts` (append a `describe('savings queue')`)

**Interfaces:**
- Produces: `SavingsKind`, `SavingsEvent`, `SavingsSummary`, `SavingsDaily`, `SavingsDomain`; `SAVINGS_QUEUE_MAX = 2000`; `getSavingsQueue()`, `appendSavings(events)`, `dropSavings(ids)`.
- `SavingsEvent = { id: string; kind: SavingsKind; url: string; domain: string; mb: number; occurredAt: number }`.

- [ ] **Step 1: Write the failing tests**

```ts
import { appendSavings, dropSavings, getSavingsQueue, SAVINGS_QUEUE_MAX } from './storage';

const ev = (id: string) => ({
  id, kind: 'close' as const, url: 'https://example.com/', domain: 'example.com',
  mb: 90, occurredAt: 1,
});

test('appends events in order', async () => {
  await appendSavings([ev('a'), ev('b')]);
  expect((await getSavingsQueue()).map((e) => e.id)).toEqual(['a', 'b']);
});

test('caps the queue by dropping the oldest', async () => {
  const many = Array.from({ length: SAVINGS_QUEUE_MAX + 2 }, (_v, i) => ev(`e${i}`));
  await appendSavings(many);
  const queue = await getSavingsQueue();
  expect(queue).toHaveLength(SAVINGS_QUEUE_MAX);
  expect(queue[0].id).toBe('e2');
});

test('drop removes exactly the given ids', async () => {
  await appendSavings([ev('a'), ev('b'), ev('c')]);
  await dropSavings(['b']);
  expect((await getSavingsQueue()).map((e) => e.id)).toEqual(['a', 'c']);
});
```

- [ ] **Step 2: Run, expect failure on the missing exports**

Run: `npx jest src/shared/storage.test.ts -t "savings queue"`.

- [ ] **Step 3: Implement the types and storage helpers**

Append to `shared/types.ts`:

```ts
export type SavingsKind = 'close' | 'suspend' | 'reopen';

export interface SavingsEvent {
  id: string;
  kind: SavingsKind;
  url: string;
  domain: string;
  mb: number;
  occurredAt: number;
}

export interface SavingsDaily {
  date: string;
  savedMb: number;
  closedMb: number;
  suspendedMb: number;
  closed: number;
  suspended: number;
  reversed: number;
}

export interface SavingsDomain {
  domain: string;
  savedMb: number;
  tabs: number;
}

export interface SavingsSummary {
  totalMb: number;
  todayMb: number;
  last7Mb: number;
  firstEventAt: string | null;
  daily: SavingsDaily[];
  topDomains: SavingsDomain[];
}
```

Append to `shared/storage.ts` (after `updateBindings`):

```ts
export const SAVINGS_QUEUE_MAX = 2000;

let savingsUpdates: Promise<unknown> = Promise.resolve();

export const getSavingsQueue = async (): Promise<SavingsEvent[]> =>
  ((await chrome.storage.local.get('savingsQueue')).savingsQueue as SavingsEvent[]) ?? [];

function serialSavings<T>(op: () => Promise<T>): Promise<T> {
  const next = savingsUpdates.then(op);
  savingsUpdates = next.catch(() => undefined);
  return next;
}

export function appendSavings(events: SavingsEvent[]): Promise<void> {
  if (!events.length) return Promise.resolve();
  return serialSavings(async () => {
    const list = await getSavingsQueue();
    await chrome.storage.local.set({
      savingsQueue: [...list, ...events].slice(-SAVINGS_QUEUE_MAX),
    });
  });
}

export function dropSavings(ids: string[]): Promise<void> {
  if (!ids.length) return Promise.resolve();
  const drop = new Set(ids);
  return serialSavings(async () => {
    const list = await getSavingsQueue();
    await chrome.storage.local.set({
      savingsQueue: list.filter((e) => !drop.has(e.id)),
    });
  });
}
```

- [ ] **Step 4: Run green + mutation**

Mutation: change `.slice(-SAVINGS_QUEUE_MAX)` to `.slice(0, SAVINGS_QUEUE_MAX)` - the cap test fails; restore. Run the whole storage file green.

- [ ] **Step 5: Commit** `feat(extension): queue savings events locally`.

---

### Task 3: Recorder, batched flush, API client and protocol

**Files:**
- Create: `extension/src/background/savings.ts`
- Modify: `extension/src/shared/apiClient.ts` (interface + two methods)
- Modify: `extension/src/shared/protocol.ts` (`FLUSH_SAVINGS`, `GET_SAVINGS`)
- Modify: `extension/src/background/handlers.ts` (two cases; fire-and-forget flush after capture)
- Test: `extension/src/background/savings.test.ts`, add cases to `extension/src/background/handlers.test.ts`

**Interfaces:**
- Produces: `recordSavings(kind: 'close' | 'suspend', tabs: { url?: string; discarded?: boolean }[])`, `recordReopened(tabs: { url?: string }[])`, `flushSavings(): Promise<number>`, `savingsEvent(...)`, `newSavingsId()`.
- `ApiClient.postSavings(token, events: SavingsEvent[]): Promise<{ accepted: number; duplicates: number; reversed: number }>`, `getSavingsSummary(token, days: number, tzOffsetMinutes: number): Promise<SavingsSummary>`.
- Protocol:
  ```ts
  | { type: 'FLUSH_SAVINGS' }
  | { type: 'GET_SAVINGS'; days: number; tzOffsetMinutes: number }
  ```

- [ ] **Step 1: Write the failing recorder/flush tests**

```ts
jest.mock('../shared/storage', () => ({
  ...jest.requireActual('../shared/storage'),
  getToken: jest.fn().mockResolvedValue('tok'),
  getSettings: jest.fn().mockResolvedValue({ apiBaseUrl: 'http://localhost:3000' }),
}));
jest.mock('../shared/apiClient', () => ({ apiClientFor: jest.fn() }));

test('records a close with the estimate and the bare domain', async () => {
  await recordSavings('close', [{ url: 'https://www.youtube.com/watch?v=1' }]);
  expect(await getSavingsQueue()).toEqual([
    expect.objectContaining({ kind: 'close', domain: 'youtube.com', mb: 320 }),
  ]);
});

test('skips tabs without an http url', async () => {
  await recordSavings('close', [{ url: 'chrome://settings' }, { url: undefined }]);
  expect(await getSavingsQueue()).toEqual([]);
});

test('a reopen carries mb 0', async () => {
  await recordReopened([{ url: 'https://example.com/' }]);
  expect((await getSavingsQueue())[0]).toMatchObject({ kind: 'reopen', mb: 0 });
});

test('flush sends chunks in occurredAt order and removes only sent ids', async () => {
  const postSavings = jest.fn().mockResolvedValue({ accepted: 1, duplicates: 0, reversed: 0 });
  (apiClientFor as jest.Mock).mockReturnValue({ postSavings });
  await appendSavings([ev('b', 2), ev('a', 1)]);
  expect(await flushSavings()).toBe(2);
  expect(postSavings.mock.calls[0][1].map((e: any) => e.id)).toEqual(['a', 'b']);
  expect(await getSavingsQueue()).toEqual([]);
});

test('a failed flush keeps the queue', async () => {
  const postSavings = jest.fn().mockRejectedValue(Object.assign(new Error('x'), { kind: 'network' }));
  (apiClientFor as jest.Mock).mockReturnValue({ postSavings });
  await appendSavings([ev('a', 1)]);
  expect(await flushSavings()).toBe(0);
  expect((await getSavingsQueue()).map((e) => e.id)).toEqual(['a']);
});
```

- [ ] **Step 2: Run, expect failure**

Run: `npx jest src/background/savings.test.ts`.

- [ ] **Step 3: Implement**

`background/savings.ts`:

```ts
import type { ApiError, ApiClient } from '../shared/apiClient';
import { apiClientFor } from '../shared/apiClient';
import { estimateTabMb } from '../shared/engine/ramEstimate';
import {
  appendSavings, dropSavings, getSavingsQueue, getSettings, getToken,
} from '../shared/storage';
import type { SavingsEvent } from '../shared/types';

export function newSavingsId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function savingsEvent(
  kind: SavingsEvent['kind'],
  url: string,
  mb: number,
  now = Date.now(),
): SavingsEvent | null {
  if (!/^https?:\/\//.test(url)) return null;
  try {
    const domain = new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
    return { id: newSavingsId(), kind, url, domain, mb, occurredAt: now };
  } catch {
    return null;
  }
}

export async function recordSavings(
  kind: 'close' | 'suspend',
  tabs: { url?: string; discarded?: boolean }[],
): Promise<void> {
  try {
    const events = tabs
      .filter((t): t is { url: string; discarded?: boolean } => !!t.url)
      .map((t) => savingsEvent(kind, t.url, estimateTabMb(t) ?? 0))
      .filter((e): e is SavingsEvent => e !== null);
    await appendSavings(events);
  } catch {
    // best effort (R9): the action this describes already succeeded
  }
}

export async function recordReopened(tabs: { url?: string }[]): Promise<void> {
  try {
    const events = tabs
      .filter((t): t is { url: string } => !!t.url)
      .map((t) => savingsEvent('reopen', t.url, 0))
      .filter((e): e is SavingsEvent => e !== null);
    await appendSavings(events);
  } catch {
    // best effort (R9)
  }
}

export async function flushSavings(): Promise<number> {
  const token = await getToken();
  if (!token) return 0;
  const { apiBaseUrl } = await getSettings();
  const client = apiClientFor(apiBaseUrl);
  let sent = 0;
  for (;;) {
    const queue = (await getSavingsQueue()).sort((a, b) => a.occurredAt - b.occurredAt);
    if (!queue.length) break;
    const chunk = queue.slice(0, 500);
    try {
      await client.postSavings(token, chunk);
    } catch {
      break; // keep the chunk, retry on the next trigger
    }
    await dropSavings(chunk.map((e) => e.id));
    sent += chunk.length;
  }
  return sent;
}
```

`apiClient.ts` - add to `ApiClient` and the factory:

```ts
postSavings(token: string, events: SavingsEvent[]): Promise<{ accepted: number; duplicates: number; reversed: number }>;
getSavingsSummary(token: string, days: number, tzOffsetMinutes: number): Promise<SavingsSummary>;
```

```ts
postSavings: (token, events) =>
  req('/savings/events', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({
      events: events.map((e) => ({ ...e, occurredAt: new Date(e.occurredAt).toISOString() })),
    }),
  }),
getSavingsSummary: (token, days, tzOffsetMinutes) =>
  req(`/savings/summary?days=${days}&tzOffsetMinutes=${tzOffsetMinutes}`, {
    headers: authHeaders(token),
  }),
```

Handlers - add cases and a fire-and-forget flush after a successful capture:

```ts
case 'FLUSH_SAVINGS':
  return { ok: true, data: { sent: await flushSavings() } };
case 'GET_SAVINGS': {
  const token = await getToken();
  if (!token) return { ok: false, error: 'not-authenticated' };
  const { apiBaseUrl } = await getSettings();
  try {
    const data = await apiClientFor(apiBaseUrl).getSavingsSummary(
      token, msg.days, msg.tzOffsetMinutes,
    );
    return { ok: true, data };
  } catch (e) {
    const kind = (e as ApiError).kind;
    return {
      ok: false,
      error: kind === 'auth' ? 'session-expired'
        : kind === 'network' ? 'queued-offline' : 'savings-load-failed',
    };
  }
}
```

In `CAPTURE_NOW`, after the existing `sweepAndStoreReport(...)`, add `void flushSavings();`. Also
call `void flushSavings()` at the end of the successful `SYNC_FLUSH` loop, and at the end of
`flushIfDirty` in `background/alarms.ts` (after the second dispatch). Import from `./savings`.
Add one alarms test: a dirty cycle with a queued event calls `flushSavings` once.

- [ ] **Step 4: Run green + handler tests**

Add to `handlers.test.ts`: `FLUSH_SAVINGS` reports the sent count; `GET_SAVINGS` forwards days/tz and maps a server error to `savings-load-failed`. Run `npx jest src/background/savings.test.ts src/background/handlers.test.ts`.

- [ ] **Step 5: Mutation + commit**

Mutation: remove the `sort` in `flushSavings` - the order test fails; restore. Commit `feat(extension): send savings events in batches`.

---

### Task 4: Capture close events

**Files:**
- Modify: `extension/src/background/handlers.ts`
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `recordSavings` from Task 3.

- [ ] **Step 1: Write the failing tests** (one per site; use the existing mocks)

```ts
test('CLOSE_TO_SAVE records a close for every tab it removed', async () => {
  // existing CLOSE_TO_SAVE arrangement; chrome.tabs.query -> [{id: 10, url: 'https://a.com'}]
  await handleMessage({ type: 'CLOSE_TO_SAVE', sessionId: 's1' });
  expect(await getSavingsQueue()).toEqual([
    expect.objectContaining({ kind: 'close', url: 'https://a.com', mb: 90 }),
  ]);
});

test('TAB_CLOSE_DUPES records only the removed copies', async () => { /* 2 copies -> 1 event */ });
test('a tab delete that closes an open copy records a close', async () => { /* TAB_DELETE with url */ });
test('LOAD_SESSION records the tabs its close phase removed', async () => { /* plan.close ids -> urls */ });
test('cleanup records only the tabs it actually deleted', async () => { /* one delete rejects -> one event */ });
```

- [ ] **Step 2: Run, expect failures**

Run: `npx jest src/background/handlers.test.ts -t "records"`.

- [ ] **Step 3: Implement**

- `CLOSE_TO_SAVE`: after `appendClientAction`, `await recordSavings('close', closing.map((t) => ({ url: t.url })));`.
- `TAB_CLOSE_DUPES`: after `appendClientAction`, `await recordSavings('close', extras);`.
- `closeUrlsInSessionWindow`: after a successful `chrome.tabs.remove(ids)`, `await recordSavings('close', open.filter((t) => ids.includes(t.id as number)));` then return the count.
- `LOAD_SESSION` close phase: `const closingTabs = tabs.filter((t) => t.id != null && plan.close.includes(t.id));` after the successful remove (inside the `try`, after the await) `await recordSavings('close', closingTabs.map((t) => ({ url: t.url })));`.
- `cleanupSession`: inside the loop, only record on success: `let closedUrls: string[] = []; ... try { await client.deleteTab(...); closedUrls.push(existing.find((t) => t.id === id)?.url ?? ''); } catch {}` then `await recordSavings('close', closedUrls.filter(Boolean).map((url) => ({ url })));` after the loop.

- [ ] **Step 4: Run green, full jest, mutation**

Mutation for the cleanup case: record before the try - the "one delete rejects" test fails. Mutation for CLOSE_TO_SAVE: use `targets` instead of `closing` - the test fails (records saved-but-not-open urls). Restore both. Run `npx jest src/background`.

- [ ] **Step 5: Commit** `feat(extension): record savings when tabs close`.

---

### Task 5: Suspended and reopened tabs

**Files:**
- Modify: `extension/src/shared/engine/restore.ts` (`onSuspended` option)
- Modify: `extension/src/background/handlers.ts` (RESTORE, RESTORE_TABS, LOAD_SESSION open, ACTIVATE_TAB)
- Test: `extension/src/shared/engine/restore.test.ts`, `extension/src/background/handlers.test.ts`

**Interfaces:**
- `executeRestore(..., opts)` gains `onSuspended?: (tabs: { url: string; tabId: number }[]) => void`, called once per chunk after the discard calls, containing only tabs whose `discard` resolved.
- Consumes `recordReopened`, `recordSavings('suspend', ...)`.

- [ ] **Step 1: Failing engine test**

```ts
test('onSuspended reports only the tabs the adapter actually discarded', async () => {
  const seen: { url: string; tabId: number }[] = [];
  const { adapter } = mkAdapter({ discardThrows: [111] });
  await executeRestore(adapter, cursorWith(12), {
    suspend: { enabled: true, warmTabs: 10 },
    onSuspended: (tabs) => seen.push(...tabs),
  });
  expect(seen.map((t) => t.tabId)).toEqual([110, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121]);
  expect(seen[0].url).toBe('https://example.com/110');
});
```

`cursorWith(n)` builds a single flat group with urls `https://example.com/${id}` matching the existing `mkAdapter` id scheme; use the existing fixture builder instead of inventing a second one.

- [ ] **Step 2: Run, expect failure**

Run: `npx jest src/shared/engine/restore.test.ts`.

- [ ] **Step 3: Implement the engine hook**
In `executeRestore`, add the option and collect per chunk:

```ts
const discarded: { url: string; tabId: number }[] = [];
const urlById = new Map<number, string>();
const discardTab = async (id: number) => {
  try {
    await adapter.discard(id);
    const url = urlById.get(id);
    if (url) discarded.push({ url, tabId: id });
  } catch {
    // stays live
  }
};
```

`allTabs` does not carry tab ids today; when a tab is created the pending entry already holds
`{ id, index }`, so record `urlById.set(id, allTabs[index].url)`. After each chunk's discards
resolve, call `opts.onSuspended?.(discarded.splice(0))`.
Handlers:

```ts
const suspended: { url: string; tabId: number }[] = [];
const onSuspended = (tabs: { url: string; tabId: number }[]) =>
  void recordSavings('suspend', tabs.map((t) => ({ url: t.url, discarded: true })));
```

Pass `onSuspended` to all three `executeRestore` calls.
- `RESTORE`: after restore completes, `await recordReopened(createdTabs);` (already collected).
- `RESTORE_TABS`: after the loop, `await recordReopened(created);`.
- `LOAD_SESSION` open phase: `await recordReopened(groups.flatMap((g) => g.urls).map((url) => ({ url })));` after `executeRestore`.
- `ACTIVATE_TAB`: after `tabs.update`, `if (target.discarded) await recordReopened([{ url: target.url }]);`.

- [ ] **Step 4: Tests green + mutations**

Handler tests: restore records reopen for created urls; load records reopen for opened urls; activate records only when `discarded === true`; suspend recorded with `discarded: true` (40 for YouTube). Mutations: drop the `discarded` flag -> suspend MB becomes 320 (test fails); drop the `target.discarded` guard -> open-tab activation records a reopen (test fails). Run `npx jest src/background src/shared/engine/restore.test.ts`.

- [ ] **Step 5: Commit** `feat(extension): record suspend and reopen savings`.

---

### Task 6: History steps

**Files:**
- Modify: `extension/src/background/handlers.ts` (the `CLIENT_UNDO` / `CLIENT_HISTORY_STEP` case)
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- No signature change; uses tab snapshots around `applyClientAction`.

- [ ] **Step 1: Failing tests**

```ts
test('undoing a close records a reopen for the tab it created', async () => { /* ids 30 appeared */ });
test('redoing a close records a close for the tab it removed', async () => { /* ids 30 disappeared */ });
test('undoing a stale archive records nothing', async () => { /* stale-archive entry, same tab ids */ });
```

- [ ] **Step 2: Run, expect failures**

Run: `npx jest src/background/handlers.test.ts -t "records"`.

- [ ] **Step 3: Implement**

Before `applyClientAction`, snapshot the session window's tabs; after it, snapshot again. Diff by id:

```ts
const sessionWindow = await loadedBinding(acting.sessionId).catch(() => null);
const before = sessionWindow
  ? await chrome.tabs.query({ windowId: sessionWindow.windowId }).catch(() => [])
  : [];
const { createdIds } = await applyClientAction(clientUndoAdapter, acting, direction);
const after = sessionWindow
  ? await chrome.tabs.query({ windowId: sessionWindow.windowId }).catch(() => [])
  : [];
const beforeIds = new Set(before.map((t) => t.id));
const afterIds = new Set(after.map((t) => t.id));
const appeared = after.filter((t) => t.id != null && !beforeIds.has(t.id));
const disappeared = before.filter((t) => t.id != null && !afterIds.has(t.id));
await recordReopened(appeared.map((t) => ({ url: t.url })));
if (acting.kind !== 'stale-archive') {
  await recordSavings('close', disappeared.map((t) => ({ url: t.url })));
}
```

Keep `createdIds` usage for the existing history patch unchanged. If the binding is missing, record nothing (the toasts are read-only anyway).

- [ ] **Step 4: Green + mutations**

Update the existing CLIENT_UNDO tests' `chrome.tabs.query` queues (two calls now). Mutations: remove the `stale-archive` guard -> the archive test fails; swap appeared/disappeared -> both direction tests fail. Run `npx jest src/background`.

- [ ] **Step 5: Commit** `feat(extension): record savings for history steps`.

---

### Task 7: Backend model, POST endpoint, reversal

**Files:**
- Modify: `backend/prisma/schema.prisma`
- Create: `backend/prisma/migrations/20261027120000_add_savings_event/migration.sql`
- Create: `backend/src/savings/savings.module.ts`, `savings.service.ts`, `savings.controller.ts`
- Create: `backend/src/savings/dto/post-savings.dto.ts`
- Modify: `backend/src/app.module.ts`
- Test: `backend/src/savings/savings.service.spec.ts`

**Interfaces:**
- Produces: `SavingsService.record(userId: string, events: SavingsEventDto[]): Promise<{ accepted: number; duplicates: number; reversed: number }>`, `SavingsService.summary(userId, days, tzOffsetMinutes)`, `SavingsService.prune(userId, retentionDays = 365)` (Task 8 completes `summary`).
- DTO: `PostSavingsDto { events: SavingsEventDto[] }`, `SavingsEventDto { id, kind, url, domain, mb, occurredAt }`.

- [ ] **Step 1: Schema + migration**

```prisma
model SavingsEvent {
  id         String   @id
  userId     String
  user       User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  kind       String
  url        String
  domain     String
  mb         Float
  occurredAt DateTime
  reversed   Boolean  @default(false)
  createdAt  DateTime @default(now())

  @@index([userId, occurredAt])
  @@index([userId, domain])
  @@index([userId, url, reversed])
}
```

Add `savingsEvents SavingsEvent[]` to `User`. Migration SQL follows the `OperationLog` shape (`TEXT` ids, `DOUBLE PRECISION`, `TIMESTAMP(3)`, FK cascade, three `-- CreateIndex` blocks).

Run in `backend/`: `npx prisma migrate dev --name add_savings_event` (writes the folder) then `npx prisma generate`.

- [ ] **Step 2: Failing unit tests**

```ts
test('records events and reverses the newest unmatched saving for a reopen', async () => {
  // prisma mock returns two candidate savings at occurredAt 1 and 2
  const res = await service.record('u1', [close(1), close(2), reopen(3)]);
  expect(res).toEqual({ accepted: 3, duplicates: 0, reversed: 1 });
  expect(update).toHaveBeenCalledWith({ where: { id: 'saving-2' }, data: { reversed: true } });
});

test('a duplicate id is skipped, not counted twice', async () => {
  create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: '5' }));
  expect(await service.record('u1', [close(1)])).toEqual({ accepted: 0, duplicates: 1, reversed: 0 });
});

test('a reopen never touches another user\'s events', async () => {
  await service.record('u1', [reopen(1)]);
  expect(findFirst.mock.calls[0][0].where).toMatchObject({ userId: 'u1' });
});

test('an event more than an hour in the future is rejected', async () => {
  await expect(service.record('u1', [close(Date.now() + 3_600_001)])).rejects.toBeInstanceOf(BadRequestException);
});
```

Use a hand-rolled `prisma` mock with `savingsEvent.create/findFirst/update` and `$transaction: (fn) => fn(mock)`. Mock `prune` with `vi.spyOn`.

- [ ] **Step 3: Run, expect failure**

Run: `npx vitest run src/savings/savings.service.spec.ts`.

- [ ] **Step 4: Implement**

`dto/post-savings.dto.ts`:

```ts
export class SavingsEventDto {
  @IsUUID() id: string;
  @IsIn(['close', 'suspend', 'reopen']) kind: 'close' | 'suspend' | 'reopen';
  @IsUrl() url: string;
  @IsString() @MaxLength(255) domain: string;
  @IsNumber() @Min(0) @Max(1000) mb: number;
  @IsISO8601() occurredAt: string;
}

export class PostSavingsDto {
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(500)
  @ValidateNested({ each: true }) @Type(() => SavingsEventDto)
  events: SavingsEventDto[];
}
```

`savings.service.ts`:

```ts
const HOUR = 3_600_000;

@Injectable()
export class SavingsService {
  constructor(private readonly prisma: PrismaService) {}

  async record(userId: string, events: SavingsEventDto[]) {
    const now = Date.now();
    const sorted = [...events].sort(
      (a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt),
    );
    if (sorted.some((e) => Date.parse(e.occurredAt) > now + HOUR)) {
      throw new BadRequestException('occurredAt is in the future');
    }
    let accepted = 0, duplicates = 0, reversed = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const e of sorted) {
        try {
          await tx.savingsEvent.create({
            data: {
              id: e.id, userId, kind: e.kind, url: e.url, domain: e.domain,
              mb: e.mb, occurredAt: new Date(e.occurredAt),
            },
          });
          accepted += 1;
        } catch (err) {
          if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
            duplicates += 1;
            continue;
          }
          throw err;
        }
        if (e.kind === 'reopen') {
          const target = await tx.savingsEvent.findFirst({
            where: {
              userId, url: e.url, reversed: false, kind: { in: ['close', 'suspend'] },
            },
            orderBy: { occurredAt: 'desc' },
          });
          if (target) {
            await tx.savingsEvent.update({ where: { id: target.id }, data: { reversed: true } });
            reversed += 1;
          }
        }
      }
    });
    void this.prune(userId).catch(() => {});
    return { accepted, duplicates, reversed };
  }

  async prune(userId: string, retentionDays = 365) {
    const olderThan = new Date(Date.now() - retentionDays * 86_400_000);
    const res = await this.prisma.savingsEvent.deleteMany({
      where: { userId, occurredAt: { lt: olderThan } },
    });
    return res.count;
  }
}
```

Controller: `@Controller('savings')`, `@Post('events')` -> `this.savings.record(user.id, dto.events)` (Nest returns 201). Register `SavingsModule` in `app.module.ts`.

- [ ] **Step 5: Green + mutations**

Mutation: change `orderBy: { occurredAt: 'desc' }` to `asc` - the reversal test fails; remove the P2002 branch - duplicate test fails. Run `npx vitest run src/savings` + `npx tsc --noEmit`. Commit `feat(backend): store savings events and reverse reopened ones`.

---

### Task 8: Summary endpoint

**Files:**
- Modify: `backend/src/savings/savings.service.ts`
- Modify: `backend/src/savings/savings.controller.ts`
- Create: `backend/src/savings/dto/summary-query.dto.ts`, `backend/src/savings/savings.time.ts`
- Test: `backend/src/savings/savings.service.spec.ts`, `backend/src/savings/savings.time.spec.ts`
- Create: `backend/test/savings.e2e-spec.ts`

**Interfaces:**
- `summary(userId: string, days: number, tzOffsetMinutes: number): Promise<SavingsSummary>` (shape from the spec).
- Helpers in `savings.time.ts`: `localDayKey(ms: number, tzMinutes: number): string`, `localDayStartUtc(dayKey: string, tzMinutes: number): number`.

- [ ] **Step 1: Failing time/aggregation tests**

```ts
test('a 23:30 UTC event is the next local day at +420', () => {
  const ms = Date.parse('2026-10-27T16:30:00.000Z'); // 23:30 in +07
  expect(localDayKey(ms, 420)).toBe('2026-10-27');
  expect(localDayKey(ms, 0)).toBe('2026-10-27');
  expect(localDayKey(Date.parse('2026-10-27T18:30:00.000Z'), 420)).toBe('2026-10-28');
});

test('summary fills every day and sums net savings', async () => { /* rows for 2 of 7 days */ });
```

- [ ] **Step 2: Run, expect failure**

Run: `npx vitest run src/savings`.

- [ ] **Step 3: Implement**

`savings.time.ts`:

```ts
const DAY = 86_400_000;

export function localDayKey(ms: number, tzMinutes: number): string {
  return new Date(ms + tzMinutes * 60_000).toISOString().slice(0, 10);
}

export function localDayStartUtc(dayKey: string, tzMinutes: number): number {
  return Date.parse(`${dayKey}T00:00:00.000Z`) - tzMinutes * 60_000;
}
```

`savings.service.ts`:

```ts
const netWhere = (userId: string, from?: Date) => ({
  userId,
  reversed: false,
  kind: { in: ['close', 'suspend'] },
  ...(from ? { occurredAt: { gte: from } } : {}),
});

async summary(userId: string, days: number, tzOffsetMinutes: number) {
  const tz = tzOffsetMinutes;
  const todayKey = localDayKey(Date.now(), tz);
  const todayStart = new Date(localDayStartUtc(todayKey, tz));
  const weekStart = new Date(
    localDayStartUtc(localDayKey(Date.now() - 6 * 86_400_000, tz), tz),
  );
  const oldestKey = localDayKey(Date.now() - (days - 1) * 86_400_000, tz);
  const from = new Date(localDayStartUtc(oldestKey, tz));

  const [total, today, week, first, rows, domains] = await Promise.all([
    this.prisma.savingsEvent.aggregate({ where: netWhere(userId), _sum: { mb: true } }),
    this.prisma.savingsEvent.aggregate({ where: netWhere(userId, todayStart), _sum: { mb: true } }),
    this.prisma.savingsEvent.aggregate({ where: netWhere(userId, weekStart), _sum: { mb: true } }),
    this.prisma.savingsEvent.aggregate({ where: netWhere(userId), _min: { occurredAt: true } }),
    this.prisma.$queryRaw<DailyRow[]>`
      SELECT to_char(date_trunc('day', "occurredAt" + make_interval(mins => ${tz})), 'YYYY-MM-DD') AS "date",
             COALESCE(SUM(CASE WHEN "kind" IN ('close','suspend') AND "reversed" = false
                               THEN "mb" ELSE 0 END), 0)::float8 AS "savedMb",
             COALESCE(SUM(CASE WHEN "kind" = 'close' AND "reversed" = false
                               THEN "mb" ELSE 0 END), 0)::float8 AS "closedMb",
             COALESCE(SUM(CASE WHEN "kind" = 'suspend' AND "reversed" = false
                               THEN "mb" ELSE 0 END), 0)::float8 AS "suspendedMb",
             COUNT(*) FILTER (WHERE "kind" = 'close')::int AS "closed",
             COUNT(*) FILTER (WHERE "kind" = 'suspend')::int AS "suspended",
             COUNT(*) FILTER (WHERE "kind" = 'reopen')::int AS "reversed"
      FROM "SavingsEvent"
      WHERE "userId" = ${userId} AND "occurredAt" >= ${from}
      GROUP BY 1
    `,
    this.prisma.savingsEvent.groupBy({
      by: ['domain'],
      where: netWhere(userId),
      _sum: { mb: true },
      _count: { _all: true },
      orderBy: { _sum: { mb: 'desc' } },
      take: 5,
    }),
  ]);

  const byDate = new Map(rows.map((r) => [r.date, r]));
  const daily = Array.from({ length: days }, (_v, i) => {
    const key = localDayKey(Date.now() - (days - 1 - i) * 86_400_000, tz);
    const row = byDate.get(key);
    return {
      date: key,
      savedMb: Number(row?.savedMb ?? 0),
      closedMb: Number(row?.closedMb ?? 0),
      suspendedMb: Number(row?.suspendedMb ?? 0),
      closed: Number(row?.closed ?? 0),
      suspended: Number(row?.suspended ?? 0),
      reversed: Number(row?.reversed ?? 0),
    };
  });

  return {
    totalMb: Number(total._sum.mb ?? 0),
    todayMb: Number(today._sum.mb ?? 0),
    last7Mb: Number(week._sum.mb ?? 0),
    firstEventAt: first._min.occurredAt?.toISOString() ?? null,
    daily,
    topDomains: domains.map((d) => ({
      domain: d.domain,
      savedMb: Number(d._sum.mb ?? 0),
      tabs: d._count._all,
    })),
  };
}
```

`summary-query.dto.ts`: `days` and `tzOffsetMinutes`, both `@IsOptional @Type(() => Number) @IsInt` with min/max and defaults (30, 0).

Controller: `@Get('summary')` -> `this.savings.summary(user.id, q.days, q.tzOffsetMinutes)`.

E2E (`test/savings.e2e-spec.ts`, AppModule like operations, no AI mocks needed):

```ts
test('a batch is idempotent and a reopen reverses the saving', async () => {
  const events = [closeEvent('e1', 'https://youtube.com/watch?v=1', 320, now)];
  await post(token, events).expect(201);
  await post(token, events).expect(201); // duplicates
  const afterClose = await summary(token, 'days=30&tzOffsetMinutes=420');
  expect(afterClose.body.totalMb).toBe(320);
  await post(token, [reopenEvent('e2', 'https://youtube.com/watch?v=1', now + 1000)]).expect(201);
  const afterOpen = await summary(token, 'days=30&tzOffsetMinutes=420');
  expect(afterOpen.body.totalMb).toBe(0);
  expect(afterOpen.body.daily.at(-1)).toMatchObject({ reversed: 1 });
});

test('another user sees nothing', async () => { /* otherToken summary -> all zeros */ });
test('an event lands on its own local day, not UTC', async () => {
  const at = new Date(Date.now() - 60_000);
  await post(token, [closeEvent('tz1', 'https://example.com/tz', 90, at.toISOString())]).expect(201);
  const res = await summary(token, 'days=7&tzOffsetMinutes=420');
  const key = new Date(at.getTime() + 420 * 60_000).toISOString().slice(0, 10);
  expect(res.body.daily.find((d: { date: string }) => d.date === key).savedMb).toBeGreaterThan(0);
});
test('bad kind / 501 events are 400', async () => { /* ... */ });
```

- [ ] **Step 4: Run unit + e2e**

`npx vitest run src/savings` then `npx vitest run --config vitest.config.e2e.ts test/savings.e2e-spec.ts` (Docker up; migration applied). Mutation: drop `reversed: false` from `netWhere` - the reopen e2e fails; remove the day fill loop - the 7-bucket test fails. Restore.

- [ ] **Step 5: Commit** `feat(backend): serve the savings summary`.

---

### Task 9: Extension summary fetch wiring

**Files:**
- Modify: `extension/src/background/handlers.ts` (already added in Task 3 - verify)
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `GET_SAVINGS` (Task 3).

- [ ] **Step 1: Add the missing assertions**

```ts
test('GET_SAVINGS forwards days and the timezone offset', async () => {
  await handleMessage({ type: 'GET_SAVINGS', days: 7, tzOffsetMinutes: 420 });
  expect(getSavingsSummary).toHaveBeenCalledWith('tok', 7, 420);
});
test('GET_SAVINGS maps a network failure to queued-offline', async () => { /* ... */ });
```

- [ ] **Step 2: Run** (`npx jest src/background/handlers.test.ts -t GET_SAVINGS`); if they already pass from Task 3, keep them as the pin and do not duplicate the implementation.

- [ ] **Step 3: Mutation** - swap `msg.days` for a constant 30; the forwarding test fails. Restore.

- [ ] **Step 4: Commit** `test(extension): pin the savings summary request` (only if Step 1 added tests; otherwise fold into Task 3 and skip).

---

### Task 10: Dashboard component and styles

**Files:**
- Create: `extension/src/manager/SavingsChart.tsx`, `extension/src/manager/SavingsDashboard.tsx`
- Create: `extension/src/manager/formatMb.ts`, test `formatMb.test.ts`
- Modify: `extension/src/styles.css`
- Modify: `extension/src/shared/i18n/messages.ts` (en + vi)
- Test: `extension/src/manager/SavingsDashboard.test.tsx`, append to `extension/src/styles.test.ts`

**Interfaces:**
- `formatMb(mb: number): { value: string; unit: 'MB' | 'GB' }` (> 999 MB -> GB with one decimal, locale-independent dot).
- `<SavingsDashboard />` sends `FLUSH_SAVINGS` then `GET_SAVINGS { days, tzOffsetMinutes }`.
- `<SavingsChart daily={...} label={(d) => string} />` renders one focusable button per day.

- [ ] **Step 1: Failing tests**

```ts
test('formats MB below a thousand and GB above with one decimal', () => {
  expect(formatMb(940)).toEqual({ value: '940', unit: 'MB' });
  expect(formatMb(1536)).toEqual({ value: '1.5', unit: 'GB' });
});

test('renders the total, today and one bar per day', async () => {
  render(<I18nProvider><SavingsDashboard /></I18nProvider>);
  expect(await screen.findByText('1.5')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: /2026-10-/ })).toHaveLength(30);
});

test('switching to 7 days refetches with days=7', async () => {
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'savings.range7') }));
  await waitFor(() => expect(lastGetSavings()).toMatchObject({ days: 7 }));
});

test('the empty state replaces the chart with the call to action', async () => { /* totals 0, no bars */ });
test('a failed load shows the retry state', async () => { /* send -> { ok:false, error:'savings-load-failed' } */ });
```

- [ ] **Step 2: Run, expect module-not-found**

Run: `npx jest src/manager/SavingsDashboard.test.tsx`.

- [ ] **Step 3: Implement**

`formatMb.ts`:

```ts
export function formatMb(mb: number): { value: string; unit: 'MB' | 'GB' } {
  const safe = Number.isFinite(mb) && mb > 0 ? mb : 0;
  if (safe < 1000) return { value: String(Math.round(safe)), unit: 'MB' };
  return { value: (safe / 1024).toFixed(1), unit: 'GB' };
}
```

`SavingsChart.tsx` (HTML bars over a CSS grid - jsdom can query and focus them, and there is no
dependency):

```tsx
export function SavingsChart({
  daily, label, ariaLabel,
}: { daily: SavingsDaily[]; label: (row: SavingsDaily) => string; ariaLabel: string }) {
  const max = Math.max(1, ...daily.map((d) => d.savedMb));
  return (
    <figure className="savings-chart" role="img" aria-label={ariaLabel}>
      <div className="savings-bars">
        {daily.map((d) => (
          <button key={d.date} type="button" className="savings-bar" aria-label={label(d)}>
            <span className="savings-bar-closed"
              style={{ height: `${(d.closedMb / max) * 100}%` }} />
            <span className="savings-bar-suspended"
              style={{ height: `${(d.suspendedMb / max) * 100}%` }} />
          </button>
        ))}
      </div>
      <figcaption className="savings-axis">
        <span>{daily[0]?.date}</span>
        <span>{daily.at(-1)?.date}</span>
      </figcaption>
    </figure>
  );
}
```

`.savings-bar` is `display: flex; flex-direction: column-reverse; align-items: stretch` so the
two spans stack from the baseline; the container has a repeating-linear-gradient grid using the
muted token at 18% (no SVG grid needed).

`SavingsDashboard.tsx`: state `{ data, loading, error, days }`; `load()` sends `FLUSH_SAVINGS` then `GET_SAVINGS`; request key ref guards stale responses; renders eyebrow/hero/range links/chart/cards/empty/error per the spec.

Catalog keys (both catalogs): `savings.title` (vi: "Tiet kiem RAM"), `savings.estimate`, `savings.totalLabel`, `savings.since`, `savings.today`, `savings.range7`, `savings.range30`, `savings.range90`, `savings.chartAria`, `savings.legendClosed`, `savings.legendSuspended`, `savings.topDomains`, `savings.tabsCount`, `savings.methodTitle`, `savings.methodBody`, `savings.emptyTitle`, `savings.emptyBody`, `savings.emptyAction`, `savings.errorRetry`, `palette.savings`; error key `error.savingsLoadFailed` in both catalogs plus the
`ERROR_KEYS` row `'savings-load-failed': 'error.savingsLoadFailed'` in `shared/i18n/errors.ts`.

CSS: add `.savings-view`, `.savings-eyebrow`, `.savings-hero`, `.savings-total`, `.savings-since`, `.savings-card`, `.savings-ranges`, `.savings-range`, `.savings-chart`, `.savings-bars`, `.savings-bar`, `.savings-bar-closed` (`var(--accent)`), `.savings-bar-suspended` (`var(--swatch-blue)`), `.savings-axis`, `.savings-legend`, `.savings-domains`, `.savings-domain-bar`, `.savings-method`, `.savings-empty`, `.savings-skeleton`, and the `max-width: 720px` overrides (hero wrap, cards stack, no horizontal scroll).

- [ ] **Step 4: Run green + sheet guard**

Append to `styles.test.ts`: `.savings-bar-closed` and `.savings-bar-suspended` use `var(--accent)` / `var(--swatch-blue)` (no hardcoded hex), and `.savings-range[aria-pressed="true"]` has a visible rule. Mutation: hardcode `#e8590c` on `.savings-bar-closed` - the guard fails; restore. Run `npx jest src/manager src/styles.test.ts` and `npx tsc --noEmit`.

- [ ] **Step 5: Commit** `feat(extension): render the savings dashboard`.

---

### Task 11: Manager navigation

**Files:**
- Modify: `extension/src/manager/App.tsx`, `extension/src/manager/commands.ts`, `extension/src/shared/i18n/messages.ts` (if `palette.savings` was not added), `extension/src/styles.css` (icon button pressed state if needed)
- Test: `extension/src/manager/App.test.tsx`, `extension/src/manager/commands.test.ts`

**Interfaces:**
- `App` state `const [view, setView] = useState<'sessions' | 'savings'>('sessions')`.
- `CommandActions.openSavings: () => void`; command `{ id: 'action:savings', label: t('palette.savings'), run: actions.openSavings }`.

- [ ] **Step 1: Failing tests**

```ts
test('the topbar savings button shows the dashboard and toggles back', async () => { /* aria-pressed */ });
test('selecting a session in the rail returns to the sessions view', async () => { /* open savings first */ });
test('the palette opens the savings dashboard', async () => { /* run action:savings */ });
```

- [ ] **Step 2: Run, expect failures**

Run: `npx jest src/manager/App.test.tsx -t savings`.

- [ ] **Step 3: Implement**

- Icon button after History and before Settings, `aria-pressed={view === 'savings'}`, `aria-label={t('savings.title')}`, `onClick={() => setView((v) => (v === 'savings' ? 'sessions' : 'savings'))}`.
- The detail area: `{view === 'savings' ? <SavingsDashboard /> : sessionLoading && !session ? <LoadingSkeleton /> : session ? <SessionDetail .../> : <EmptyState />}`.
- `openSavings: () => setView('savings')` in the palette actions; `commands.ts` gains the command entry.
- SessionRail selection handler wraps the existing `setActiveId` with `setView('sessions')`.

- [ ] **Step 4: Green + mutations**

Mutation: drop the `setView('sessions')` on rail select - the rail test fails; remove `aria-pressed` - the button test fails. Run `npx jest src/manager` + `npx tsc --noEmit` + `npm run build`.

- [ ] **Step 5: Commit** `feat(extension): open the dashboard from the manager`.

---

### Task 12: Playwright end-to-end

**Files:**
- Create: `extension/e2e/savings.spec.ts`
- Modify (if needed): `extension/e2e/responsive.spec.ts` (a 400px pass over the dashboard inside the new spec is preferred)

**Interfaces:**
- Reuses the `api()` + register + `AUTH_LOGIN` + persistent-context pattern from `e2e/maintenance.spec.ts`.

- [ ] **Step 1: Write one real chain**

1. Register a user over HTTP, create one session, sync 3 tabs (YouTube, Figma, example.com).
2. POST `/savings/events` with three `close` events and one `reopen` for the YouTube url.
3. Seed the binding (`seedBinding`) and launch the extension, log in through the popup.
4. Open the manager, click the savings button, poll until `.savings-total` shows the expected value (320 + 220 + 90 - 320 = 310 MB -> "310 MB").
5. Switch to 7 days; assert 7 `.savings-bar` buttons.
6. Assert `document.documentElement.scrollWidth <= window.innerWidth` at 400px (set viewport, re-open the view).
7. A second user with no events sees `.savings-empty`.

- [ ] **Step 2: Run it**

Rebuild the backend container first (`docker compose up -d --build backend`), then `npm run build` in `extension/`, then `npx playwright test e2e/savings.spec.ts`.

- [ ] **Step 3: Mutation**

Remove the reopen POST from step 2 (expected 630 MB) - the total assertion fails; restore. Also verify the empty-state test depends on the second user.

- [ ] **Step 4: Commit** `test(extension): cover the savings dashboard end to end`.

---

### Task 13: Full gate and docs

**Files:**
- Modify: `AGENTS.md` (History block + owed note), `docs/decisions.md` (R1-R9)
- Create: `.superpowers/sdd/2026-10-27-ram-savings/progress.md`

- [ ] **Step 1: Run every gate and read the output**

`extension/`: `npx jest`, `npx tsc --noEmit`, `npm run build`, `npx playwright test` (Docker up).
`backend/`: `npm test`, `npm run test:e2e`, `npm run lint`, `npx tsc --noEmit`.
Repo root: `node scripts/check-english.mjs`, `node scripts/check-english.test.mjs`.
Also `git diff --stat` over `ai-service/` (must be empty).

- [ ] **Step 2: Write the docs**

AGENTS History block: what shipped (R1-R9), the real bugs the runs caught, mutations actually run, final counts read from output, non-goals (no backfill, no measured RSS, no per-event UI, no export, no undo). `docs/decisions.md`: nine rows with reasons.

- [ ] **Step 3: Re-run the English guard** (it scans new docs) and commit `docs: record the ram savings dashboard round`.

- [ ] **Step 4: Report** the numbers, the manual check list, and the open non-goals. Do not push unless asked.

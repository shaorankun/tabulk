# Durable Client History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the four Chrome-only client history entries survive a browser restart, still actionable when their tabs can be re-found by URL and read-only otherwise.

**Architecture:** Move the one-slot client history from `chrome.storage.session` to `chrome.storage.local`; add a pure `resolveEntryTabs` that re-validates stored tab ids against the live tabs (pair check defeats id reuse, URL match repairs after a restart); gate each direction with `needsLiveIds`/`canStep`; return the repaired view from `CLIENT_HISTORY_LIST`; the concrete adapter retries a rejected `windowId` without it. Extension-only; the backend contract and `ai-service/` are untouched.

**Tech Stack:** TypeScript, MV3 service worker, React (manager), Jest + ts-jest, Playwright (Chromium bundle).

**Spec:** `docs/superpowers/specs/2026-10-11-durable-client-history-design.md` (decisions P5f-D1..D8, P5f-S1)

## Global Constraints

- All code, comments and test names are **English**; user-facing strings come only from `extension/src/shared/i18n/messages.ts` (default locale `vi`). Run `node scripts/check-english.mjs` before a task is done.
- `backend/` and `ai-service/` must have an empty `git diff --stat` for the whole plan (`git diff --stat HEAD -- backend ai-service`).
- The manager UI must never call `chrome.*` directly — it goes through `manager/service.ts` / message types in `shared/protocol.ts`.
- `chrome.runtime.sendMessage` is always 2-arg.
- Per task: `cd extension` then `npx jest <path>`; typecheck `npx tsc --noEmit`; before the round is done also `npm run build` and `npx playwright test`.
- Do not change the shape of `ClientHistoryEntry` or `ClientHistory` (spec Data model).
- Conventional Commits, message in English.

## Review Focus

Five input classes / failure modes the spec implies that must be pinned by a test in the owning task, most likely first:

1. **Id reuse after a restart** — a persisted `tabId` now names a *different* tab open in another window; acting on it would close/ungroup the wrong tab. Pinned in Task 2 (`refuses an id reused for a different url`).
2. **A live tab without a numeric `id`, or a missing `url`** — `chrome.tabs.query` is not guaranteed to return both; the list must not crash. Pinned in Task 3.
3. **A malformed stored entry** (no `tabs` array) — `CLIENT_HISTORY_LIST` must still render; id directions read-only. Pinned in Task 3.
4. **An id direction after a restart whose tabs are gone** — must be read-only and leave the cursor unchanged, never a wrong close. Pinned in Task 4.
5. **A close-to-save undone after a restart where the recorded `windowId` is dead** — must still reopen (current window). Pinned in Task 5.

---

### Task 1: Move the client history store to `chrome.storage.local`

**Files:**
- Modify: `extension/src/shared/storage.ts:80-90`
- Test: `extension/src/shared/storage.test.ts`
- Modify: `extension/src/background/handlers.test.ts` (the stale-archive "no local write" pin)

**Interfaces:**
- Consumes: `ClientHistory` (`shared/types.ts`).
- Produces: `getClientHistory(): Promise<ClientHistory | null>` and `setClientHistory(h: ClientHistory | null): Promise<void>` now backed by `chrome.storage.local.clientHistory` (unchanged signatures).

- [ ] **Step 1: Write the failing test** — append to `extension/src/shared/storage.test.ts`:

```ts
test('clientHistory persists in storage.local, never storage.session (P5f-D1)', async () => {
  (chrome.storage.local.set as jest.Mock).mockClear();
  (chrome.storage.session.set as jest.Mock).mockClear();
  const history = {
    entries: [{ id: 'a', kind: 'restore' as const, tabIds: [1], tabs: [], createdAt: 5 }],
    cursor: 1,
  };
  await setClientHistory(history);
  expect(chrome.storage.local.set).toHaveBeenCalledWith({ clientHistory: history });
  expect(chrome.storage.session.set).not.toHaveBeenCalled();
  expect(await getClientHistory()).toEqual(history);
});
```

- [ ] **Step 2: Run it, expect failure**

Run: `npx jest src/shared/storage.test.ts -t "storage.local, never storage.session"` (from `extension/`).
Expected: FAIL — `chrome.storage.local.set` not called (the impl still uses `session`).

- [ ] **Step 3: Move the store** — replace the two helpers in `extension/src/shared/storage.ts`:

```ts
export const getClientHistory = async (): Promise<ClientHistory | null> => {
  const v = (await chrome.storage.local.get('clientHistory')).clientHistory as
    | ClientHistory
    | undefined;
  return v && Array.isArray(v.entries) ? v : null;
};

export const setClientHistory = async (history: ClientHistory | null) => {
  if (history === null) await chrome.storage.local.remove('clientHistory');
  else await chrome.storage.local.set({ clientHistory: history });
};
```

- [ ] **Step 4: Run it, expect pass**

Run: `npx jest src/shared/storage.test.ts`.
Expected: PASS (all tests in the file).

- [ ] **Step 5: Repair the round-C stale-archive pin** — in `extension/src/background/handlers.test.ts`, the test `CLIENT_UNDO for stale-archive does NOT touch the session` (around line 1196) asserts `expect(chrome.storage.local.set).not.toHaveBeenCalled()`. That is now false by design: `setClientHistory` writes `clientHistory` to `local`. Replace only that final assertion (and its comment) with:

```ts
  // stale-archive is the only kind that skips sessionTouchedAt. The store itself now lives in
  // storage.local (P5f-D1), so the pin is the absence of the session marker, not the absence of
  // every local write.
  expect(chrome.storage.local.set).not.toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
```

- [ ] **Step 6: Run the handler suite, expect pass**

Run: `npx jest src/background/handlers.test.ts`.
Expected: PASS.

- [ ] **Step 7: Typecheck, guard, commit**

Run: `npx tsc --noEmit` (expect 0), then from the repo root `node scripts/check-english.mjs` (expect clean).

```bash
git add extension/src/shared/storage.ts extension/src/shared/storage.test.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): persist client history in storage.local (P5f-D1)"
```

---

### Task 2: Pure resolution helpers

**Files:**
- Modify: `extension/src/shared/types.ts` (add `LiveTab`)
- Modify: `extension/src/shared/engine/clientHistory.ts`
- Test: `extension/src/shared/engine/clientHistory.test.ts`

**Interfaces:**
- Consumes: `ClientActionKind`, `ClientHistoryEntry` (`../types`); `Direction` (`./clientUndo`).
- Produces:
  - `LiveTab = { id: number; url: string; windowId: number }` (in `../types`).
  - `needsLiveIds(kind: ClientActionKind, direction: Direction): boolean`.
  - `resolveEntryTabs(entry: ClientHistoryEntry, liveTabs: LiveTab[]): { entry: ClientHistoryEntry; found: number }`.
  - `canStep(entry: ClientHistoryEntry, direction: Direction, found: number): boolean`.

- [ ] **Step 1: Write the failing tests** — append to `extension/src/shared/engine/clientHistory.test.ts` (extend the existing import and add a `LiveTab` type import):

```ts
import {
  CLIENT_HISTORY_MAX,
  newClientEntryId,
  pushClientEntry,
  stepClientHistory,
  replaceClientEntry,
  needsLiveIds,
  resolveEntryTabs,
  canStep,
} from './clientHistory';
import type { ClientHistory, ClientHistoryEntry, LiveTab } from '../types';

const entry = (over: Partial<ClientHistoryEntry> = {}): ClientHistoryEntry => ({
  id: 'x',
  kind: 'restore',
  tabIds: [1],
  tabs: [{ url: 'https://a.com', windowId: 1 }],
  createdAt: 0,
  ...over,
});

test('needsLiveIds: only the id directions need live ids', () => {
  expect(needsLiveIds('restore', 'undo')).toBe(true);
  expect(needsLiveIds('restore', 'redo')).toBe(false);
  expect(needsLiveIds('close-to-save', 'undo')).toBe(false);
  expect(needsLiveIds('close-to-save', 'redo')).toBe(true);
  expect(needsLiveIds('dedupe-close', 'undo')).toBe(false);
  expect(needsLiveIds('dedupe-close', 'redo')).toBe(true);
  expect(needsLiveIds('stale-archive', 'undo')).toBe(true);
  expect(needsLiveIds('stale-archive', 'redo')).toBe(true);
});

test('resolveEntryTabs keeps a stored id when (id, url) match', () => {
  const live: LiveTab[] = [{ id: 7, url: 'https://a.com', windowId: 3 }];
  const r = resolveEntryTabs(entry({ tabIds: [7] }), live);
  expect(r.found).toBe(1);
  expect(r.entry.tabIds).toEqual([7]);
  expect(r.entry.tabs).toEqual([{ url: 'https://a.com', windowId: 3 }]);
});

test('resolveEntryTabs repairs by url when the stored id is gone', () => {
  const live: LiveTab[] = [{ id: 99, url: 'https://a.com', windowId: 4 }];
  const r = resolveEntryTabs(entry({ tabIds: [7] }), live);
  expect(r.found).toBe(1);
  expect(r.entry.tabIds).toEqual([99]);
  expect(r.entry.tabs).toEqual([{ url: 'https://a.com', windowId: 4 }]);
});

test('resolveEntryTabs refuses an id reused for a different url (Review Focus 1)', () => {
  const live: LiveTab[] = [{ id: 7, url: 'https://other.com', windowId: 3 }];
  const r = resolveEntryTabs(entry({ tabIds: [7] }), live);
  expect(r.found).toBe(0);
  expect(r.entry.tabIds).toEqual([7]);
  expect(r.entry.tabs).toEqual([{ url: 'https://a.com', windowId: 1 }]);
});

test('resolveEntryTabs matches two recorded tabs to two distinct live tabs', () => {
  const live: LiveTab[] = [
    { id: 5, url: 'https://a.com', windowId: 3 },
    { id: 6, url: 'https://a.com', windowId: 4 },
  ];
  const r = resolveEntryTabs(
    entry({ tabIds: [1, 2], tabs: [{ url: 'https://a.com', windowId: 1 }, { url: 'https://a.com', windowId: 2 }] }),
    live,
  );
  expect(r.found).toBe(2);
  expect(r.entry.tabIds).toEqual([5, 6]);
});

test('resolveEntryTabs leaves an unmatched tab untouched', () => {
  const r = resolveEntryTabs(entry({ tabIds: [7] }), []);
  expect(r.found).toBe(0);
  expect(r.entry.tabIds).toEqual([7]);
  expect(r.entry.tabs).toEqual([{ url: 'https://a.com', windowId: 1 }]);
});

test('canStep allows the url directions and gates the id directions (P5f-D3)', () => {
  expect(canStep(entry({ kind: 'restore' }), 'redo', 0)).toBe(true);
  expect(canStep(entry({ kind: 'restore' }), 'undo', 0)).toBe(false);
  expect(canStep(entry({ kind: 'restore' }), 'undo', 1)).toBe(true);
  expect(canStep(entry({ kind: 'dedupe-close' }), 'undo', 0)).toBe(true);
  expect(canStep(entry({ kind: 'stale-archive' }), 'redo', 0)).toBe(false);
  expect(canStep(entry({ kind: 'stale-archive' }), 'redo', 1)).toBe(true);
});
```

- [ ] **Step 2: Run, expect failure**

Run: `npx jest src/shared/engine/clientHistory.test.ts`.
Expected: FAIL — `needsLiveIds`/`resolveEntryTabs`/`canStep` are not exported.

- [ ] **Step 3: Add `LiveTab`** — append to `extension/src/shared/types.ts` after `ClientHistory`:

```ts
/** A live Chrome tab reduced to what a durable-history resolution needs (P5f-D2). */
export interface LiveTab {
  id: number;
  url: string;
  windowId: number;
}

/** The `CLIENT_HISTORY_LIST` view: repaired entries plus each entry's match count (P5f-D4). */
export interface ClientHistoryListResult {
  entries: ClientHistoryEntry[];
  cursor: number;
  found: Record<string, number>;
}
```

- [ ] **Step 4: Implement the helpers** — in `extension/src/shared/engine/clientHistory.ts`, extend the type import and append:

```ts
import type { ClientActionKind, ClientHistory, ClientHistoryEntry, LiveTab } from '../types';
import type { Direction } from './clientUndo';

/**
 * Whether a direction acts on live tab ids. `restore` opens forward / closes on undo;
 * `stale-archive` groups and ungroups by id; the two close kinds reopen by url on undo and
 * re-close by id on redo (P5f-D3).
 */
export function needsLiveIds(kind: ClientActionKind, direction: Direction): boolean {
  if (kind === 'restore') return direction === 'undo';
  if (kind === 'stale-archive') return true;
  return direction === 'redo';
}

/**
 * Re-validates an entry's stored ids against the live tabs. A stored id is kept only when a live
 * tab has the same id AND url (id reuse across a restart is refused); otherwise the tab is matched
 * by url; otherwise it is left untouched (P5f-D2). Never persists anything (P5f-D7).
 */
export function resolveEntryTabs(
  entry: ClientHistoryEntry,
  liveTabs: LiveTab[],
): { entry: ClientHistoryEntry; found: number } {
  const used = new Set<number>();
  const tabIds: number[] = [];
  let found = 0;
  const tabs = entry.tabs.map((t, i) => {
    const storedId = entry.tabIds[i];
    const pair =
      storedId !== undefined
        ? liveTabs.find((lt) => !used.has(lt.id) && lt.id === storedId && lt.url === t.url)
        : undefined;
    const match = pair ?? liveTabs.find((lt) => !used.has(lt.id) && lt.url === t.url);
    if (match) {
      used.add(match.id);
      found++;
      tabIds.push(match.id);
      return { url: t.url, windowId: match.windowId };
    }
    tabIds.push(storedId ?? -1);
    return { url: t.url, windowId: t.windowId };
  });
  return { entry: { ...entry, tabIds, tabs }, found };
}

/** P5f-D3: a row is actionable iff the direction is url-based or every tab resolved. */
export function canStep(entry: ClientHistoryEntry, direction: Direction, found: number): boolean {
  return !needsLiveIds(entry.kind, direction) || found === entry.tabs.length;
}
```

- [ ] **Step 5: Run, expect pass**

Run: `npx jest src/shared/engine/clientHistory.test.ts`.
Expected: PASS.

- [ ] **Step 6: Typecheck, guard, commit**

Run: `npx tsc --noEmit` (expect 0); `node scripts/check-english.mjs` (expect clean).

```bash
git add extension/src/shared/types.ts extension/src/shared/engine/clientHistory.ts extension/src/shared/engine/clientHistory.test.ts
git commit -m "feat(extension): add durable-history tab resolution helpers (P5f-D2/D3)"
```

---

### Task 3: `CLIENT_HISTORY_LIST` returns the resolved view

**Files:**
- Modify: `extension/src/background/handlers.ts` (imports; the `CLIENT_HISTORY_LIST` case near line 774; add a `liveTabsSnapshot` helper near `clientUndoAdapter`)
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `resolveEntryTabs` (Task 2), `LiveTab` (Task 2), `getClientHistory` (Task 1).
- Produces: `CLIENT_HISTORY_LIST` responds `{ ok: true, data: ClientHistoryListResult }`; a module-local `liveTabsSnapshot(): Promise<LiveTab[]>`.

- [ ] **Step 1: Write the failing tests** — in `extension/src/background/handlers.test.ts`, replace the test at ~line 1243 and add one:

```ts
test('CLIENT_HISTORY_LIST returns the stored history with an empty found map', async () => {
  await setClientHistory({ entries: [], cursor: 0 });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  const res = await handleMessage({ type: 'CLIENT_HISTORY_LIST' });
  expect(res).toEqual({ ok: true, data: { entries: [], cursor: 0, found: {} } });
});

test('CLIENT_HISTORY_LIST repairs ids by url after a restart (Review Focus 2, 3)', async () => {
  await setClientHistory({
    entries: [
      { id: 'a', kind: 'close-to-save', tabIds: [7], tabs: [{ url: 'https://x.com', windowId: 1 }], createdAt: 1 },
    ],
    cursor: 1,
  });
  // The live tab has a different id; one entry in the query has no numeric id and must be ignored.
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    { url: 'https://ignored.com', windowId: 9 },
    { id: 99, url: 'https://x.com', windowId: 4 },
  ]);
  const res = await handleMessage({ type: 'CLIENT_HISTORY_LIST' });
  expect(res).toEqual({
    ok: true,
    data: {
      entries: [
        { id: 'a', kind: 'close-to-save', tabIds: [99], tabs: [{ url: 'https://x.com', windowId: 4 }], createdAt: 1 },
      ],
      cursor: 1,
      found: { a: 1 },
    },
  });
});

test('CLIENT_HISTORY_LIST survives a malformed entry (Review Focus 3)', async () => {
  await setClientHistory({
    entries: [{ id: 'bad', kind: 'restore', tabIds: [1], createdAt: 1 } as any],
    cursor: 1,
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  const res = await handleMessage({ type: 'CLIENT_HISTORY_LIST' });
  expect(res.ok).toBe(true);
  expect((res as any).data.found).toEqual({ bad: 0 });
});
```

- [ ] **Step 2: Run, expect failure**

Run: `npx jest src/background/handlers.test.ts -t "CLIENT_HISTORY_LIST"`.
Expected: FAIL — the old response has no `found`; the malformed entry throws (`entry.tabs.map`).

- [ ] **Step 3: Add the helper** — in `extension/src/background/handlers.ts`, add `resolveEntryTabs` to the existing `clientHistory` import and add `LiveTab` to the `../shared/types` type import; then near `clientUndoAdapter`:

```ts
/** The live tabs reduced to what resolution needs; a tab without a numeric id is skipped. */
async function liveTabsSnapshot(): Promise<LiveTab[]> {
  const tabs = (await chrome.tabs.query({})) ?? [];
  return tabs
    .filter((t) => typeof t.id === 'number')
    .map((t) => ({ id: t.id as number, url: t.url ?? '', windowId: t.windowId }));
}
```

- [ ] **Step 4: Replace the `CLIENT_HISTORY_LIST` case**

```ts
      case 'CLIENT_HISTORY_LIST': {
        const history = (await getClientHistory()) ?? { entries: [], cursor: 0 };
        let liveTabs: LiveTab[] = [];
        try {
          liveTabs = await liveTabsSnapshot();
        } catch {
          liveTabs = [];
        }
        const found: Record<string, number> = {};
        const entries = history.entries.map((entry) => {
          try {
            const resolved = resolveEntryTabs(entry, liveTabs);
            found[entry.id] = resolved.found;
            return resolved.entry;
          } catch {
            // A malformed stored entry must not take the whole list down (Review Focus 3).
            found[entry.id] = 0;
            return entry;
          }
        });
        return { ok: true, data: { entries, cursor: history.cursor, found } };
      }
```

- [ ] **Step 5: Run, expect pass**

Run: `npx jest src/background/handlers.test.ts`.
Expected: PASS.

- [ ] **Step 6: Typecheck, guard, commit**

Run: `npx tsc --noEmit` (expect 0); `node scripts/check-english.mjs` (expect clean).

```bash
git add extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): resolve client history ids in CLIENT_HISTORY_LIST (P5f-D4)"
```

---

### Task 4: `CLIENT_UNDO` / `CLIENT_HISTORY_STEP` resolve and gate

**Files:**
- Modify: `extension/src/background/handlers.ts:751-772`
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `resolveEntryTabs`, `canStep` (Task 2), `liveTabsSnapshot` (Task 3), `stepClientHistory`, `applyClientAction`, `replaceClientEntry`.
- Produces: `CLIENT_UNDO` / `CLIENT_HISTORY_STEP` resolve the edge entry first; an id direction with incomplete resolution returns `{ ok: false, error: 'undo-failed' }` and leaves the cursor unchanged; otherwise the round-C behaviour.

- [ ] **Step 1: Write the failing tests** — replace the existing tests at lines 1196 and 1219 (both encode the old, now-wrong behaviour) and append two:

```ts
test('CLIENT_UNDO reopens a close-to-save by url after a restart (headline)', async () => {
  await setClientHistory({
    entries: [
      { id: 'a', kind: 'close-to-save', tabIds: [7], tabs: [{ url: 'https://x.com', windowId: 1 }], createdAt: 1 },
    ],
    cursor: 1,
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]); // the recorded id is gone after restart
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 99 } as any);
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: true, data: { kind: 'close-to-save' } });
  expect(chrome.tabs.create).toHaveBeenCalledWith({ windowId: 1, url: 'https://x.com' });
});

test('CLIENT_UNDO of an id direction with unresolved tabs is read-only (Review Focus 4)', async () => {
  await setClientHistory({
    entries: [
      { id: 'a', kind: 'restore', tabIds: [7], tabs: [{ url: 'https://x.com', windowId: 1 }], createdAt: 1 },
    ],
    cursor: 1,
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  (chrome.tabs.remove as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: false, error: 'undo-failed' });
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
  expect((await getClientHistory())?.cursor).toBe(1);
});
```

The two replaced tests (keep their intent, mock a matching live tab so the id path is reached):

```ts
test('CLIENT_UNDO for stale-archive does NOT touch the session (Review Focus 4)', async () => {
  await setClientHistory({
    entries: [
      { id: 'a', kind: 'stale-archive', tabIds: [42], tabs: [{ url: 'https://x.com', windowId: 1 }], createdAt: 1 },
    ],
    cursor: 1,
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 42, url: 'https://x.com', windowId: 1 }]);
  (chrome.tabs as any).ungroup = (chrome.tabs as any).ungroup ?? jest.fn();
  (chrome.tabs as any).ungroup.mockClear().mockResolvedValue(undefined);
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: true, data: { kind: 'stale-archive' } });
  expect((chrome.tabs as any).ungroup).toHaveBeenCalledWith([42]);
  expect(chrome.storage.local.set).not.toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('CLIENT_UNDO keeps the history when the inverse throws', async () => {
  await setClientHistory({
    entries: [
      { id: 'a', kind: 'restore', tabIds: [42], tabs: [{ url: 'https://x.com', windowId: 1 }], createdAt: 1 },
    ],
    cursor: 1,
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 42, url: 'https://x.com', windowId: 1 }]);
  (chrome.tabs.remove as jest.Mock).mockClear().mockRejectedValueOnce(new Error('boom'));
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: false, error: 'undo-failed' });
  expect((await getClientHistory())?.cursor).toBe(1);
});
```

- [ ] **Step 2: Run, expect failure**

Run: `npx jest src/background/handlers.test.ts -t "CLIENT_"`.
Expected: FAIL — the reopen test does not exist yet; the read-only test returns `ok:true` (a stale id is removed).

- [ ] **Step 3: Replace the handler** — in `extension/src/background/handlers.ts` replace the `CLIENT_UNDO` / `CLIENT_HISTORY_STEP` case body:

```ts
      case 'CLIENT_UNDO':
      case 'CLIENT_HISTORY_STEP': {
        const direction = msg.type === 'CLIENT_HISTORY_STEP' ? msg.direction : 'undo';
        const history = (await getClientHistory()) ?? { entries: [], cursor: 0 };
        const { entry, next: moved } = stepClientHistory(history, direction);
        if (!entry) return { ok: false, error: 'undo-failed' };
        let resolved = { entry, found: entry.tabs.length };
        try {
          resolved = resolveEntryTabs(entry, await liveTabsSnapshot());
        } catch {
          resolved = { entry, found: 0 };
        }
        if (!canStep(resolved.entry, direction, resolved.found)) {
          return { ok: false, error: 'undo-failed' };
        }
        let next = moved;
        try {
          const { createdIds } = await applyClientAction(clientUndoAdapter, resolved.entry, direction);
          if (createdIds.length) {
            next = replaceClientEntry(next, { ...entry, tabIds: createdIds });
          }
        } catch {
          return { ok: false, error: 'undo-failed' };
        }
        await setClientHistory(next);
        // stale-archive only moved Chrome groups; writing sessionTouchedAt would make the
        // manager refetch and the sweep re-archive the just-released copies (P5c-C2 / P5d-D7).
        if (entry.kind !== 'stale-archive') {
          await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        }
        return { ok: true, data: { kind: entry.kind } };
      }
```

Add `canStep` to the `clientHistory` import at the top of the file.

- [ ] **Step 4: Run, expect pass**

Run: `npx jest src/background/handlers.test.ts`.
Expected: PASS.

- [ ] **Step 5: Typecheck, guard, commit**

Run: `npx tsc --noEmit` (expect 0); `node scripts/check-english.mjs` (expect clean).

```bash
git add extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): gate client undo/redo on live-tab resolution (P5f-D5)"
```

---

### Task 5: Adapter retries a dead `windowId`

**Files:**
- Modify: `extension/src/background/handlers.ts` (`clientUndoAdapter.create`, ~line 71)
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: the existing `ChromeUndoAdapter` (`shared/engine/clientUndo.ts`, unchanged).
- Produces: `create` retries `chrome.tabs.create({ url })` when the first call (with a `windowId`) rejects.

- [ ] **Step 1: Write the failing test** — append to `extension/src/background/handlers.test.ts`:

```ts
test('CLIENT_UNDO reopens in the current window when the recorded windowId is dead (Review Focus 5)', async () => {
  await setClientHistory({
    entries: [
      { id: 'a', kind: 'close-to-save', tabIds: [7], tabs: [{ url: 'https://x.com', windowId: 1 }], createdAt: 1 },
    ],
    cursor: 1,
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  (chrome.tabs.create as jest.Mock)
    .mockClear()
    .mockRejectedValueOnce(new Error('No window with id: 1'))
    .mockResolvedValueOnce({ id: 100 } as any);
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: true, data: { kind: 'close-to-save' } });
  expect(chrome.tabs.create).toHaveBeenNthCalledWith(1, { windowId: 1, url: 'https://x.com' });
  expect(chrome.tabs.create).toHaveBeenNthCalledWith(2, { url: 'https://x.com' });
});
```

- [ ] **Step 2: Run, expect failure**

Run: `npx jest src/background/handlers.test.ts -t "recorded windowId is dead"`.
Expected: FAIL — `create` is called once and the handler returns `undo-failed`.

- [ ] **Step 3: Add the retry** — replace `clientUndoAdapter.create`:

```ts
  create: async ({ windowId, url }) => {
    let tab: chrome.tabs.Tab;
    try {
      tab = await chrome.tabs.create({ windowId, url });
    } catch {
      // The window is gone (a durable entry after a restart): open in the current window.
      tab = await chrome.tabs.create({ url });
    }
    return typeof tab.id === 'number' ? tab.id : null;
  },
```

- [ ] **Step 4: Run, expect pass**

Run: `npx jest src/background/handlers.test.ts`.
Expected: PASS.

- [ ] **Step 5: Typecheck, guard, commit**

Run: `npx tsc --noEmit` (expect 0); `node scripts/check-english.mjs` (expect clean).

```bash
git add extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): fall back to the current window on a dead windowId (P5f-D6)"
```

---

### Task 6: `HistoryPanel` gates its buttons on the resolved view

**Files:**
- Modify: `extension/src/manager/HistoryPanel.tsx`
- Test: `extension/src/manager/HistoryPanel.test.tsx` (routing helper + new cases)

**Interfaces:**
- Consumes: `ClientHistoryListResult` (Task 2), `canStep` (Task 2), `needsLiveIds` (Task 2).
- Produces: the panel reads `found` from the `CLIENT_HISTORY_LIST` response; the cursor-edge buttons are additionally gated by `canStep`.

- [ ] **Step 1: Write the failing tests** — in `extension/src/manager/HistoryPanel.test.tsx`, change the routing helper's client branch so it accepts the view. Replace `route` with:

```ts
function route(ops: unknown[], client: unknown = { entries: [], cursor: 0, found: {} }) {
  (send as jest.Mock).mockImplementation((msg: { type: string }) => {
    if (msg.type === 'OPERATIONS_LIST') return Promise.resolve({ ok: true, data: ops });
    if (msg.type === 'CLIENT_HISTORY_LIST') return Promise.resolve({ ok: true, data: client });
    return Promise.resolve({ ok: true, data: [] });
  });
}
```

Every existing `route([], { entries, cursor })` call must add `found`. Add `found: {}` to the literals (an absent `found` is treated as fully unresolved, so those tests would otherwise lose their Undo/Redo buttons). Then add:

```ts
it('hides Undo on an id-direction row whose tabs are gone, keeps it on a url row (P5f-D4)', async () => {
  route([], {
    entries: [
      { id: 'a', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 1000 },
      { id: 'b', kind: 'close-to-save', tabIds: [2], tabs: [{ url: 'https://b.com', windowId: 1 }], createdAt: 2000 },
    ],
    cursor: 2,
    // 'a' (restore undo needs ids) resolved 0; 'b' (close undo is url-based) resolved 0 but is fine.
    found: { a: 0, b: 0 },
  });
  render(<HistoryPanel />);
  await waitFor(() => expect(screen.getByText('https://a.com')).toBeInTheDocument());
  const rowOf = (url: string) => screen.getByText(url).closest('li') as HTMLElement;
  expect(within(rowOf('https://a.com')).queryByRole('button')).toBeNull();
  expect(within(rowOf('https://b.com')).getByRole('button', { name: undoLabel })).toBeInTheDocument();
});
```

- [ ] **Step 2: Run, expect failure**

Run: `npx jest src/manager/HistoryPanel.test.tsx`.
Expected: FAIL — the panel does not read `found`, so row 'a' still shows Undo.

- [ ] **Step 3: Read the view and gate** — in `extension/src/manager/HistoryPanel.tsx`:

Add imports:

```ts
import type { ClientHistoryEntry, ClientHistoryListResult, OperationRecord } from '../shared/types';
import { canStep } from '../shared/engine/clientHistory';
```

Replace the client-history state and loader:

```ts
  const [clientHistory, setClientHistory] = useState<ClientHistoryListResult>({
    entries: [],
    cursor: 0,
    found: {},
  });
```

```ts
        setClientHistory(
          clientRes.ok
            ? ((clientRes.data as ClientHistoryListResult) ?? { entries: [], cursor: 0, found: {} })
            : { entries: [], cursor: 0, found: {} },
        );
```

Replace the two client button conditions (the `!r.op && r.canUndo` / `!r.op && r.canRedo` blocks) with a single gated check. The `canUndo`/`canRedo` flags already encode the cursor edge; add the resolution gate at render:

```tsx
            {!r.op && r.canUndo && canStep(r.client, 'undo', clientHistory.found[r.client.id] ?? 0) && (
              <button type="button" className="history-undo" onClick={() => step({ type: 'CLIENT_UNDO' })}>
                {t('history.undo')}
              </button>
            )}
            {!r.op && r.canRedo && canStep(r.client, 'redo', clientHistory.found[r.client.id] ?? 0) && (
              <button type="button" className="history-undo" onClick={() => step({ type: 'CLIENT_HISTORY_STEP', direction: 'redo' })}>
                {t('history.redo')}
              </button>
            )}
```

(Leave the `applied`/badge logic untouched — an unresolved row is still shown, just read-only.)

- [ ] **Step 4: Run, expect pass**

Run: `npx jest src/manager/HistoryPanel.test.tsx`.
Expected: PASS (all cases, including the repaired existing ones).

- [ ] **Step 5: Typecheck, guard, commit**

Run: `npx tsc --noEmit` (expect 0); `node scripts/check-english.mjs` (expect clean).

```bash
git add extension/src/manager/HistoryPanel.tsx extension/src/manager/HistoryPanel.test.tsx
git commit -m "feat(extension): render unresolved client history rows read-only (P5f-D4)"
```

---

### Task 7: Restart E2E

**Files:**
- Test: `extension/e2e/undo.spec.ts` (one new test; reuse the module's existing constants `MAINTENANCE`, `HISTORY_OPEN`, `seed`, `translate`)

**Interfaces:**
- Consumes: the built `dist` (`npm run build`), the real backend at `http://localhost:3000`.
- Produces: a test proving a client history entry written in one launch is listed and undoable in a second launch on the same profile.

- [ ] **Step 1: Write the failing test** — append to `extension/e2e/undo.spec.ts`:

```ts
test('client history survives a restart and a dedupe-close undoes by url', async () => {
  test.setTimeout(300_000);
  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const dupUrl = 'https://example.com/round-f-restart-dup';
  const { email, password } = await seed(`undo_restart_${uid}@test.com`, 'Undo restart', [
    { title: 'Restart seed', url: dupUrl },
  ]);
  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-undo-f-'));

  const launch = async () => {
    const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
      channel: 'chromium',
      headless: false,
      reducedMotion: 'reduce',
      args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
      viewport: { width: 1280, height: 800 },
    });
    const [sw] = context.serviceWorkers();
    const worker = sw ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }));
    return { context, extId: new URL(worker.url()).host };
  };

  // First launch: sign in and create a real dedupe-close entry.
  const first = await launch();
  {
    const popup = await first.context.newPage();
    await popup.goto(`chrome-extension://${first.extId}/src/popup/index.html`);
    const login = await popup.evaluate(
      async ({ email, password }) =>
        new Promise<any>((r) => chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, r)),
      { email, password },
    );
    expect(login).toMatchObject({ ok: true });
    const a = await first.context.newPage();
    await a.goto(dupUrl);
    const b = await first.context.newPage();
    await b.goto(dupUrl);
    const manager = await first.context.newPage();
    await manager.goto(`chrome-extension://${first.extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });
    await expect(manager.locator('h1')).toHaveText('Undo restart', { timeout: 15_000 });
    await manager.getByRole('button', { name: MAINTENANCE }).click();
    await expect(manager.locator('.maintenance-live .maintenance-cluster-url')).toHaveText(dupUrl, {
      timeout: 30_000,
    });
    await manager.locator('.maintenance-live .maintenance-cluster button').click();
    const count = () =>
      manager.evaluate((url) => chrome.tabs.query({ url }).then((ts) => ts.length), dupUrl);
    await expect.poll(count, { timeout: 20_000 }).toBe(1);
  }
  await first.context.close();

  // Second launch, same profile: the entry must be listed and undo must reopen the copy by url.
  const second = await launch();
  try {
    const manager = await second.context.newPage();
    await manager.goto(`chrome-extension://${second.extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });
    const count = () =>
      manager.evaluate((url) => chrome.tabs.query({ url }).then((ts) => ts.length), dupUrl);
    const before = await count();
    await manager.getByRole('button', { name: HISTORY_OPEN }).click();
    const row = manager.locator('.history-row', {
      has: manager.locator('.history-kind', { hasText: translate('vi', 'history.kind.dedupeClose') }),
    });
    await expect(row).toBeVisible({ timeout: 10_000 });
    await row.getByRole('button', { name: translate('vi', 'history.undo') }).click();
    // A relative assertion: the exact count after a restart depends on Chrome's session restore.
    await expect.poll(count, { timeout: 20_000 }).toBe(before + 1);
  } finally {
    await second.context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run, expect failure**

Run (from `extension/`): `npm run build` then `npx playwright test e2e/undo.spec.ts -g "survives a restart"`.
Expected: FAIL — before Task 1 the entry lived in `storage.session` and is gone on relaunch, so no `.history-kind` dedupe-close row appears.

- [ ] **Step 3: No code change needed**

This test passes once Tasks 1-6 are in. If it fails, treat it as `systematic-debugging`: the likely causes are the manager not restoring the token (`storage.local`), or the row not being offered Undo because `found` was not returned.

- [ ] **Step 4: Run the full E2E spec, expect pass**

Run: `npx playwright test e2e/undo.spec.ts`.
Expected: PASS (all tests, including the previous five).

- [ ] **Step 5: Commit**

```bash
git add extension/e2e/undo.spec.ts
git commit -m "test(extension): prove client history survives a browser restart (P5f)"
```

---

### Task 8: Record the decisions and the round

**Files:**
- Modify: `docs/decisions.md` (new section for P5f-D1..D8 + P5f-S1)
- Modify: `AGENTS.md` (a `History of the ...` block; update owed item 0e)

- [ ] **Step 1: Add the decisions section** — in `docs/decisions.md`, mirror the spec's decisions (P5f-D1..D8, P5f-S1), each a one-line ruling with its reason, and the supersede rows (P5d-D1 storage clause, P5d-D9).

- [ ] **Step 2: Add the history block** — in `AGENTS.md`, after the item-1 block, add a `History of the 2026-10-11 P5 completion round, item 2 - durable client history` block: goal, decisions, the test that proves the restart (Task 7), the full-suite counts read from output, and the explicit supersede of P5d-D1/P5d-D9. Update owed item 0e so "durable client history across a browser restart" is marked DONE.

- [ ] **Step 3: Run the full round verification and read every count**

From `extension/`: `npx jest`, `npx tsc --noEmit`, `npm run build`, `npx playwright test`.
From the repo root: `node scripts/check-english.mjs`, `node scripts/check-english.test.mjs`, and `git diff --stat HEAD -- backend ai-service` (expect empty).
Record the real numbers in the history block.

- [ ] **Step 4: Commit**

```bash
git add docs/decisions.md AGENTS.md
git commit -m "docs: record the durable client history round (P5f)"
```

---

## Self-Review

**Spec coverage:** P5f-D1 → Task 1; D2 → Task 2; D3 → Task 2; D4 → Tasks 3 + 6; D5 → Task 4; D6 → Task 5; D7 → Task 2 (pure, no writes) + Task 4 (only `createdIds` persisted); D8 → non-goals, no task; the restart proof → Task 7; decisions/history → Task 8. Every section is covered.

**Placeholder scan:** no TBD/TODO; every code step carries the literal content.

**Type consistency:** `LiveTab` and `ClientHistoryListResult` defined in Task 2 and used by Tasks 3/4/6; `resolveEntryTabs`/`canStep`/`needsLiveIds` signatures match across Tasks 2, 3, 4, 6; `liveTabsSnapshot` defined in Task 3 and used by Task 4.

**Review Focus:** each of the five lines is pinned — 1 → Task 2, 2 and 3 → Task 3, 4 → Task 4, 5 → Task 5.

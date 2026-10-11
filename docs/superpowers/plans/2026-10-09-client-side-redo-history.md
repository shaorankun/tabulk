# Client-side Redo + History (P5 Phase 2, round C) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the four Chrome-only mutations undoable *and* redoable, at multiple levels, and show them in the manager's existing History panel next to the backend-logged rows.

**Architecture:** Replace the round-B one-slot `chrome.storage.local.clientUndo` with a session-scoped `clientHistory` list plus a cursor (`entries[0..cursor)` applied, `entries[cursor..)` undone). The five write sites append an entry; `CLIENT_UNDO` steps the cursor backward one; a new `CLIENT_HISTORY_STEP` steps it either way; a new `CLIENT_HISTORY_LIST` feeds the merged History panel. The pure engine gains a `direction` parameter and returns the ids of any tabs it creates, so a redo that recreates tabs rewrites the entry's `tabIds` before the inverse is pushed. The backend contract is unchanged; `ai-service/` is untouched.

**Tech Stack:** TypeScript, Manifest V3, React (manager), Jest + ts-jest + Testing Library, Playwright (Chromium bundle) against a local backend.

**Spec:** `docs/superpowers/specs/2026-10-09-client-side-redo-history-design.md` (decisions P5d-D1–P5d-D9).

## Global Constraints

- **Extension-only.** `git diff --stat HEAD -- backend ai-service` must stay empty for the whole round.
- **All code, comments and test names are English.** User-facing strings come only from `extension/src/shared/i18n/messages.ts` (default locale `vi`). Run `node scripts/check-english.mjs` and `node scripts/check-english.test.mjs` before reporting done.
- **Only the background calls `chrome.*`.** UI sends message types defined in `extension/src/shared/protocol.ts`.
- **`chrome.runtime.sendMessage(msg, cb)` is always 2-arg**, even fire-and-forget.
- **Catalog parity:** a new user string is added to both `en` and `vi` in `messages.ts`; `catalogParity.test.ts` fails on a gap.
- **Never shell-write source files** (PowerShell writes add BOMs / wrong encodings). Use the editor tool.
- **Before reporting done, run all four, and read the output:** `npx jest`, `npx tsc --noEmit`, `npm run build`, `npx playwright test` (from `extension/`).
- **Conventional Commits, message in English.**

## Corrections to the spec (found while writing this plan)

1. **The adapter's `create` must return the created tab id.** Round B's `ChromeUndoAdapter.create` returned `void`; `applyClientAction` is specified to return `{ createdIds }`, which is only possible if `create` yields the id. The signature becomes `create(opts): Promise<number | null>`; the round-B `applyClientUndo` wrapper ignores the return value so its tests stay green until Task 6 deletes it.
- **Every entry's `tabs` is populated, including `stale-archive`.** A stale-archive redo must re-group each id into its own window, so the entry stores `{ url, windowId }` per archived tab (built from the `LiveTab[]` the archive plan already holds). Round B stored `tabs: []` for `restore` and `stale-archive`; both now carry the real tabs (D2).
- **The manager listener watches `clientHistory`, not `clientUndo`, and must fire only on a genuinely new entry.** The auto-archive toast was triggered by a `clientUndo` storage change; with a list, an undo/redo also changes the value. The listener fires only when the new entry id is absent from the old entries, so a redo of an old archive does not re-toast.

## Review Focus

The five input classes / failure modes the spec implies but no single requirement names, most likely to bite a user, each pinned by a test in the task that owns the code:

1. **Redo of a tab-creating step must rewrite `tabIds`.** A redo of `restore` / `close-to-save` / `dedupe-close` creates *new* Chrome tab ids; if the entry keeps the old ids, the next undo closes the wrong tabs (or nothing). (Tasks 1, 2, 6)
2. **New action after an undo drops the redo tail (P5d-D6).** A `RESTORE` after undoing a `dedupe-close` must truncate the undone entries, so redo cannot re-apply a stale tail. (Task 2, and the write sites in Task 5)
3. **`CLIENT_HISTORY_STEP` at a boundary is a no-op.** Undo at `cursor === 0` and redo at `cursor === entries.length` must answer `{ ok: false, error: 'undo-failed' }` and leave the history untouched. (Task 2, Task 6)
4. **`stale-archive` never touches the session, in either direction (carries P5c-C2).** The sweep runs on `GET_SESSION`; writing `sessionTouchedAt` after an archive undo/redo would re-run the sweep and reverse the step. (Task 6, e2e Task 9)
5. **Only the cursor edges are actionable in the panel.** A client row at `cursor - 1` shows Undo, the row at `cursor` shows Redo, every other client row is read-only; backend rows keep their one-way Undo. (Task 8)

---

### Task 1: `ClientHistoryEntry` type + `applyClientAction` engine

**Files:**
- Modify: `extension/src/shared/types.ts`
- Modify: `extension/src/shared/engine/clientUndo.ts`
- Test: `extension/src/shared/engine/clientUndo.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `type ClientActionKind = 'restore' | 'close-to-save' | 'dedupe-close' | 'stale-archive'`
  - `interface ClientHistoryEntry { id: string; kind: ClientActionKind; tabIds: number[]; tabs: { url: string; windowId: number }[]; createdAt: number }`
  - `interface ClientHistory { entries: ClientHistoryEntry[]; cursor: number }`
  - `ChromeUndoAdapter { remove(ids): Promise<void>; create(opts: { windowId; url }): Promise<number | null>; ungroup(ids): Promise<void>; group(ids, windowId): Promise<void> }`
  - `type Direction = 'undo' | 'redo'`
  - `applyClientAction(adapter, entry, direction): Promise<{ createdIds: number[] }>`
  - `applyClientUndo(adapter, record)` stays until Task 6, reimplemented over `applyClientAction`.

- [ ] **Step 1: Write the failing test**

Add to `extension/src/shared/engine/clientUndo.test.ts`. First update the `fake()` helper to add `group` and to return a tab id from `create`, then append the new cases:

```ts
import { applyClientAction, type ChromeUndoAdapter } from './clientUndo';

function fake(): jest.Mocked<ChromeUndoAdapter> {
  return {
    remove: jest.fn().mockResolvedValue(undefined),
    create: jest.fn().mockResolvedValue(12),
    ungroup: jest.fn().mockResolvedValue(undefined),
    group: jest.fn().mockResolvedValue(undefined),
  };
}

const entry = (over: Partial<Parameters<typeof applyClientAction>[1]>) => ({
  id: 'e1', kind: 'restore' as const, tabIds: [1, 2], tabs: [], createdAt: 0, ...over,
});

test('restore redo reopens every recorded tab and returns the new ids', async () => {
  const a = fake();
  const { createdIds } = await applyClientAction(
    a,
    entry({ kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 3 }] }),
    'redo',
  );
  expect(a.create).toHaveBeenCalledWith({ windowId: 3, url: 'https://a.com' });
  expect(createdIds).toEqual([12]);
  expect(a.remove).not.toHaveBeenCalled();
});

test('restore undo closes the stored ids', async () => {
  const a = fake();
  await applyClientAction(a, entry({ kind: 'restore', tabIds: [1, 2] }), 'undo');
  expect(a.remove).toHaveBeenCalledWith([1, 2]);
  expect(a.create).not.toHaveBeenCalled();
});

test('stale-archive redo groups the ids per window', async () => {
  const a = fake();
  await applyClientAction(
    a,
    entry({
      kind: 'stale-archive',
      tabIds: [1, 2, 3],
      tabs: [
        { url: 'https://a.com', windowId: 3 },
        { url: 'https://b.com', windowId: 3 },
        { url: 'https://c.com', windowId: 7 },
      ],
    }),
    'redo',
  );
  expect(a.group).toHaveBeenCalledWith([1, 2], 3);
  expect(a.group).toHaveBeenCalledWith([3], 7);
  expect(a.ungroup).not.toHaveBeenCalled();
});

test('stale-archive undo ungroups the stored ids', async () => {
  const a = fake();
  await applyClientAction(a, entry({ kind: 'stale-archive', tabIds: [7] }), 'undo');
  expect(a.ungroup).toHaveBeenCalledWith([7]);
  expect(a.group).not.toHaveBeenCalled();
});

test('close-to-save redo closes the stored ids; undo reopens them', async () => {
  const a = fake();
  const e = entry({
    kind: 'close-to-save',
    tabIds: [5, 6],
    tabs: [{ url: 'https://a.com', windowId: 3 }],
  });
  await applyClientAction(a, e, 'redo');
  expect(a.remove).toHaveBeenCalledWith([5, 6]);
  await applyClientAction(a, e, 'undo');
  expect(a.create).toHaveBeenCalledWith({ windowId: 3, url: 'https://a.com' });
});

test('a throwing adapter rejects', async () => {
  const a = fake();
  a.create.mockRejectedValueOnce(new Error('window gone'));
  await expect(
    applyClientAction(a, entry({ kind: 'dedupe-close', tabs: [{ url: 'https://x.com', windowId: 9 }] }), 'undo'),
  ).rejects.toThrow('window gone');
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/shared/engine/clientUndo.test.ts`
Expected: FAIL — `applyClientAction` is not exported, and `ChromeUndoAdapter` has no `group`.

- [ ] **Step 3: Add the types**

Append to `extension/src/shared/types.ts` (leave the round-B `ClientUndoRecord` in place until Task 6):

```ts
export type ClientActionKind = 'restore' | 'close-to-save' | 'dedupe-close' | 'stale-archive';

/** One reversible Chrome-only mutation (P5 Phase 2 round C). */
export interface ClientHistoryEntry {
  /** Stable id, unique per entry; used to patch tabIds in place after a redo. */
  id: string;
  kind: ClientActionKind;
  /** Current live Chrome tab ids: 'restore' / 'stale-archive' close / ungroup them, the close
   *  kinds re-close them on redo. Rewritten after a redo that recreates the tabs. */
  tabIds: number[];
  /** The tabs involved, always populated so a redo can recreate them. */
  tabs: { url: string; windowId: number }[];
  createdAt: number;
}

/** The client-side redo stack (P5 Phase 2 round C). */
export interface ClientHistory {
  /** entries[0..cursor) are applied; entries[cursor..) are undone (available to redo). */
  entries: ClientHistoryEntry[];
  cursor: number;
}
```

- [ ] **Step 4: Replace the engine**

Replace the body of `extension/src/shared/engine/clientUndo.ts` with:

```ts
import type { ClientHistoryEntry, ClientUndoRecord } from '../types';

/** The Chrome operations an entry needs, injected so the engine stays pure. */
export interface ChromeUndoAdapter {
  remove(ids: number[]): Promise<void>;
  /** Returns the created tab id, or null when Chrome gave none. */
  create(opts: { windowId: number; url: string }): Promise<number | null>;
  ungroup(ids: number[]): Promise<void>;
  group(ids: number[], windowId: number): Promise<void>;
}

export type Direction = 'undo' | 'redo';

/**
 * Applies one history entry in the given direction. 'restore' / 'stale-archive' are applied
 * forward on redo and reversed on undo; the two close kinds are the opposite. Returns the ids
 * of any tabs it created, so the caller can rewrite entry.tabIds (Review Focus 1).
 */
export async function applyClientAction(
  adapter: ChromeUndoAdapter,
  entry: ClientHistoryEntry,
  direction: Direction,
): Promise<{ createdIds: number[] }> {
  const createdIds: number[] = [];
  const reopen = async () => {
    for (const t of entry.tabs) {
      const id = await adapter.create({ windowId: t.windowId, url: t.url });
      if (typeof id === 'number') createdIds.push(id);
    }
  };
  const closeStored = async () => {
    if (entry.tabIds.length) await adapter.remove(entry.tabIds);
  };
  const ungroupStored = async () => {
    if (entry.tabIds.length) await adapter.ungroup(entry.tabIds);
  };
  const regroupStored = async () => {
    const byWindow = new Map<number, number[]>();
    entry.tabIds.forEach((id, i) => {
      const windowId = entry.tabs[i]?.windowId ?? 0;
      const ids = byWindow.get(windowId);
      if (ids) ids.push(id);
      else byWindow.set(windowId, [id]);
    });
    for (const [windowId, ids] of byWindow) await adapter.group(ids, windowId);
  };

  if (entry.kind === 'restore') {
    if (direction === 'undo') await closeStored();
    else await reopen();
  } else if (entry.kind === 'stale-archive') {
    if (direction === 'undo') await ungroupStored();
    else await regroupStored();
  } else {
    // close-to-save / dedupe-close: undo reopens, redo closes again.
    if (direction === 'undo') await reopen();
    else await closeStored();
  }
  return { createdIds };
}

/** Round B entry point, kept until the round C handler replaces it (Task 6). */
export async function applyClientUndo(
  adapter: ChromeUndoAdapter,
  record: ClientUndoRecord,
): Promise<void> {
  await applyClientAction(adapter, { id: '', ...record }, 'undo');
}
```

- [ ] **Step 4: Run the whole engine test file to verify it passes**

Run: `npx jest src/shared/engine/clientUndo.test.ts`
Expected: PASS (the round-B `applyClientUndo` cases still pass, because the fake's `create` now resolves a number the old function ignores).

- [ ] **Step 5: Run `npx tsc --noEmit`**

Expected: 0 errors (the old `applyClientUndo` callers in `handlers.ts` still compile).

- [ ] **Step 6: Commit**

```bash
git add extension/src/shared/types.ts extension/src/shared/engine/clientUndo.ts extension/src/shared/engine/clientUndo.test.ts
git commit -m "feat(extension): add directed client-action engine and history types"
```

---

### Task 2: Pure history reducer `clientHistory.ts`

**Files:**
- Create: `extension/src/shared/engine/clientHistory.ts`
- Test: `extension/src/shared/engine/clientHistory.test.ts`

**Interfaces:**
- Consumes: `ClientHistory`, `ClientHistoryEntry` (Task 1); `Direction` (Task 1).
- Produces:
  - `CLIENT_HISTORY_MAX = 20`
  - `newClientEntryId(): string`
  - `pushClientEntry(history, entry): ClientHistory`
  - `stepClientHistory(history, direction): { entry: ClientHistoryEntry | null; next: ClientHistory }`
  - `replaceClientEntry(history, entry): ClientHistory`

- [ ] **Step 1: Write the failing test**

Create `extension/src/shared/engine/clientHistory.test.ts`:

```ts
import {
  CLIENT_HISTORY_MAX,
  newClientEntryId,
  pushClientEntry,
  stepClientHistory,
  replaceClientEntry,
} from './clientHistory';
import type { ClientHistory, ClientHistoryEntry } from '../types';

const e = (id: string): ClientHistoryEntry => ({
  id, kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 0,
});

test('push appends and moves the cursor to the end', () => {
  const h = pushClientEntry({ entries: [], cursor: 0 }, e('a'));
  expect(h.entries.map((x) => x.id)).toEqual(['a']);
  expect(h.cursor).toBe(1);
});

test('push after an undo drops the redo tail (Review Focus 2)', () => {
  const h: ClientHistory = { entries: [e('a'), e('b')], cursor: 1 };
  const next = pushClientEntry(h, e('c'));
  expect(next.entries.map((x) => x.id)).toEqual(['a', 'c']);
  expect(next.cursor).toBe(2);
});

test('push clamps to the last CLIENT_HISTORY_MAX entries', () => {
  let h: ClientHistory = { entries: [], cursor: 0 };
  for (let i = 0; i < CLIENT_HISTORY_MAX + 3; i++) h = pushClientEntry(h, e(`e${i}`));
  expect(h.entries).toHaveLength(CLIENT_HISTORY_MAX);
  expect(h.entries[0].id).toBe('e3');
  expect(h.cursor).toBe(CLIENT_HISTORY_MAX);
});

test('step undo returns the cursor-1 entry and moves the cursor back', () => {
  const { entry, next } = stepClientHistory({ entries: [e('a'), e('b')], cursor: 2 }, 'undo');
  expect(entry?.id).toBe('b');
  expect(next.cursor).toBe(1);
});

test('step redo returns the cursor entry and moves the cursor forward', () => {
  const { entry, next } = stepClientHistory({ entries: [e('a'), e('b')], cursor: 1 }, 'redo');
  expect(entry?.id).toBe('b');
  expect(next.cursor).toBe(2);
});

test('step at a boundary is a no-op (Review Focus 3)', () => {
  const atStart = stepClientHistory({ entries: [e('a')], cursor: 0 }, 'undo');
  expect(atStart.entry).toBeNull();
  expect(atStart.next.cursor).toBe(0);
  const atEnd = stepClientHistory({ entries: [e('a')], cursor: 1 }, 'redo');
  expect(atEnd.entry).toBeNull();
  expect(atEnd.next.cursor).toBe(1);
});

test('replaceClientEntry swaps one entry in place by id', () => {
  const h: ClientHistory = { entries: [e('a'), e('b')], cursor: 2 };
  const next = replaceClientEntry(h, { ...e('a'), tabIds: [99] });
  expect(next.entries[0].tabIds).toEqual([99]);
  expect(next.entries[1].id).toBe('b');
  expect(next.cursor).toBe(2);
});

test('newClientEntryId is non-empty and unique enough', () => {
  expect(newClientEntryId()).not.toBe('');
  expect(newClientEntryId()).not.toBe(newClientEntryId());
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/shared/engine/clientHistory.test.ts`
Expected: FAIL — the module does not exist.

- [ ] **Step 3: Write the module**

Create `extension/src/shared/engine/clientHistory.ts`:

```ts
import type { ClientHistory, ClientHistoryEntry } from '../types';
import type { Direction } from './clientUndo';

export const CLIENT_HISTORY_MAX = 20;

/** A fresh id. crypto.randomUUID is not guaranteed in every test environment. */
export function newClientEntryId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Appends a new action: drops the redo tail at the cursor, appends, keeps the last MAX (P5d-D1/D6). */
export function pushClientEntry(history: ClientHistory, entry: ClientHistoryEntry): ClientHistory {
  const entries = [...history.entries.slice(0, history.cursor), entry].slice(-CLIENT_HISTORY_MAX);
  return { entries, cursor: entries.length };
}

/** Returns the entry one step in the direction and the history with the cursor moved. */
export function stepClientHistory(
  history: ClientHistory,
  direction: Direction,
): { entry: ClientHistoryEntry | null; next: ClientHistory } {
  if (direction === 'undo') {
    if (history.cursor <= 0) return { entry: null, next: history };
    return { entry: history.entries[history.cursor - 1], next: { ...history, cursor: history.cursor - 1 } };
  }
  if (history.cursor >= history.entries.length) return { entry: null, next: history };
  return { entry: history.entries[history.cursor], next: { ...history, cursor: history.cursor + 1 } };
}

/** Swaps one entry in place by id, used to rewrite tabIds after a tab-creating step (Review Focus 1). */
export function replaceClientEntry(history: ClientHistory, entry: ClientHistoryEntry): ClientHistory {
  return { ...history, entries: history.entries.map((x) => (x.id === entry.id ? entry : x)) };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest src/shared/engine/clientHistory.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/src/shared/engine/clientHistory.ts extension/src/shared/engine/clientHistory.test.ts
git commit -m "feat(extension): add the pure client history reducer"
```

---

### Task 3: `clientHistory` storage accessors

**Files:**
- Modify: `extension/src/shared/storage.ts`
- Test: `extension/src/shared/storage.test.ts`

**Interfaces:**
- Consumes: `ClientHistory` (Task 1).
- Produces:
  - `getClientHistory(): Promise<ClientHistory | null>`
  - `setClientHistory(history: ClientHistory | null): Promise<void>`
  - Keeps `getClientUndo` / `setClientUndo` until Task 6.

- [ ] **Step 1: Write the failing test**

Add to `extension/src/shared/storage.test.ts`:

```ts
import { getClientHistory, setClientHistory } from './storage';

test('clientHistory: absent → null, set round-trips, set(null) clears', async () => {
  expect(await getClientHistory()).toBeNull();
  const history = {
    entries: [{ id: 'a', kind: 'restore' as const, tabIds: [1], tabs: [], createdAt: 5 }],
    cursor: 1,
  };
  await setClientHistory(history);
  expect(await getClientHistory()).toEqual(history);
  await setClientHistory(null);
  expect(await getClientHistory()).toBeNull();
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/shared/storage.test.ts -t clientHistory`
Expected: FAIL — `getClientHistory` is not exported.

- [ ] **Step 3: Add the accessors**

In `extension/src/shared/storage.ts`, add `ClientHistory` to the `import { ... } from './types';` list, then append (next to the round-B `getClientUndo` / `setClientUndo`):

```ts
export const getClientHistory = async (): Promise<ClientHistory | null> => {
  const v = (await chrome.storage.session.get('clientHistory')).clientHistory as
    | ClientHistory
    | undefined;
  return v && Array.isArray(v.entries) ? v : null;
};

export const setClientHistory = async (history: ClientHistory | null) => {
  if (history === null) await chrome.storage.session.remove('clientHistory');
  else await chrome.storage.session.set({ clientHistory: history });
};
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest src/shared/storage.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/src/shared/storage.ts extension/src/shared/storage.test.ts
git commit -m "feat(extension): store the client history in storage.session"
```

---

### Task 4: Protocol messages

**Files:**
- Modify: `extension/src/shared/protocol.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces (added to the `UiToSw` union):
  - `{ type: 'CLIENT_HISTORY_LIST' }`
  - `{ type: 'CLIENT_HISTORY_STEP'; direction: 'undo' | 'redo' }`
  - Keeps `{ type: 'CLIENT_UNDO' }`.

- [ ] **Step 1: Add the variants**

In `extension/src/shared/protocol.ts`, next to the existing `| { type: 'CLIENT_UNDO' }`, add:

```ts
  | { type: 'CLIENT_HISTORY_LIST' }
  | { type: 'CLIENT_HISTORY_STEP'; direction: 'undo' | 'redo' }
```

- [ ] **Step 2: Run `npx tsc --noEmit`**

Expected: 0 errors (nothing switches on these yet, so every handler still compiles).

- [ ] **Step 3: Commit**

```bash
git add extension/src/shared/protocol.ts
git commit -m "feat(extension): add client history list and step messages"
```

---

### Task 5: The five write sites append to the client history

**Files:**
- Modify: `extension/src/background/handlers.ts`
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `getClientHistory` / `setClientHistory` (Task 3), `pushClientEntry` / `newClientEntryId` (Task 2), `ClientHistoryEntry` (Task 1).
- Produces: an `appendClientAction(entry: Omit<ClientHistoryEntry, 'id' | 'createdAt'>)` helper in `handlers.ts`; `executeArchivePlan` now returns `{ failed; archived: { id; url; windowId }[] }`.
- Note: the round-B one-slot writes are **replaced** here (not dual-written). The old `CLIENT_UNDO` handler still reads the old slot, so its own tests keep passing: they set the slot directly.

- [ ] **Step 1: Write the failing tests**

In `extension/src/background/handlers.test.ts`, replace the imports of `getClientUndo, setClientUndo` with `getClientHistory, setClientHistory`, and rewrite the five write-site assertions (currently around lines 1238–1350) to read the newest history entry. One shape covers all five:

```ts
const lastEntry = async () => (await getClientHistory())?.entries.at(-1);
```

For the `RESTORE` test (was asserting `getClientUndo` equals `{ kind: 'restore', tabIds: [100], tabs: [], ... }`):

```ts
  await setClientHistory(null);
  const res = await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'all' });
  expect(res.ok).toBe(true);
  expect(await lastEntry()).toMatchObject({
    kind: 'restore',
    tabIds: [100],
    tabs: [{ url: expect.stringContaining('example.com'), windowId: expect.any(Number) }],
  });
```

For `RESTORE_TABS`:

```ts
  expect(await lastEntry()).toMatchObject({
    kind: 'restore',
    tabIds: [200],
    tabs: [{ url: 'https://x.com', windowId: expect.any(Number) }],
  });
```

For `CLOSE_TO_SAVE` (now records the closed ids and the urls):

```ts
  expect(await lastEntry()).toMatchObject({
    kind: 'close-to-save',
    tabIds: expect.arrayContaining([expect.any(Number)]),
    tabs: [{ url: expect.stringContaining('example.com'), windowId: expect.any(Number) }],
  });
```

For `TAB_CLOSE_DUPES`:

```ts
  expect(await lastEntry()).toMatchObject({
    kind: 'dedupe-close',
    tabIds: expect.arrayContaining([expect.any(Number)]),
    tabs: [{ url: 'https://same.com', windowId: expect.any(Number) }],
  });
```

For the auto-archive sweep (`GET_SESSION`):

```ts
  expect(await lastEntry()).toMatchObject({
    kind: 'stale-archive',
    tabIds: [42],
    tabs: [{ url: expect.stringContaining('example.com'), windowId: expect.any(Number) }],
  });
```

Adjust the exact url fixtures to whatever the existing test already seeds (they were `https://example.com/...`).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/background/handlers.test.ts -t "clientHistory|RESTORE|CLOSE_TO_SAVE|dupes|stale"`
Expected: FAIL — `getClientHistory` is not imported / the slot is not written.

- [ ] **Step 3: Add the helper and imports**

In `extension/src/background/handlers.ts`:

**Add** `getClientHistory, setClientHistory` to the storage import list and **keep** `getClientUndo, setClientUndo` (the old `CLIENT_UNDO` handler still needs them until Task 6), and add:

```ts
import { pushClientEntry, newClientEntryId } from '../shared/engine/clientHistory';
import type { BackendTab, Settings, ClientHistoryEntry } from '../shared/types';
```

Add, next to `executeArchivePlan`:

```ts
/** Appends one reversible Chrome-only mutation to the session client history (P5d-D1). */
async function appendClientAction(entry: Omit<ClientHistoryEntry, 'id' | 'createdAt'>): Promise<void> {
  const history = (await getClientHistory()) ?? { entries: [], cursor: 0 };
  await setClientHistory(
    pushClientEntry(history, { ...entry, id: newClientEntryId(), createdAt: Date.now() }),
  );
}
```

- [ ] **Step 4: `executeArchivePlan` returns tab metadata**

Change its return type and its two `archivedIds.push(...ids)` sites:

```ts
async function executeArchivePlan(
  entries: ArchivePlan['archive'],
): Promise<{ failed: BackendTab[]; archived: { id: number; url: string; windowId: number }[] }> {
  const failed: BackendTab[] = [];
  const archived: { id: number; url: string; windowId: number }[] = [];
  const windowArchivedId = new Map<number, number>();
  for (const entry of entries) {
    const byId = new Map(entry.tabs.map((t) => [t.id, t]));
    const byWindow = new Map<number, number[]>();
    for (const t of entry.tabs) {
      const ids = byWindow.get(t.windowId);
      if (ids) ids.push(t.id);
      else byWindow.set(t.windowId, [t.id]);
    }
    let entryFailed = false;
    for (const [windowId, ids] of byWindow) {
      const push = () => {
        for (const id of ids) archived.push({ id, url: byId.get(id)!.url, windowId });
      };
      try {
        const cached = windowArchivedId.get(windowId);
        if (cached !== undefined) {
          await chrome.tabs.group({ tabIds: ids, groupId: cached });
          push();
          continue;
        }
        const groupId = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId } });
        try {
          await chrome.tabGroups.update(groupId, { title: ARCHIVED_GROUP_TITLE });
        } catch (titleError) {
          try {
            await chrome.tabs.ungroup(ids);
          } catch {
            // best effort: the copies may already be gone
          }
          throw titleError;
        }
        windowArchivedId.set(windowId, groupId);
        push();
      } catch {
        entryFailed = true;
      }
    }
    if (entryFailed) failed.push(entry.row);
  }
  return { failed, archived };
}
```

- [ ] **Step 5: Update the sweep write site**

In `sweepAndStoreReport` (around line 204), replace the `archivedIds` destructure and the `setClientUndo` block:

```ts
      const { failed: failedRows, archived } = plan.archive.length
        ? await executeArchivePlan(plan.archive)
        : { failed: [] as BackendTab[], archived: [] as { id: number; url: string; windowId: number }[] };
      staleTabs = [...plan.listed, ...failedRows];
      if (archived.length) {
        await appendClientAction({
          kind: 'stale-archive',
          tabIds: archived.map((a) => a.id),
          tabs: archived.map((a) => ({ url: a.url, windowId: a.windowId })),
        });
      }
```

- [ ] **Step 6: Update the four in-handler write sites**

`RESTORE` (around line 388–416) — capture both the id and the url/window in the wrapper:

```ts
        const createdIds: number[] = [];
        const createdTabs: { url: string; windowId: number }[] = [];
        // Wrap the real adapter so every tab it creates is captured for the history entry.
        const restoreWithIds: RestoreAdapter = {
          ...restorationAdapter,
          createTab: async (opts) => {
            const id = await restorationAdapter.createTab(opts);
            if (id >= 0) {
              createdIds.push(id);
              createdTabs.push({ url: opts.url, windowId: opts.windowId });
            }
            return id;
          },
        };
```

and replace its `setClientUndo(...)` with:

```ts
          if (createdIds.length) {
            await appendClientAction({ kind: 'restore', tabIds: createdIds, tabs: createdTabs });
          }
```

`RESTORE_TABS` (around line 497–511):

```ts
        const created: { id: number; url: string; windowId: number }[] = [];
        for (const url of targets) {
          const createdTab = await chrome.tabs.create({ windowId: win, url });
          if (typeof createdTab.id === 'number') created.push({ id: createdTab.id, url, windowId: win });
        }
        if (created.length) {
          await appendClientAction({
            kind: 'restore',
            tabIds: created.map((c) => c.id),
            tabs: created.map((c) => ({ url: c.url, windowId: c.windowId })),
          });
        }
```

`CLOSE_TO_SAVE` (around line 474–482):

```ts
        if (toClose.length) {
          await chrome.tabs.remove(toClose.map((t) => t.id!));
          await appendClientAction({
            kind: 'close-to-save',
            tabIds: toClose.map((t) => t.id!),
            tabs: toClose.map((t) => ({ url: t.url as string, windowId: t.windowId })),
          });
        }
```

`TAB_CLOSE_DUPES` (around line 647–652):

```ts
          await appendClientAction({
            kind: 'dedupe-close',
            tabIds: toRemove,
            tabs: extras.map((t) => ({ url: t.url, windowId: t.windowId })),
          });
```

- [ ] **Step 7: Run the handler tests and `tsc`**

Run: `npx jest src/background/handlers.test.ts`
Run: `npx tsc --noEmit`
Expected: PASS / 0 errors.

- [ ] **Step 8: Commit**

```bash
git add extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): append client actions to the history at every write site"
```

---

### Task 6: Step the cursor from `CLIENT_UNDO` / `CLIENT_HISTORY_STEP`; list it; retire the one-slot store

**Files:**
- Modify: `extension/src/background/handlers.ts`
- Modify: `extension/src/shared/engine/clientUndo.ts`
- Modify: `extension/src/shared/engine/clientUndo.test.ts`
- Modify: `extension/src/shared/storage.ts`
- Modify: `extension/src/shared/storage.test.ts`
- Modify: `extension/src/shared/types.ts`
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `stepClientHistory`, `replaceClientEntry` (Task 2), `applyClientAction` (Task 1), `getClientHistory` / `setClientHistory` (Task 3).
- Produces: `CLIENT_UNDO` and `CLIENT_HISTORY_STEP` step the cursor (response `{ ok: true, data: { kind } }`); `CLIENT_HISTORY_LIST` answers `{ ok: true, data: ClientHistory }`; the adapter gains `group` and an id-returning `create`.
- Removes: `ClientUndoRecord`, `getClientUndo`, `setClientUndo`, `applyClientUndo`.

- [ ] **Step 1: Write the failing tests**

In `extension/src/background/handlers.test.ts`, replace the four round-B `CLIENT_UNDO` tests (around lines 1176–1226) with:

```ts
test('CLIENT_UNDO steps the cursor back, applies the inverse, and keeps the entry for redo', async () => {
  await setClientHistory({
    entries: [{ id: 'a', kind: 'dedupe-close', tabIds: [], tabs: [{ url: 'https://x.com', windowId: 1 }], createdAt: 1 }],
    cursor: 1,
  });
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: true, data: { kind: 'dedupe-close' } });
  expect(chrome.tabs.create).toHaveBeenCalledWith({ windowId: 1, url: 'https://x.com' });
  const h = await getClientHistory();
  expect(h?.cursor).toBe(0);
  expect(h?.entries).toHaveLength(1);
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('CLIENT_UNDO for stale-archive does NOT touch the session (Review Focus 4)', async () => {
  await setClientHistory({
    entries: [{ id: 'a', kind: 'stale-archive', tabIds: [42], tabs: [{ url: 'https://x.com', windowId: 1 }], createdAt: 1 }],
    cursor: 1,
  });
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

test('CLIENT_UNDO at the start is a no-op failure', async () => {
  await setClientHistory({ entries: [], cursor: 0 });
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: false, error: 'undo-failed' });
});

test('CLIENT_UNDO keeps the history when the inverse throws', async () => {
  await setClientHistory({
    entries: [{ id: 'a', kind: 'restore', tabIds: [5], tabs: [], createdAt: 1 }],
    cursor: 1,
  });
  (chrome.tabs.remove as jest.Mock).mockRejectedValueOnce(new Error('gone'));
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: false, error: 'undo-failed' });
  expect((await getClientHistory())?.cursor).toBe(1);
});

test('CLIENT_HISTORY_STEP redo applies forward and rewrites tabIds (Review Focus 1)', async () => {
  await setClientHistory({
    entries: [{ id: 'a', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://x.com', windowId: 2 }], createdAt: 1 }],
    cursor: 0,
  });
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 77 } as any);
  const res = await handleMessage({ type: 'CLIENT_HISTORY_STEP', direction: 'redo' });
  expect(res).toEqual({ ok: true, data: { kind: 'restore' } });
  const h = await getClientHistory();
  expect(h?.cursor).toBe(1);
  expect(h?.entries[0].tabIds).toEqual([77]);
});

test('CLIENT_HISTORY_LIST returns the stored history', async () => {
  await setClientHistory({ entries: [], cursor: 0 });
  const res = await handleMessage({ type: 'CLIENT_HISTORY_LIST' });
  expect(res).toEqual({ ok: true, data: { entries: [], cursor: 0 } });
});
```

Ensure `setClientHistory` / `getClientHistory` are imported at the top of the file.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/background/handlers.test.ts -t "CLIENT_"`
Expected: FAIL.

- [ ] **Step 3: Give the adapter `group` and an id-returning `create`**

In `extension/src/background/handlers.ts`, replace `clientUndoAdapter` with:

```ts
const clientUndoAdapter: ChromeUndoAdapter = {
  remove: async (ids) => {
    await chrome.tabs.remove(ids);
  },
  create: async ({ windowId, url }) => {
    const tab = await chrome.tabs.create({ windowId, url });
    return typeof tab.id === 'number' ? tab.id : null;
  },
  ungroup: async (ids) => {
    await chrome.tabs.ungroup(ids);
  },
  group: async (ids, windowId) => {
    const groupId = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId } });
    await chrome.tabGroups.update(groupId, { title: ARCHIVED_GROUP_TITLE });
  },
};
```

Update the engine import to drop `applyClientUndo` and import the new symbols:

```ts
import { applyClientAction, ChromeUndoAdapter } from '../shared/engine/clientUndo';
import { pushClientEntry, newClientEntryId, stepClientHistory, replaceClientEntry } from '../shared/engine/clientHistory';
```

- [ ] **Step 4: Replace the `CLIENT_UNDO` case and add the two new cases**

Replace the round-B `case 'CLIENT_UNDO': { ... }` block with:

```ts
      case 'CLIENT_UNDO':
      case 'CLIENT_HISTORY_STEP': {
        const direction = msg.type === 'CLIENT_HISTORY_STEP' ? msg.direction : 'undo';
        const history = (await getClientHistory()) ?? { entries: [], cursor: 0 };
        const { entry, next: moved } = stepClientHistory(history, direction);
        if (!entry) return { ok: false, error: 'undo-failed' };
        let next = moved;
        try {
          const { createdIds } = await applyClientAction(clientUndoAdapter, entry, direction);
          if (createdIds.length) {
            next = replaceClientEntry(next, { ...entry, tabIds: createdIds });
          }
        } catch {
          return { ok: false, error: 'undo-failed' };
        }
        await setClientHistory(next);
        // stale-archive only moved Chrome groups; writing sessionTouchedAt would make the
        // manager refetch GET_SESSION, whose sweep would reverse the step we just made.
        if (entry.kind !== 'stale-archive') {
          await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        }
        return { ok: true, data: { kind: entry.kind } };
      }
      case 'CLIENT_HISTORY_LIST': {
        const history = await getClientHistory();
        return { ok: true, data: history ?? { entries: [], cursor: 0 } };
      }
```

Remove `getClientUndo, setClientUndo` from the storage import list.

- [ ] **Step 5: Retire the one-slot store**

- In `extension/src/shared/engine/clientUndo.ts`, delete `applyClientUndo` and the `ClientUndoRecord` import (leave only `ClientHistoryEntry`).
- In `extension/src/shared/engine/clientUndo.test.ts`, delete the round-B `applyClientUndo` cases (the `restore removes exactly the created tab ids`, `stale-archive ungroups`, `close-to-save reopens`, `a throwing adapter rejects` cases that call `applyClientUndo`) — the equivalent coverage lives in the Task 1 cases.
- In `extension/src/shared/storage.ts`, delete `getClientUndo`, `setClientUndo`, and the `ClientUndoRecord` import.
- In `extension/src/shared/storage.test.ts`, delete the round-B `clientUndo` test.
- In `extension/src/shared/types.ts`, delete the `ClientUndoRecord` interface.

- [ ] **Step 6: Run the focused files and `tsc`**

Run: `npx jest src/background/handlers.test.ts src/shared/engine/clientUndo.test.ts src/shared/storage.test.ts`
Run: `npx tsc --noEmit`
Expected: PASS / 0 errors (a lingering reference to any removed symbol is now a compile error).

- [ ] **Step 7: Run the full extension jest suite**

Run: `npx jest`
Expected: PASS. Fix any test that still referenced the removed symbols before committing.

- [ ] **Step 8: Commit**

```bash
git add extension/src/background/handlers.ts extension/src/background/handlers.test.ts extension/src/shared/engine/clientUndo.ts extension/src/shared/engine/clientUndo.test.ts extension/src/shared/storage.ts extension/src/shared/storage.test.ts extension/src/shared/types.ts
git commit -m "feat(extension): step the client history cursor and retire the one-slot undo store"
```

---

### Task 7: Catalog keys + `kindKey` mapping for the four client kinds

**Files:**
- Modify: `extension/src/shared/i18n/messages.ts`
- Modify: `extension/src/shared/history.ts`
- Test: `extension/src/shared/history.test.ts` (create if absent)

**Interfaces:**
- Consumes: `ClientHistoryEntry` (Task 1).
- Produces:
  - `history.kind.restore`, `history.kind.closeToSave`, `history.kind.dedupeClose`, `history.kind.staleArchive`, `history.redo` in both `en` and `vi`.
  - `kindKey(kind: OperationRecord['kind'] | ClientActionKind): MessageKey`.

- [ ] **Step 1: Write the failing test**

Create/append `extension/src/shared/history.test.ts`:

```ts
import { kindKey } from './history';
import { translate } from './i18n/translate';

test('kindKey maps the four client kinds to their catalog keys', () => {
  expect(kindKey('restore')).toBe('history.kind.restore');
  expect(kindKey('close-to-save')).toBe('history.kind.closeToSave');
  expect(kindKey('dedupe-close')).toBe('history.kind.dedupeClose');
  expect(kindKey('stale-archive')).toBe('history.kind.staleArchive');
});

test('every client kind resolves to a non-empty label in both locales', () => {
  for (const kind of ['restore', 'close-to-save', 'dedupe-close', 'stale-archive'] as const) {
    expect(translate('en', kindKey(kind))).not.toBe('');
    expect(translate('vi', kindKey(kind))).not.toBe('');
  }
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/shared/history.test.ts`
Expected: FAIL — `kindKey` does not accept the client kinds, and the keys are missing.

- [ ] **Step 3: Add the catalog keys**

In `extension/src/shared/i18n/messages.ts`, in the `en` object next to `'history.kind.undo'`:

```ts
  'history.kind.restore': 'Restore',
  'history.kind.closeToSave': 'Close & keep',
  'history.kind.dedupeClose': 'Closed duplicates',
  'history.kind.staleArchive': 'Archived stale tabs',
  'history.redo': 'Redo',
```

and the matching keys in the `vi` object next to its `'history.kind.undo'`:

```ts
  'history.kind.restore': 'Khôi phục',
  'history.kind.closeToSave': 'Đóng & giữ',
  'history.kind.dedupeClose': 'Đã đóng tab trùng',
  'history.kind.staleArchive': 'Đã lưu trữ tab cũ',
  'history.redo': 'Làm lại',
```

- [ ] **Step 4: Extend `kindKey`**

In `extension/src/shared/history.ts`:

```ts
import type { ClientActionKind } from './types';

/** The catalog key for an operation or client-action kind's label. */
export function kindKey(kind: OperationRecord['kind'] | ClientActionKind): MessageKey {
  switch (kind) {
    case 'tab-delete':
      return 'history.kind.tabDelete';
    case 'restore':
      return 'history.kind.restore';
    case 'close-to-save':
      return 'history.kind.closeToSave';
    case 'dedupe-close':
      return 'history.kind.dedupeClose';
    case 'stale-archive':
      return 'history.kind.staleArchive';
    default:
      return `history.kind.${kind}` as MessageKey; // split, undo
  }
}
```

- [ ] **Step 5: Run the tests and `tsc`**

Run: `npx jest src/shared/history.test.ts src/shared/i18n/catalogParity.test.ts`
Run: `npx tsc --noEmit`
Run: `node ../scripts/check-english.mjs`
Expected: PASS / 0 errors / guard clean.

- [ ] **Step 6: Commit**

```bash
git add extension/src/shared/i18n/messages.ts extension/src/shared/history.ts extension/src/shared/history.test.ts
git commit -m "feat(extension): label the client history kinds in the catalog"
```

---

### Task 8: Merge client entries into `HistoryPanel`; watch `clientHistory` in the manager

**Files:**
- Modify: `extension/src/manager/HistoryPanel.tsx`
- Modify: `extension/src/manager/HistoryPanel.test.tsx`
- Modify: `extension/src/manager/App.tsx`
- Test: `extension/src/manager/App.test.tsx`

**Interfaces:**
- Consumes: `ClientHistory` (Task 1), `kindKey` (Task 7), `send` (existing).
- Produces: a merged timeline; client Undo sends `{ type: 'CLIENT_UNDO' }`, client Redo sends `{ type: 'CLIENT_HISTORY_STEP', direction: 'redo' }`; the manager listener reacts to `changes.clientHistory`.

- [ ] **Step 1: Rewrite the `HistoryPanel` test's mock to route by message type and add the new cases**

Replace the `renderPanel` helper in `extension/src/manager/HistoryPanel.test.tsx`:

```ts
import { HistoryPanel } from './HistoryPanel';
import type { ClientHistory } from '../shared/types';

const emptyClient: ClientHistory = { entries: [], cursor: 0 };

function route(ops: unknown[], client: ClientHistory = emptyClient) {
  (send as jest.Mock).mockImplementation((msg: { type: string }) => {
    if (msg.type === 'OPERATIONS_LIST') return Promise.resolve({ ok: true, data: ops });
    if (msg.type === 'CLIENT_HISTORY_LIST') return Promise.resolve({ ok: true, data: client });
    return Promise.resolve({ ok: true, data: [] });
  });
}

function renderPanel(onUndone = jest.fn()) {
  route(rows);
  render(<HistoryPanel onUndone={onUndone} />);
  return onUndone;
}
```

Add the new cases:

```ts
test('merges client entries into the timeline, newest first', async () => {
  route([], {
    entries: [
      { id: 'c1', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 2000 },
    ],
    cursor: 1,
  });
  render(<HistoryPanel />);
  await waitFor(() => expect(screen.getByText(translate('vi', 'history.kind.restore'))).toBeInTheDocument());
});

test('offers Undo at cursor-1 and Redo at cursor (Review Focus 5)', async () => {
  (send as jest.Mock).mockImplementation((msg: { type: string }) => {
    if (msg.type === 'OPERATIONS_LIST') return Promise.resolve({ ok: true, data: [] });
    if (msg.type === 'CLIENT_HISTORY_LIST') {
      return Promise.resolve({
        ok: true,
        data: {
          entries: [
            { id: 'a', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 1000 },
            { id: 'b', kind: 'dedupe-close', tabIds: [2], tabs: [{ url: 'https://b.com', windowId: 1 }], createdAt: 2000 },
          ],
          cursor: 1,
        },
      });
    }
    return Promise.resolve({ ok: true });
  });
  render(<HistoryPanel />);
  await waitFor(() => expect(screen.getByText('https://a.com')).toBeInTheDocument());
  // 'a' sits at cursor-1 → Undo; 'b' sits at cursor → Redo; nothing else is actionable.
  expect(screen.getAllByRole('button', { name: translate('vi', 'history.undo') })).toHaveLength(1);
  expect(screen.getAllByRole('button', { name: translate('vi', 'history.redo') })).toHaveLength(1);
});

test('Redo sends CLIENT_HISTORY_STEP and reloads', async () => {
  (send as jest.Mock).mockImplementation((msg: { type: string }) => {
    if (msg.type === 'OPERATIONS_LIST') return Promise.resolve({ ok: true, data: [] });
    if (msg.type === 'CLIENT_HISTORY_LIST') {
      return Promise.resolve({
        ok: true,
        data: { entries: [{ id: 'a', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 1000 }], cursor: 0 },
      });
    }
    return Promise.resolve({ ok: true });
  });
  render(<HistoryPanel />);
  await waitFor(() => expect(screen.getByText('https://a.com')).toBeInTheDocument());
  (send as jest.Mock).mockClear();
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'history.redo') }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith({ type: 'CLIENT_HISTORY_STEP', direction: 'redo' }),
  );
});
```

(The description text is the entry's first tab url; keep the existing backend row assertions intact by routing `OPERATIONS_LIST` to the `rows` fixture in `renderPanel`.)

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/manager/HistoryPanel.test.tsx`
Expected: FAIL — the panel does not fetch `CLIENT_HISTORY_LIST`.

- [ ] **Step 3: Rewrite `HistoryPanel.tsx`**

Replace its state and render with a merged timeline. Keep the existing backend styles and the `onUndone` contract; add a `redo` handler:

```tsx
import { useCallback, useEffect, useState } from 'react';
import type { ClientHistory, ClientHistoryEntry, OperationRecord } from '../shared/types';
import { useI18n } from '../shared/i18n/I18nProvider';
import { errorMessage } from '../shared/i18n/errors';
import { relativeTime } from '../shared/relativeTime';
import { describeOperation, kindKey } from '../shared/history';
import { toast } from '../shared/toast';
import { send } from './service';

type LoadState = 'loading' | 'ready' | 'error';

type Row =
  | { key: string; sort: number; op: OperationRecord; client?: undefined }
  | { key: string; sort: number; client: ClientHistoryEntry; op?: undefined; canUndo: boolean; canRedo: boolean };

export function HistoryPanel({ onUndone }: { onUndone?: () => void }) {
  const { t } = useI18n();
  const [ops, setOps] = useState<OperationRecord[]>([]);
  const [clientHistory, setClientHistory] = useState<ClientHistory>({ entries: [], cursor: 0 });
  const [state, setState] = useState<LoadState>('loading');

  const load = useCallback(() => {
    setState('loading');
    return Promise.all([
      send({ type: 'OPERATIONS_LIST', limit: 20 }),
      send({ type: 'CLIENT_HISTORY_LIST' }),
    ])
      .then(([opsRes, clientRes]) => {
        if (!opsRes.ok) return setState('error');
        setOps((opsRes.data as OperationRecord[]) ?? []);
        setClientHistory(clientRes.ok ? (clientRes.data as ClientHistory) : { entries: [], cursor: 0 });
        setState('ready');
      })
      .catch(() => setState('error'));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const after = (res: { ok: boolean; error?: string }) => {
    if (!res.ok) toast(errorMessage(res.error ?? 'undo-failed', t), 'error');
  };

  const backendUndo = (id: string) => {
    void send({ type: 'OPERATION_UNDO', id })
      .then(after)
      .catch(() => toast(errorMessage('undo-failed', t), 'error'))
      .finally(() => {
        void load();
        onUndone?.();
      });
  };

  const step = (message: { type: 'CLIENT_UNDO' } | { type: 'CLIENT_HISTORY_STEP'; direction: 'redo' }) => {
    void send(message)
      .then(after)
      .catch(() => toast(errorMessage('undo-failed', t), 'error'))
      .finally(() => {
        void load();
        onUndone?.();
      });
  };

  const rows: Row[] = [
    ...ops.map((op): Row => ({ key: op.id, sort: Date.parse(op.createdAt), op })),
    ...clientHistory.entries.map((entry, i) => ({
      key: entry.id,
      sort: entry.createdAt,
      client: entry,
      canUndo: i === clientHistory.cursor - 1,
      canRedo: i === clientHistory.cursor,
    })),
  ].sort((a, b) => b.sort - a.sort);

  if (state === 'loading') return <p className="history-empty">{t('common.loading')}</p>;
  if (state === 'error') return <p className="history-empty">{t('history.loadFailed')}</p>;
  if (rows.length === 0) return <p className="history-empty">{t('history.empty')}</p>;

  const desc = (r: Row) =>
    r.op ? describeOperation(r.op, t) : r.client.tabs[0]?.url ?? t(kindKey(r.client.kind));

  return (
    <ul className="history-list">
      {rows.map((r) => {
        const ms = r.sort;
        const time = Number.isFinite(ms) ? relativeTime(ms, Date.now()) : null;
        const undone = r.op ? r.op.undone : r.client.canRedo;
        return (
          <li key={r.key} className={`history-row${undone ? ' history-row--undone' : ''}`}>
            <span className="history-kind">{t(kindKey(r.op ? r.op.kind : r.client.kind))}</span>
            <span className="history-desc">{desc(r)}</span>
            {time && <span className="history-time">{t(time.key, { count: time.count })}</span>}
            {undone && <span className="history-badge">{t('history.undone')}</span>}
            {r.op && r.op.kind !== 'undo' && !r.op.undone && (
              <button type="button" className="history-undo" onClick={() => backendUndo(r.op.id)}>
                {t('history.undo')}
              </button>
            )}
            {r.client?.canUndo && (
              <button type="button" className="history-undo" onClick={() => step({ type: 'CLIENT_UNDO' })}>
                {t('history.undo')}
              </button>
            )}
            {r.client?.canRedo && (
              <button type="button" className="history-undo" onClick={() => step({ type: 'CLIENT_HISTORY_STEP', direction: 'redo' })}>
                {t('history.redo')}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
```

Keep the opening lines (`LoadState`, imports, the `state` early returns) so the file has exactly one return path per state. The `key={r.key}` avoids the URL collision the round-B panel had. `undone` for a client row is true when it is available to redo (`canRedo`), so redoable rows render dimmed and badged, matching the backend's "Undone" pill.

- [ ] **Step 4: Update the manager listener**

In `extension/src/manager/App.tsx`, replace the `changes.clientUndo` block with:

```tsx
      const nextHistory = changes.clientHistory?.newValue as
        | { entries?: { id: string; kind?: string }[]; cursor?: number }
        | undefined;
      const prevHistory = changes.clientHistory?.oldValue as
        | { entries?: { id: string }[] }
        | undefined;
      const last = nextHistory?.cursor && nextHistory.entries?.length
        ? nextHistory.entries[nextHistory.cursor - 1]
        : undefined;
      const known = new Set((prevHistory?.entries ?? []).map((e) => e.id));
      if (last?.kind === 'stale-archive' && !known.has(last.id)) {
        showClientUndoToast(t('undo.toast.archived'), () => send({ type: 'CLIENT_UNDO' }), t);
      }
```

Update `App.test.tsx`'s existing auto-archive-toast case to publish a `clientHistory` change (an entry with a fresh id) instead of `clientUndo`, and add a negative case: publishing a `clientHistory` change whose last entry id is already in `oldValue.entries` (a redo) must **not** toast.

- [ ] **Step 5: Run the manager tests and `tsc`**

Run: `npx jest src/manager/HistoryPanel.test.tsx src/manager/App.test.tsx`
Run: `npx tsc --noEmit`
Expected: PASS / 0 errors.

- [ ] **Step 6: Commit**

```bash
git add extension/src/manager/HistoryPanel.tsx extension/src/manager/HistoryPanel.test.tsx extension/src/manager/App.tsx extension/src/manager/App.test.tsx
git commit -m "feat(extension): merge client history into the manager History panel"
```

---

### Task 9: End-to-end undo → redo → undo

**Files:**
- Modify: `extension/e2e/undo.spec.ts`

**Interfaces:**
- Consumes: everything shipped in Tasks 1–8.

- [ ] **Step 1: Write the failing test**

Append to `extension/e2e/undo.spec.ts` (it already has `openWithTabs` and `seed`):

```ts
test('redoes a reopened duplicate from the History panel', async () => {
  test.setTimeout(240_000);
  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const dupUrl = 'https://example.com/round-c-redo-dup';
  const { email, password } = await seed(`undo_redo_${uid}@test.com`, 'Undo redo', [
    { title: 'Redo seed', url: dupUrl },
  ]);

  const { context, profileDir, manager, pageErrors } = await openWithTabs(email, password, [
    dupUrl,
    dupUrl,
  ]);
  try {
    await expect(manager.locator('h1')).toHaveText('Undo redo', { timeout: 15_000 });
    await manager.getByRole('button', { name: MAINTENANCE }).click();
    await expect(manager.locator('.maintenance-live .maintenance-cluster-url')).toHaveText(dupUrl, {
      timeout: 30_000,
    });
    await manager.locator('.maintenance-live .maintenance-cluster button').click();
    const count = () =>
      manager.evaluate((url) => chrome.tabs.query({ url }).then((ts) => ts.length), dupUrl);
    await expect.poll(count, { timeout: 20_000 }).toBe(1);

    // Undo reopens the closed copy from the toast.
    await manager.locator('.toast-action').click();
    await expect.poll(count, { timeout: 20_000 }).toBe(2);

    // The history lists the dedupe-close entry as redoable; redo closes it again.
    await manager.getByRole('button', { name: HISTORY_OPEN }).click();
    const row = manager.locator('.history-row', {
      has: manager.locator('.history-kind', { hasText: translate('vi', 'history.kind.dedupeClose') }),
    });
    await expect(row).toBeVisible({ timeout: 10_000 });
    await row.getByRole('button', { name: translate('vi', 'history.redo') }).click();
    await expect.poll(count, { timeout: 20_000 }).toBe(1);

    // Undo it once more, from the panel this time.
    await expect
      .poll(async () => row.getByRole('button', { name: translate('vi', 'history.undo') }).isVisible(), {
        timeout: 10_000,
      })
      .toBe(true);
    await row.getByRole('button', { name: translate('vi', 'history.undo') }).click();
    await expect.poll(count, { timeout: 20_000 }).toBe(2);

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Build and run only this spec**

Run: `npm run build`
Run: `npx playwright test e2e/undo.spec.ts`
Expected: PASS (4 pre-existing tests + this one; the backend compose stack must be up).

- [ ] **Step 3: Commit**

```bash
git add extension/e2e/undo.spec.ts
git commit -m "test(extension): e2e for the client-side redo history"
```

---

### Task 10: Documentation (write now, commit only when the user orders)

**Files:**
- Modify: `AGENTS.md`
- Modify: `docs/decisions.md`
- Modify: `docs/superpowers/plans/2026-10-01-feature-roadmap.md`
- Track: `docs/superpowers/specs/2026-10-09-client-side-redo-history-design.md` and `docs/superpowers/plans/2026-10-09-client-side-redo-history.md`

**Interfaces:**
- Consumes: the round's verified counts.
- Produces: the round's `History of ...` block, the P5d decision rows, and the roadmap status.

- [ ] **Step 1: Add the `History of the ... round C ...` block to `AGENTS.md`** in the established style: skills used, what shipped, the load-bearing bug (if any), traps, and the final counts read from the output of Task 9's full verification.
- [ ] **Step 2: Add the P5d-D1–P5d-D9 rows to `docs/decisions.md`** and mark the roadmap's P5 section "round C done; only `GROUP_DELETE`/`SESSION_DELETE` undo and server-side redo remain".
- [ ] **Step 3: STOP.** Do **not** commit this task until the user explicitly orders the docs commit. Run `node scripts/check-english.mjs` and `node scripts/check-english.test.mjs` and report clean.

---

## Final verification (the controller runs this after Task 9, before reporting done)

From `extension/`: `npx jest`, `npx tsc --noEmit`, `npm run build`, `npx playwright test` — read each output.
From the repo root: `node scripts/check-english.mjs`, `node scripts/check-english.test.mjs`.
Prove extension-only: `git diff --stat HEAD -- backend ai-service` (plus the round's own commits) is empty.

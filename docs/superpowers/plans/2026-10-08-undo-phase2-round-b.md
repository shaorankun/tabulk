# Extension Undo UI (P5 Phase 2, round B) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the last Chrome-only window mutation reversible from a toast with an Undo button, using a one-slot client-side store.

**Architecture:** A single `chrome.storage.local.clientUndo` slot holds the inverse of the most recent Chrome-only mutation (last action wins). Each of the five write sites (`RESTORE`, `RESTORE_TABS`, `CLOSE_TO_SAVE`, `TAB_CLOSE_DUPES`, the auto-archive sweep) records the inverse before answering; a new `CLIENT_UNDO` message runs the inverse through a thin Chrome adapter, clears the slot, and refreshes the manager. Toasts live on the surface that triggered the action (manager or popup); the auto-archive toast is shown by the manager reacting to the `clientUndo` storage change. The backend contract is unchanged; `ai-service/` is untouched.

**Tech Stack:** TypeScript, Manifest V3, React (manager + popup), Jest + ts-jest + Testing Library, Playwright (Chromium bundle) against a local backend.

**Spec:** `docs/superpowers/specs/2026-10-08-undo-phase2-round-b-design.md` (decisions P5c-D1–P5c-D6).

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

1. **Helper location.** The spec names `manager/clientUndoToast.ts`. This plan puts the toast helper in **`shared/clientUndoToast.ts`** because the popup needs the same toast and importing a manager module from the popup crosses the package boundary. The helper takes the send function as a parameter so both surfaces share one implementation. Signature differs from the spec's: `showClientUndoToast(message, sendUndo, t)`.
2. **`CLIENT_UNDO` must not touch the session for `stale-archive` (P5c-D5 interaction).** The sweep runs on `GET_SESSION`, and `GET_SESSION` is re-run by the manager whenever `sessionTouchedAt` changes. The auto-archive undo ungroups tabs while the backend row is still stale, so if the undo wrote `sessionTouchedAt` the refetch would re-run the sweep and **immediately re-archive the tabs it just ungrouped**, making the undo a no-op. The handler therefore writes `sessionTouchedAt` for `restore` / `close-to-save` / `dedupe-close` only. Pinned by a test in Task 3.

## Review Focus

The five input classes / failure modes the spec implies but no single requirement names, most likely to bite a user, each pinned by a test in the task that owns the code:

1. **`RESTORE_TABS` with no open tab** — `win` comes from `chrome.windows.create`; the recorded `windowId` must be that window, or Undo reopens into the wrong (or a default) window. (Task 4)
2. **Auto-archive sweep that groups nothing** — a second sweep over already-handled rows must **not** overwrite a pending slot with an empty record. (Task 6)
3. **`CLIENT_UNDO` when the recorded tab is already gone** — the inverse throws; the slot must be kept (not cleared) and the caller must surface a failure toast, never a silent success. (Tasks 2, 3, 8)
4. **Auto-archive undo vs the refresh chain** — ungrouping while `sessionTouchedAt` is written would re-archive instantly; the undo must not trigger the sweep. (Task 3, e2e Task 12)
5. **Reopening when the original window is gone** — `chrome.tabs.create` with a stale `windowId`; the failure must be caught and surfaced, not become an unhandled rejection. (Tasks 2, 5, 11)

---

### Task 1: `ClientUndoRecord` type + storage helpers

**Files:**
- Modify: `extension/src/shared/types.ts`
- Modify: `extension/src/shared/storage.ts`
- Test: `extension/src/shared/storage.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `interface ClientUndoRecord { kind: 'restore' | 'close-to-save' | 'dedupe-close' | 'stale-archive'; tabIds: number[]; tabs: { url: string; windowId: number }[]; createdAt: number; }`
  - `getClientUndo(): Promise<ClientUndoRecord | null>`
  - `setClientUndo(record: ClientUndoRecord | null): Promise<void>`

- [ ] **Step 1: Write the failing test**

Add to `extension/src/shared/storage.test.ts` (it already imports from `./storage`):

```ts
import { getClientUndo, setClientUndo } from './storage';

test('clientUndo: absent → null, set round-trips, set(null) clears', async () => {
  expect(await getClientUndo()).toBeNull();
  const record = {
    kind: 'dedupe-close' as const,
    tabIds: [],
    tabs: [{ url: 'https://x.com', windowId: 1 }],
    createdAt: 5,
  };
  await setClientUndo(record);
  expect(await getClientUndo()).toEqual(record);
  await setClientUndo(null);
  expect(await getClientUndo()).toBeNull();
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/shared/storage.test.ts -t clientUndo`
Expected: FAIL — `getClientUndo` is not exported.

- [ ] **Step 3: Add the type**

Append to `extension/src/shared/types.ts`:

```ts
/** The inverse of the last Chrome-only mutation (P5 Phase 2 round B). One slot, last action wins. */
export interface ClientUndoRecord {
  kind: 'restore' | 'close-to-save' | 'dedupe-close' | 'stale-archive';
  /** 'restore' / 'stale-archive': the Chrome tab ids to close / ungroup. */
  tabIds: number[];
  /** 'close-to-save' / 'dedupe-close': the tabs to reopen, in that window. */
  tabs: { url: string; windowId: number }[];
  createdAt: number;
}
```

- [ ] **Step 4: Add the storage helpers**

In `extension/src/shared/storage.ts`, add `ClientUndoRecord` to the existing `import { ... } from './types';` list, then append:

```ts
export const getClientUndo = async (): Promise<ClientUndoRecord | null> =>
  ((await chrome.storage.local.get('clientUndo')).clientUndo as ClientUndoRecord | undefined) ??
  null;

export const setClientUndo = async (record: ClientUndoRecord | null) => {
  await chrome.storage.local.set({ clientUndo: record });
};
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx jest src/shared/storage.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add extension/src/shared/types.ts extension/src/shared/storage.ts extension/src/shared/storage.test.ts
git commit -m "feat(extension): add ClientUndoRecord type and storage helpers"
```

---

### Task 2: `applyClientUndo` engine

**Files:**
- Create: `extension/src/shared/engine/clientUndo.ts`
- Test: `extension/src/shared/engine/clientUndo.test.ts`

**Interfaces:**
- Consumes: `ClientUndoRecord` (Task 1).
- Produces:
  - `interface ChromeUndoAdapter { remove(ids: number[]): Promise<void>; create(opts: { windowId: number; url: string }): Promise<void>; ungroup(ids: number[]): Promise<void>; }`
  - `applyClientUndo(adapter: ChromeUndoAdapter, record: ClientUndoRecord): Promise<void>`

- [ ] **Step 1: Write the failing test**

Create `extension/src/shared/engine/clientUndo.test.ts`:

```ts
import { applyClientUndo, type ChromeUndoAdapter } from './clientUndo';

function fake(): jest.Mocked<ChromeUndoAdapter> {
  return {
    remove: jest.fn().mockResolvedValue(undefined),
    create: jest.fn().mockResolvedValue(undefined),
    ungroup: jest.fn().mockResolvedValue(undefined),
  };
}

test('restore removes exactly the created tab ids', async () => {
  const a = fake();
  await applyClientUndo(a, { kind: 'restore', tabIds: [1, 2], tabs: [], createdAt: 0 });
  expect(a.remove).toHaveBeenCalledWith([1, 2]);
  expect(a.create).not.toHaveBeenCalled();
  expect(a.ungroup).not.toHaveBeenCalled();
});

test('stale-archive ungroups the archived ids', async () => {
  const a = fake();
  await applyClientUndo(a, { kind: 'stale-archive', tabIds: [7], tabs: [], createdAt: 0 });
  expect(a.ungroup).toHaveBeenCalledWith([7]);
  expect(a.remove).not.toHaveBeenCalled();
});

test('close-to-save reopens each recorded tab in its window', async () => {
  const a = fake();
  await applyClientUndo(a, {
    kind: 'close-to-save',
    tabIds: [],
    tabs: [
      { url: 'https://a.com', windowId: 3 },
      { url: 'https://b.com', windowId: 3 },
    ],
    createdAt: 0,
  });
  expect(a.create).toHaveBeenNthCalledWith(1, { windowId: 3, url: 'https://a.com' });
  expect(a.create).toHaveBeenNthCalledWith(2, { windowId: 3, url: 'https://b.com' });
});

test('dedupe-close reopens each recorded tab', async () => {
  const a = fake();
  await applyClientUndo(a, {
    kind: 'dedupe-close',
    tabIds: [],
    tabs: [{ url: 'https://x.com', windowId: 1 }],
    createdAt: 0,
  });
  expect(a.create).toHaveBeenCalledWith({ windowId: 1, url: 'https://x.com' });
});

test('an empty record is a no-op', async () => {
  const a = fake();
  await applyClientUndo(a, { kind: 'restore', tabIds: [], tabs: [], createdAt: 0 });
  await applyClientUndo(a, { kind: 'stale-archive', tabIds: [], tabs: [], createdAt: 0 });
  await applyClientUndo(a, { kind: 'close-to-save', tabIds: [], tabs: [], createdAt: 0 });
  expect(a.remove).not.toHaveBeenCalled();
  expect(a.create).not.toHaveBeenCalled();
  expect(a.ungroup).not.toHaveBeenCalled();
});

test('a throwing adapter rejects (Review Focus 3, 5)', async () => {
  const a = fake();
  a.create.mockRejectedValueOnce(new Error('window gone'));
  await expect(
    applyClientUndo(a, { kind: 'close-to-save', tabIds: [], tabs: [{ url: 'https://x.com', windowId: 9 }], createdAt: 0 }),
  ).rejects.toThrow('window gone');
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/shared/engine/clientUndo.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

Create `extension/src/shared/engine/clientUndo.ts`:

```ts
import type { ClientUndoRecord } from '../types';

/** The three Chrome operations an inverse needs, injected so the engine stays pure. */
export interface ChromeUndoAdapter {
  remove(ids: number[]): Promise<void>;
  create(opts: { windowId: number; url: string }): Promise<void>;
  ungroup(ids: number[]): Promise<void>;
}

export async function applyClientUndo(
  adapter: ChromeUndoAdapter,
  record: ClientUndoRecord,
): Promise<void> {
  if (record.kind === 'restore') {
    if (record.tabIds.length) await adapter.remove(record.tabIds);
    return;
  }
  if (record.kind === 'stale-archive') {
    if (record.tabIds.length) await adapter.ungroup(record.tabIds);
    return;
  }
  // close-to-save / dedupe-close: reopen the closed copies.
  for (const t of record.tabs) {
    await adapter.create({ windowId: t.windowId, url: t.url });
  }
}
```

- [ ] **Step 3: Run the test to verify it passes**

Run: `npx jest src/shared/engine/clientUndo.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add extension/src/shared/engine/clientUndo.ts extension/src/shared/engine/clientUndo.test.ts
git commit -m "feat(extension): add pure applyClientUndo engine"
```

---

### Task 3: `CLIENT_UNDO` protocol + background executor

**Files:**
- Modify: `extension/src/shared/protocol.ts`
- Modify: `extension/src/background/handlers.ts`
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `getClientUndo`/`setClientUndo` (Task 1), `applyClientUndo` + `ChromeUndoAdapter` (Task 2).
- Produces: message `{ type: 'CLIENT_UNDO' }` → `SwResponse<{ kind: ClientUndoRecord['kind'] }>`; on no slot or a throwing inverse → `{ ok: false, error: 'undo-failed' }`.

- [ ] **Step 1: Write the failing tests**

In `extension/src/background/handlers.test.ts`, add the import near the top:

```ts
import { getClientUndo, setClientUndo } from '../shared/storage';
```

Then append these tests (the file already has `beforeEach` resetting `chrome.tabs.query`):

```ts
test('CLIENT_UNDO applies the stored inverse, clears the slot and touches the session', async () => {
  await setClientUndo({
    kind: 'dedupe-close',
    tabIds: [],
    tabs: [{ url: 'https://x.com', windowId: 3 }],
    createdAt: 1,
  });
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 99 });
  (chrome.storage.local.set as jest.Mock).mockClear();

  const res = await handleMessage({ type: 'CLIENT_UNDO' });

  expect(res).toEqual({ ok: true, data: { kind: 'dedupe-close' } });
  expect(chrome.tabs.create).toHaveBeenCalledWith({ windowId: 3, url: 'https://x.com' });
  expect(await getClientUndo()).toBeNull();
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('CLIENT_UNDO for stale-archive ungroups and does NOT touch the session (Spec correction 2)', async () => {
  await setClientUndo({ kind: 'stale-archive', tabIds: [42], tabs: [], createdAt: 1 });
  if (!(chrome.tabs as any).ungroup) (chrome.tabs as any).ungroup = jest.fn();
  (chrome.tabs as any).ungroup.mockClear().mockResolvedValue(undefined);
  (chrome.storage.local.set as jest.Mock).mockClear();

  const res = await handleMessage({ type: 'CLIENT_UNDO' });

  expect(res).toEqual({ ok: true, data: { kind: 'stale-archive' } });
  expect((chrome.tabs as any).ungroup).toHaveBeenCalledWith([42]);
  expect(await getClientUndo()).toBeNull();
  expect(chrome.storage.local.set).not.toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('CLIENT_UNDO with no slot answers { ok: false } and does not touch the session', async () => {
  await setClientUndo(null);
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res.ok).toBe(false);
  expect(chrome.storage.local.set).not.toHaveBeenCalled();
});

test('CLIENT_UNDO keeps the slot when the inverse throws (Review Focus 3)', async () => {
  await setClientUndo({ kind: 'restore', tabIds: [5], tabs: [], createdAt: 1 });
  (chrome.tabs.remove as jest.Mock).mockRejectedValueOnce(new Error('gone'));
  const res = await handleMessage({ type: 'CLIENT_UNDO' });
  expect(res).toEqual({ ok: false, error: 'undo-failed' });
  expect(await getClientUndo()).not.toBeNull();
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/background/handlers.test.ts -t CLIENT_UNDO`
Expected: FAIL — `unknown message`.

- [ ] **Step 3: Add the protocol message**

In `extension/src/shared/protocol.ts`, add a line after `| { type: 'OPERATION_UNDO'; id: string }`:

```ts
  | { type: 'CLIENT_UNDO' }
```

- [ ] **Step 4: Add the handler case and adapter**

In `extension/src/background/handlers.ts`:

Add imports:

```ts
import { applyClientUndo, ChromeUndoAdapter } from '../shared/engine/clientUndo';
```

and add `getClientUndo` / `setClientUndo` to the existing `from '../shared/storage'` import list.

Add the adapter after the existing `const restorationAdapter: RestoreAdapter = { ... };` block:

```ts
const clientUndoAdapter: ChromeUndoAdapter = {
  remove: async (ids) => {
    await chrome.tabs.remove(ids);
  },
  create: async ({ windowId, url }) => {
    await chrome.tabs.create({ windowId, url });
  },
  ungroup: async (ids) => {
    await chrome.tabs.ungroup(ids);
  },
};
```

Add this case immediately before `default:` (after the `SET_SETTING` case):

```ts
      case 'CLIENT_UNDO': {
        const record = await getClientUndo();
        if (!record) return { ok: false, error: 'undo-failed' };
        try {
          await applyClientUndo(clientUndoAdapter, record);
        } catch {
          // Keep the slot: the user can retry, and clearing it would hide the failure.
          return { ok: false, error: 'undo-failed' };
        }
        await setClientUndo(null);
        // stale-archive only moved Chrome groups; writing sessionTouchedAt would make the
        // manager refetch GET_SESSION, whose sweep would re-archive the tabs we just
        // ungrouped (Spec correction 2).
        if (record.kind !== 'stale-archive') {
          await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        }
        return { ok: true, data: { kind: record.kind } };
      }
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx jest src/background/handlers.test.ts`
Expected: PASS (all existing + 4 new).

- [ ] **Step 6: Commit**

```bash
git add extension/src/shared/protocol.ts extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): add CLIENT_UNDO message and undo executor"
```

---

### Task 3b: Swipe the four record writers — do them as Tasks 4-6

(No step here; Tasks 4–6 add the write sites.)

---

### Task 4: `RESTORE` and `RESTORE_TABS` record the `restore` inverse

**Files:**
- Modify: `extension/src/background/handlers.ts` (the `RESTORE` case ~356-413 and the `RESTORE_TABS` case ~447-457)
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `setClientUndo` (Task 1), `RestoreAdapter` (existing).
- Produces: on success with at least one created tab, `clientUndo = { kind: 'restore', tabIds: createdIds, tabs: [], createdAt }`.

- [ ] **Step 1: Write the failing tests**

Append to `extension/src/background/handlers.test.ts`:

```ts
test('RESTORE records the ids it created as a client undo slot', async () => {
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue({
    id: 's1',
    name: 'S1',
    updatedAt: 0,
    groups: [{ id: 'g', name: 'G', tabs: [{ id: 't', title: 'r1', url: 'https://r1.com' }] }],
  });
  (chrome.windows.getCurrent as jest.Mock).mockResolvedValue({ id: 5 });
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 100 });
  await setClientUndo(null);

  const res = await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'all' });

  expect(res.ok).toBe(true);
  expect(await getClientUndo()).toEqual({
    kind: 'restore',
    tabIds: [100],
    tabs: [],
    createdAt: expect.any(Number),
  });
});

test('RESTORE_TABS records the opened tab ids', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    { id: 1, windowId: 5, url: 'https://a.com' },
  ]);
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 200 });
  await setClientUndo(null);

  const res = await handleMessage({
    type: 'RESTORE_TABS',
    urls: ['https://a.com', 'https://r1.com'],
  });

  expect(res).toEqual({ ok: true, data: { opened: 1 } });
  expect(await getClientUndo()).toEqual({
    kind: 'restore',
    tabIds: [200],
    tabs: [],
    createdAt: expect.any(Number),
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/background/handlers.test.ts -t "client undo slot"`
Expected: FAIL — `getClientUndo()` is `null` (nothing writes it yet).

- [ ] **Step 3: Record ids in the `RESTORE` case**

In the `RESTORE` case, immediately after `const settings = await getSettings();` (line ~359), add:

```ts
        const createdIds: number[] = [];
        // Wrap the real adapter so every tab it creates is captured for the undo slot.
        const restoreWithIds: RestoreAdapter = {
          ...restorationAdapter,
          createTab: async (opts) => {
            const id = await restorationAdapter.createTab(opts);
            if (id >= 0) createdIds.push(id);
            return id;
          },
        };
```

Replace **both** `executeRestore(restorationAdapter, ...)` calls (the resume branch and the fresh branch) with `executeRestore(restoreWithIds, ...)`.

In the resume branch, immediately before its `return {` (after `if (final.status === 'done') await setRestoreCursor(null);`), add:

```ts
          if (createdIds.length) {
            await setClientUndo({ kind: 'restore', tabIds: createdIds, tabs: [], createdAt: Date.now() });
          }
```

In the fresh branch, immediately before `return { ok: true, data: { created: final.tabCursor, status: final.status } };`, add the same block:

```ts
        if (createdIds.length) {
          await setClientUndo({ kind: 'restore', tabIds: createdIds, tabs: [], createdAt: Date.now() });
        }
```

- [ ] **Step 4: Record ids in the `RESTORE_TABS` case**

Replace the body of the `RESTORE_TABS` case (lines ~447-457) with:

```ts
      case 'RESTORE_TABS': {
        const open = await chrome.tabs.query({});
        const openUrls = new Set(open.map((t) => t.url ?? ''));
        const targets = msg.urls.filter((u) => !openUrls.has(u));
        const win = open[0]?.windowId ?? (await chrome.windows.create({})).id;
        const createdIds: number[] = [];
        for (const url of targets) {
          const created = await chrome.tabs.create({ windowId: win, url });
          if (typeof created.id === 'number') createdIds.push(created.id);
        }
        if (createdIds.length) {
          await setClientUndo({ kind: 'restore', tabIds: createdIds, tabs: [], createdAt: Date.now() });
        }
        if (targets.length) await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true, data: { opened: targets.length } };
      }
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx jest src/background/handlers.test.ts`
Expected: PASS (all existing RESTORE tests still green — the adapter wrapper preserves behaviour).

- [ ] **Step 6: Commit**

```bash
git add extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): record restore actions for client-side undo"
```

---

### Task 5: `CLOSE_TO_SAVE` + `TAB_CLOSE_DUPES` record their inverse

**Files:**
- Modify: `extension/src/background/handlers.ts` (`CLOSE_TO_SAVE` ~419-433, `TAB_CLOSE_DUPES` ~575-596)
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `setClientUndo` (Task 1).
- Produces: `clientUndo = { kind: 'close-to-save', tabIds: [], tabs, createdAt }` / `{ kind: 'dedupe-close', tabIds: [], tabs, createdAt }`.

- [ ] **Step 1: Write the failing tests**

Append to `extension/src/background/handlers.test.ts`:

```ts
test('CLOSE_TO_SAVE records the closed tabs for undo (Review Focus 5)', async () => {
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue({
    id: 's1',
    name: 'S1',
    updatedAt: 0,
    groups: [{ id: 'g', name: 'G', tabs: [{ id: 't', title: 'a', url: 'https://a.com' }] }],
  });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([
    { id: 10, windowId: 1, url: 'https://a.com' },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear().mockResolvedValue(undefined);
  await setClientUndo(null);

  const res = await handleMessage({ type: 'CLOSE_TO_SAVE', sessionId: 's1' });

  expect(res).toEqual({ ok: true, data: { closed: 1 } });
  expect(await getClientUndo()).toEqual({
    kind: 'close-to-save',
    tabIds: [],
    tabs: [{ url: 'https://a.com', windowId: 1 }],
    createdAt: expect.any(Number),
  });
});

test('TAB_CLOSE_DUPES records the closed copies for undo', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 1, url: 'https://same.com', active: true, lastAccessed: 1, windowId: 1, groupId: -1 },
    { id: 2, url: 'https://same.com', active: false, lastAccessed: 2, windowId: 1, groupId: -1 },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear().mockResolvedValue(undefined);
  await setClientUndo(null);

  const res = await handleMessage({ type: 'TAB_CLOSE_DUPES', url: 'https://same.com' });

  expect(res).toEqual({ ok: true, data: { closed: 1 } });
  expect(await getClientUndo()).toEqual({
    kind: 'dedupe-close',
    tabIds: [],
    tabs: [{ url: 'https://same.com', windowId: 1 }],
    createdAt: expect.any(Number),
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/background/handlers.test.ts -t "for undo"`
Expected: FAIL — `getClientUndo()` is `null`.

- [ ] **Step 3: Record in `CLOSE_TO_SAVE`**

Replace the body of the `CLOSE_TO_SAVE` case (lines ~428-433) with:

```ts
        const open = await chrome.tabs.query({});
        const toClose = open.filter((t) => t.url && targets.includes(t.url) && t.id != null);
        if (toClose.length) {
          await chrome.tabs.remove(toClose.map((t) => t.id!));
          await setClientUndo({
            kind: 'close-to-save',
            tabIds: [],
            tabs: toClose.map((t) => ({ url: t.url as string, windowId: t.windowId })),
            createdAt: Date.now(),
          });
        }
        return { ok: true, data: { closed: toClose.length } };
```

- [ ] **Step 3: Record the copies in the `TAB_CLOSE_DUPES` case**

Replace the `if (copies.length >= 2) { ... }` block (lines ~582-591) with:

```ts
        if (copies.length >= 2) {
          const keeper = pickKeeper(copies);
          const extras = copies.filter((t) => t.id !== keeper.id);
          const toRemove = extras.map((t) => t.id);
          closed = toRemove.length;
          try {
            await chrome.tabs.remove(toRemove);
          } catch {
            // a copy closed itself between query and remove - count what we tried, like TAB_CLOSE_KEEP
          }
          await setClientUndo({
            kind: 'dedupe-close',
            tabIds: [],
            tabs: extras.map((t) => ({ url: t.url, windowId: t.windowId })),
            createdAt: Date.now(),
          });
        }
```

- [ ] **Step 3: Run the tests to verify they pass**

Run: `npx jest src/background/handlers.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): record close-to-save and dedupe-close for undo"
```

---

### Task 6: auto-archive records a `stale-archive` slot

**Files:**
- Modify: `extension/src/background/handlers.ts` (`executeArchivePlan` ~98-137 and `sweepAndStoreReport` ~146-196)
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `setClientUndo` (Task 1), existing `ArchivePlan`, `stubTabGroups`/`stubTabsGroup`/`queueStaleSession`/`liveTab` test helpers.
- Produces: `executeArchivePlan` returns `{ failed: BackendTab[]; archivedIds: number[] }`; the sweep writes `clientUndo = { kind: 'stale-archive', tabIds: archivedIds, tabs: [], createdAt }` only when `archivedIds.length > 0`.

- [ ] **Step 1: Write the failing tests**

Append to `extension/src/background/handlers.test.ts`:

```ts
test('auto-archive records the grouped ids as a client undo slot (P5c-D4, Review Focus 4)', async () => {
  await chrome.storage.local.remove('maintenanceReport');
  stubTabGroups();
  stubTabsGroup();
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  queueStaleSession(client, 'https://old.example.com');
  (chrome.tabs.query as jest.Mock).mockResolvedValue([liveTab(42, 'https://old.example.com')]);
  await setClientUndo(null);

  await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });

  expect(await getClientUndo()).toEqual({
    kind: 'stale-archive',
    tabIds: [42],
    tabs: [],
    createdAt: expect.any(Number),
  });
});

test('an auto-archive that groups nothing leaves a pending slot alone (P5c-D4, Review Focus 2)', async () => {
  await chrome.storage.local.remove('maintenanceReport');
  await setClientUndo({
    kind: 'dedupe-close',
    tabIds: [],
    tabs: [{ url: 'https://pending.com', windowId: 1 }],
    createdAt: 7,
  });

  // No stale rows: the factory getSession returns an empty group, so nothing is archived.
  await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });

  expect(await getClientUndo()).toEqual({
    kind: 'dedupe-close',
    tabIds: [],
    tabs: [{ url: 'https://pending.com', windowId: 1 }],
    createdAt: 7,
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/background/handlers.test.ts -t "auto-archive records"`
Expected: FAIL — `getClientUndo()` is `null` for the first; the second already passes (nothing writes the slot), so the first is the RED.

- [ ] **Step 3: Return the archived ids from `executeArchivePlan`**

Change the signature and body of `executeArchivePlan` in `extension/src/background/handlers.ts`:

```ts
async function executeArchivePlan(
  entries: ArchivePlan['archive'],
): Promise<{ failed: BackendTab[]; archivedIds: number[] }> {
  const failed: BackendTab[] = [];
  const archivedIds: number[] = [];
  const windowArchivedId = new Map<number, number>();
  for (const entry of entries) {
    const byWindow = new Map<number, number[]>();
    for (const t of entry.tabs) {
      const ids = byWindow.get(t.windowId);
      if (ids) ids.push(t.id);
      else byWindow.set(t.windowId, [t.id]);
    }
    let entryFailed = false;
    for (const [windowId, ids] of byWindow) {
      try {
        const cached = windowArchivedId.get(windowId);
        if (cached !== undefined) {
          await chrome.tabs.group({ tabIds: ids, groupId: cached });
          archivedIds.push(...ids);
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
        archivedIds.push(...ids);
      } catch {
        entryFailed = true;
      }
    }
    if (entryFailed) failed.push(entry.row);
  }
  return { failed, archivedIds };
}
```

- [ ] **Step 4: Write the slot in `sweepAndStoreReport`**

In `sweepAndStoreReport`, replace the `plan.archive.length ? ... : []` line (line ~186) and the line after it with:

```ts
      const { failed: failedRows, archivedIds } = plan.archive.length
        ? await executeArchivePlan(plan.archive)
        : { failed: [] as BackendTab[], archivedIds: [] as number[] };
      staleTabs = [...plan.listed, ...failedRows];
      if (archivedIds.length) {
        await setClientUndo({
          kind: 'stale-archive',
          tabIds: archivedIds,
          tabs: [],
          createdAt: Date.now(),
        });
      }
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx jest src/background/handlers.test.ts`
Expected: PASS (the existing archive tests still assert `group` calls and `staleTabs`; the new `archivedIds` bookkeeping does not change them).

- [ ] **Step 6: Commit**

```bash
git add extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): record auto-archived tabs for client-side undo"
```

---

### Task 7: catalog keys (both locales)

**Files:**
- Modify: `extension/src/shared/i18n/messages.ts`
- Test: `extension/src/shared/i18n/catalogParity.test.ts` (existing; must stay green)

**Interfaces:**
- Produces keys (available to later tasks): `undo.toast.restored`, `undo.toast.closedToSave`, `undo.toast.dupesClosed`, `undo.toast.archived`.

- [ ] **Step 1: Add the English values**

In `extension/src/shared/i18n/messages.ts`, in the `en` catalog after `'undo.toast.bulkPartial'` (line ~78), add:

```ts
  'undo.toast.restored': 'Tabs restored',
  'undo.toast.closedToSave': 'Closed & kept',
  'undo.toast.dupesClosed': 'Closed duplicate tabs',
  'undo.toast.archived': 'Archived stale tabs',
```

- [ ] **Step 2: Add the Vietnamese values**

In the same file, in the `vi` catalog after `'undo.toast.bulkPartial'` (line ~295), add:

```ts
  'undo.toast.restored': 'Đã khôi phục tab',
  'undo.toast.closedToSave': 'Đã đóng & giữ',
  'undo.toast.dupesClosed': 'Đã đóng tab trùng',
  'undo.toast.archived': 'Đã lưu trữ tab cũ',
```

- [ ] **Step 3: Run the parity test and the English guard**

Run: `npx jest src/shared/i18n/catalogParity.test.ts`
Expected: PASS.

Run (from the repo root): `node scripts/check-english.mjs`
Expected: clean (the vi values live in the exempt catalog).

- [ ] **Step 4: Commit**

```bash
git add extension/src/shared/i18n/messages.ts
git commit -m "feat(extension): add round B undo toast copy"
```

---

### Task 8: shared toast helper + MaintenancePanel dedupe toast

**Files:**
- Create: `extension/src/shared/clientUndoToast.ts`
- Test: `extension/src/shared/clientUndoToast.test.ts`
- Modify: `extension/src/manager/MaintenancePanel.tsx`
- Test: `extension/src/manager/MaintenancePanel.test.tsx`

**Interfaces:**
- Consumes: `toast`, `errorMessage`, `Translator`; the `undo.toast.dupesClosed` key (Task 7).
- Produces:
  - `type ClientUndoSend = () => Promise<{ ok: boolean; error?: string } | null>`
  - `showClientUndoToast(message: string, sendUndo: ClientUndoSend, t: Translator): void`

- [ ] **Step 1: Write the failing helper test**

Create `extension/src/shared/clientUndoToast.test.ts`:

```ts
import { showClientUndoToast } from './clientUndoToast';
import { translate } from './i18n/translate';
import { errorMessage } from './i18n/errors';

const t = (key: any, params?: any) => translate('en', key, params);

describe('showClientUndoToast', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });
  afterEach(() => jest.useRealTimers());

  it('shows an Undo action that runs the send', () => {
    const sendUndo = jest.fn().mockResolvedValue({ ok: true });
    showClientUndoToast('Closed', sendUndo, t);
    const btn = document.querySelector('.toast button') as HTMLButtonElement;
    expect(btn.textContent).toBe(translate('en', 'history.undo'));
    btn.click();
    expect(sendUndo).toHaveBeenCalledTimes(1);
  });

  it('keeps the action toast for the full 5000ms', () => {
    jest.useFakeTimers();
    showClientUndoToast('Closed', jest.fn().mockResolvedValue({ ok: true }), t);
    const el = document.querySelector('.toast') as HTMLElement;
    jest.advanceTimersByTime(4999);
    expect(document.querySelector('.toast')).toBe(el);
    jest.advanceTimersByTime(1);
    expect(document.querySelector('.toast')).toBeNull();
  });

  it('shows error.undoFailed when the undo is refused (Review Focus 3)', async () => {
    showClientUndoToast('Closed', jest.fn().mockResolvedValue({ ok: false, error: 'undo-failed' }), t);
    (document.querySelector('.toast button') as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const err = document.querySelector('.toast--error') as HTMLElement;
    expect(err.textContent).toBe(errorMessage('undo-failed', t));
  });

  it('surfaces a rejected send with no unhandled rejection (Review Focus 5)', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      showClientUndoToast('Closed', jest.fn().mockRejectedValueOnce(new Error('window gone')), t);
      (document.querySelector('.toast button') as HTMLButtonElement).click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const err = document.querySelector('.toast--error') as HTMLElement;
      expect(err.textContent).toBe(errorMessage('window gone', t));
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
```

- [ ] **Step 2: Run the helper test to verify it fails**

Run: `npx jest src/shared/clientUndoToast.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the helper**

Create `extension/src/shared/clientUndoToast.ts`:

```ts
import { toast } from './toast';
import { errorMessage } from './i18n/errors';
import type { Translator } from './history';

/** Resolves the CLIENT_UNDO response (or null when the send could not reach the worker). */
export type ClientUndoSend = () => Promise<{ ok: boolean; error?: string } | null>;

/**
 * The one place that builds a client-side Undo toast. The send lives on the calling surface
 * (manager service or popup sendP), so this stays pure and both surfaces share one shape.
 */
export function showClientUndoToast(message: string, sendUndo: ClientUndoSend, t: Translator): void {
  toast(message, {
    action: {
      label: t('history.undo'),
      onClick: () => {
        void sendUndo()
          .then((res) => {
            if (!res || !res.ok) toast(errorMessage(res?.error ?? 'undo-failed', t), 'error');
          })
          .catch((e) => {
            toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error');
          });
      },
    },
    duration: 5000,
  });
}
```

- [ ] **Step 4: Run the helper test to verify it passes**

Run: `npx jest src/shared/clientUndoToast.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing panel test**

Append to `extension/src/manager/MaintenancePanel.test.tsx` (the file already mocks `./service` as `send`):

```ts
it('a dedupe close offers Undo that sends CLIENT_UNDO', async () => {
  send.mockImplementation((msg: { type: string }) =>
    msg.type === 'TAB_CLOSE_DUPES'
      ? Promise.resolve({ ok: true, data: { closed: 1 } })
      : Promise.resolve({ ok: true }),
  );
  render(<MaintenancePanel report={{ ...base, liveDuplicates: [liveCluster] }} onRefresh={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Đóng tab trùng' }));
  const undo = await screen.findByRole('button', { name: translate('vi', 'history.undo') });
  fireEvent.click(undo);
  expect(send).toHaveBeenCalledWith({ type: 'CLIENT_UNDO' });
});

it('a dedupe close that closed nothing shows no Undo toast', async () => {
  send.mockImplementation(() => Promise.resolve({ ok: true, data: { closed: 0 } }));
  render(<MaintenancePanel report={{ ...base, liveDuplicates: [liveCluster] }} onRefresh={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Đóng tab trùng' }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'TAB_CLOSE_DUPES' })),
  );
  expect(document.body.querySelector('[data-toast-root] .toast')).toBeNull();
});
```

- [ ] **Step 6: Run the panel tests to verify they fail**

Run: `npx jest src/manager/MaintenancePanel.test.tsx -t "dedupe close"`
Expected: FAIL — the first finds no Undo button.

- [ ] **Step 7: Wire `closeExtras`**

In `extension/src/manager/MaintenancePanel.tsx`, add the import:

```ts
import { showClientUndoToast } from '../shared/clientUndoToast';
```

Replace `closeExtras` with:

```ts
  const closeExtras = (url: string) => {
    void (async () => {
      try {
        const res = await send({ type: 'TAB_CLOSE_DUPES', url });
        const closed = (res.ok ? (res.data as { closed?: number } | undefined)?.closed : 0) ?? 0;
        if (closed > 0) {
          showClientUndoToast(t('undo.toast.dupesClosed'), () => send({ type: 'CLIENT_UNDO' }), t);
        }
      } catch (e) {
        toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error');
      }
      onRefresh();
    })();
  };
```

- [ ] **Step 8: Run the panel tests to verify they pass**

Run: `npx jest src/manager/MaintenancePanel.test.tsx`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add extension/src/shared/clientUndoToast.ts extension/src/shared/clientUndoToast.test.ts extension/src/manager/MaintenancePanel.tsx extension/src/manager/MaintenancePanel.test.tsx
git commit -m "feat(extension): show Undo after closing live duplicate tabs"
```

---

### Task 9: TabRow restore-tab toast

**Files:**
- Modify: `extension/src/manager/TabRow.tsx`
- Test: `extension/src/manager/TabRow.test.tsx`

**Interfaces:**
- Consumes: `showClientUndoToast` (Task 8), `undo.toast.restored` (Task 7).

- [ ] **Step 1: Write the failing test**

Append to `extension/src/manager/TabRow.test.tsx` inside the existing `describe('removing a tab', ...)` (it already resets `chrome.runtime.sendMessage` and clears toasts in `beforeEach`):

```ts
  test('restoring a closed tab offers Undo that sends CLIENT_UNDO', async () => {
    (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
      (msg: { type: string }, cb?: (res: unknown) => void) => {
        cb?.(msg.type === 'RESTORE_TABS' ? { ok: true, data: { opened: 1 } } : { ok: true });
        return true;
      },
    );
    render(<TabRow tab={tab} open={false} groupId="g1" groups={groups} />);
    fireEvent.click(screen.getByRole('button', { name: translate('vi', 'tab.restoreAria') }));
    const undo = await screen.findByRole('button', { name: translate('vi', 'history.undo') });
    fireEvent.click(undo);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      { type: 'CLIENT_UNDO' },
      expect.any(Function),
    );
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/manager/TabRow.test.tsx -t "restoring a closed tab offers Undo"`
Expected: FAIL — no Undo button (the restore button sends fire-and-forget).

- [ ] **Step 3: Wire the restore button**

In `extension/src/manager/TabRow.tsx`, add the import:

```ts
import { showClientUndoToast } from '../shared/clientUndoToast';
```

Replace the restore button's `onClick` (lines ~120) with:

```tsx
            onClick={() =>
              void send({ type: 'RESTORE_TABS', urls: [tab.url] })
                .then((res) => {
                  const opened = (res.ok ? (res.data as { opened?: number } | undefined)?.opened : 0) ?? 0;
                  if (opened > 0) {
                    showClientUndoToast(t('undo.toast.restored'), () => send({ type: 'CLIENT_UNDO' }), t);
                  }
                })
                .catch((e) => {
                  toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error');
                })
            }
```

- [ ] **Step 2: Run the test to verify it passes**

Run: `npx jest src/manager/TabRow.test.tsx`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add extension/src/manager/TabRow.tsx extension/src/manager/TabRow.test.tsx
git commit -m "feat(extension): show Undo after restoring a single tab"
```

---

### Task 10: App shows the auto-archive toast

**Files:**
- Modify: `extension/src/manager/App.tsx`
- Test: `extension/src/manager/App.test.tsx`

**Interfaces:**
- Consumes: `showClientUndoToast` (Task 8), `undo.toast.archived` (Task 7), `emitChange` test helper.

- [ ] **Step 1: Write the failing test**

Append to `extension/src/manager/App.test.tsx` (add `import { emitChange } from '../test/mockStorage';` near the top):

```ts
describe('the client-side undo slot listener', () => {
  test('a stale-archive clientUndo change shows an Undo toast', async () => {
    render(<App />);
    await screen.findByText('Dev Task');
    act(() => {
      emitChange('local', {
        clientUndo: {
          newValue: { kind: 'stale-archive', tabIds: [1], tabs: [], createdAt: 0 },
        },
      });
    });
    expect(
      await screen.findByRole('button', { name: translate('vi', 'history.undo') }),
    ).toBeInTheDocument();
  });

  test('another clientUndo kind does not toast (P5c-D3: manager actions toast on their own surface)', async () => {
    render(<App />);
    await screen.findByText('Dev Task');
    act(() => {
      emitChange('local', {
        clientUndo: {
          newValue: { kind: 'dedupe-close', tabIds: [], tabs: [], createdAt: 0 },
        },
      });
    });
    expect(screen.queryByRole('button', { name: translate('vi', 'history.undo') })).toBeNull();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest src/manager/App.test.tsx -t "client-side undo slot"`
Expected: FAIL — no toast (the listener ignores `clientUndo`).

- [ ] **Step 3: Add the listener branch**

In `extension/src/manager/App.tsx`, add the import:

```ts
import { showClientUndoToast } from '../shared/clientUndoToast';
```

In the `storage.onChanged` effect, after the `maintenanceReport` branch, add:

```ts
      const undoChange = changes.clientUndo?.newValue as
        | { kind?: string; tabIds?: number[] }
        | undefined;
      if (undoChange?.kind === 'stale-archive' && undoChange.tabIds?.length) {
        showClientUndoToast(t('undo.toast.archived'), () => send({ type: 'CLIENT_UNDO' }), t);
      }
```

Add `t` to that effect's dependency array (currently `[refreshState]` → `[refreshState, t]`).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx jest src/manager/App.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/src/manager/App.tsx extension/src/manager/App.test.tsx
git commit -m "feat(extension): show Undo when the sweep auto-archives tabs"
```

---

### Task 11: popup QuickActions await + toast

**Files:**
- Modify: `extension/src/popup/QuickActions.tsx`
- Test: `extension/src/popup/QuickActions.test.tsx` (new)

**Interfaces:**
- Consumes: `showClientUndoToast` (Task 8), `undo.toast.restored` / `undo.toast.closedToSave` (Task 7).

- [ ] **Step 1: Write the failing test**

Create `extension/src/popup/QuickActions.test.tsx`:

```ts
import { render, screen, fireEvent } from '@testing-library/react';
import { QuickActions } from './QuickActions';
import { translate } from '../shared/i18n/translate';
import { chrome } from 'jest-chrome';

const state = {
  settings: {
    captureMode: 'auto', restoreStyle: 'native', snapshotIntervalSec: 60,
    apiBaseUrl: 'http://localhost:3000', onboardingDone: true, theme: 'system',
  },
  bindings: [{ windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null }],
  openUrls: [],
  keepUrls: [],
  tokenPresent: true,
  dirty: false,
  sessions: [{ id: 's1', name: 'S1', updatedAt: 0, tabCount: 1, groupCount: 1 }],
  currentWindowId: 1,
} as any;

const UNDO = translate('vi', 'history.undo');

beforeEach(() => {
  document.body.querySelectorAll('[data-toast-root]').forEach((el) => el.remove());
  (chrome.runtime.sendMessage as jest.Mock).mockClear();
});

test('Restore awaits the response and offers Undo that sends CLIENT_UNDO', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
    (msg: { type: string }, cb?: (r: unknown) => void) => {
      cb?.(msg.type === 'RESTORE' ? { ok: true, data: { created: 2 } } : { ok: true });
      return true;
    },
  );
  render(<QuickActions state={state} />);
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'popup.restoreMissing') }));
  const undo = await screen.findByRole('button', { name: UNDO });
  fireEvent.click(undo);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    { type: 'CLIENT_UNDO' },
    expect.any(Function),
  );
});

test('Close & keep awaits the response and toasts when it closed something', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
    (msg: { type: string }, cb?: (r: unknown) => void) => {
      cb?.(msg.type === 'CLOSE_TO_SAVE' ? { ok: true, data: { closed: 3 } } : { ok: true });
      return true;
    },
  );
  render(<QuickActions state={state} />);
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'popup.closeToSave') }));
  expect(await screen.findByRole('button', { name: UNDO })).toBeInTheDocument();
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/popup/QuickActions.test.tsx`
Expected: FAIL — no Undo button (both handlers are fire-and-forget).

- [ ] **Step 3: Await and toast in `QuickActions`**

In `extension/src/popup/QuickActions.tsx`, add the import:

```ts
import { showClientUndoToast } from '../shared/clientUndoToast';
```

Replace `handleRestore` and `handleCloseToSave` with:

```ts
  const handleRestore = async () => {
    const binding = state.bindings.find((b) => b.windowId === state.currentWindowId);
    const sessionId = binding?.sessionId ?? state.sessions[0]?.id;
    if (!sessionId) return;
    if (!binding && !(await ensureBinding())) return;
    const r = await sendP<{ created?: number }>({ type: 'RESTORE', sessionId, mode: 'missing' });
    if (r?.ok && (r.data?.created ?? 0) > 0) {
      showClientUndoToast(t('undo.toast.restored'), () => sendP({ type: 'CLIENT_UNDO' }), t);
    }
  };

  const handleCloseToSave = async () => {
    const binding = state.bindings.find((b) => b.windowId === state.currentWindowId);
    const sessionId = binding?.sessionId ?? state.sessions[0]?.id;
    if (!sessionId) return;
    if (!binding && !(await ensureBinding())) return;
    const r = await sendP<{ closed?: number }>({ type: 'CLOSE_TO_SAVE', sessionId });
    if (r?.ok && (r.data?.closed ?? 0) > 0) {
      showClientUndoToast(t('undo.toast.closedToSave'), () => sendP({ type: 'CLIENT_UNDO' }), t);
    }
  };
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest src/popup/QuickActions.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/src/popup/QuickActions.tsx extension/src/popup/QuickActions.test.tsx
git commit -m "feat(extension): show Undo for popup restore and close-to-save"
```

---

### Task 12: end-to-end tests

**Files:**
- Modify: `extension/e2e/undo.spec.ts`

**Interfaces:**
- Consumes: the whole feature, a real backend on `http://localhost:3000`, a built `dist/`.

- [ ] **Step 1: Write the failing e2e tests**

Append to `extension/e2e/undo.spec.ts` (the file already has `API`, `api`, `seed` and imports):

```ts
/** Boots a fresh profile with the extension, logs in, opens the given urls, then the manager. */
async function openWithTabs(email: string, password: string, urls: string[]) {
  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-undo-b-'));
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
      new Promise<any>((r) => chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, r)),
    { email, password },
  );
  expect(login).toMatchObject({ ok: true });

  for (const url of urls) {
    const p = await context.newPage();
    await p.goto(url);
  }

  const manager = await context.newPage();
  const pageErrors: string[] = [];
  manager.on('pageerror', (e) => pageErrors.push(e.message));
  await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
  await manager.waitForSelector('.manager', { timeout: 20_000 });
  return { context, profileDir, manager, pageErrors };
}

test('closing duplicate tabs offers Undo and reopens them', async () => {
  test.setTimeout(240_000);
  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const dupUrl = 'https://example.com/round-b-dup-live';
  const { email, password } = await seed(`undo_dup_${uid}@test.com`, 'Undo dupes', [
    { title: 'Dup seed', url: dupUrl },
  ]);

  const { context, profileDir, manager, pageErrors } = await openWithTabs(email, password, [
    dupUrl,
    dupUrl,
  ]);
  try {
    await expect(manager.locator('h1')).toHaveText('Undo dupes', { timeout: 15_000 });
    await manager.getByRole('button', { name: /bảo trì/i }).click();
    await expect(manager.locator('.maintenance-live .maintenance-cluster-url')).toHaveText(
      dupUrl,
      { timeout: 30_000 },
    );

    await manager.locator('.maintenance-live .maintenance-cluster button').click();
    await expect
      .poll(
        () => manager.evaluate((url) => chrome.tabs.query({ url }).then((ts) => ts.length), dupUrl),
        { timeout: 20_000 },
      )
      .toBe(1);

    const undo = manager.locator('.toast-action');
    await expect(undo).toHaveText(translate('vi', 'history.undo'), { timeout: 15_000 });
    await undo.click();

    await expect
      .poll(
        () => manager.evaluate((url) => chrome.tabs.query({ url }).then((ts) => ts.length), dupUrl),
        { timeout: 20_000 },
      )
      .toBe(2);

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test('auto-archiving a stale tab offers Undo and ungroups it', async () => {
  test.setTimeout(240_000);
  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const staleUrl = 'https://example.com/round-b-stale-live';
  const { email, password } = await seed(`undo_stale_${uid}@test.com`, 'Undo stale', [
    { title: 'Stale live', url: staleUrl },
  ]);

  const { context, profileDir, manager, pageErrors } = await openWithTabs(email, password, [staleUrl]);
  try {
    await expect(manager.locator('h1')).toHaveText('Undo stale', { timeout: 15_000 });

    // The mount sweep archived the live copy into a Chrome group titled 'Archived'.
    await expect
      .poll(
        () =>
          manager.evaluate(async (url) => {
            const [t] = await chrome.tabs.query({ url });
            return t ? (t.groupId ?? -2) : -2;
          }, staleUrl),
        { timeout: 30_000 },
      )
      .toBeGreaterThan(-1);

    const undo = manager.locator('.toast-action');
    await expect(undo).toHaveText(translate('vi', 'history.undo'), { timeout: 15_000 });
    await undo.click();

    // The undo ungroups; it must NOT write sessionTouchedAt, or the refetch sweep would
    // immediately re-archive the copy this just released (Spec correction 2).
    await expect
      .poll(
        () =>
          manager.evaluate(async (url) => {
            const [t] = await chrome.tabs.query({ url });
            return t ? (t.groupId ?? -2) : -2;
          }, staleUrl),
        { timeout: 15_000 },
      )
      .toBe(-1);

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Build and run the e2e**

Run: `npm run build`
Then: `npx playwright test e2e/undo.spec.ts`
Expected: the two original tests + the two new tests pass. If the backend container is stale, rebuild it first: `docker compose up -d --build backend` (extension e2e talks to it).

- [ ] **Step 3: Commit**

```bash
git add extension/e2e/undo.spec.ts
git commit -m "test(extension): e2e for client-side undo of dedupe and auto-archive"
```

---

### Task 13: documentation

**Files:**
- Modify: `AGENTS.md` (root `History of ...` section)
- Modify: `docs/decisions.md`
- Modify: `docs/superpowers/plans/2026-10-01-feature-roadmap.md`

**Interfaces:**
- Consumes: nothing.

- [ ] **Step 1: Add the round B decisions to `docs/decisions.md`**

Append a `P5c` block (one row per decision, each with a reason), covering: D1 one slot / last action wins; P5c-D2 `restore` covers `RESTORE` + `RESTORE_TABS`; P5c-D3 toast per trigger surface (manager listener only for `stale-archive`); P5c-D4 auto-archive writes the slot only when it grouped ≥1 tab; P5c-D5 the inverse is `tabs.ungroup`; P5c-D6 no redo/history for client actions; **plus the two corrections in this plan** (shared `shared/clientUndoToast.ts` helper; `CLIENT_UNDO` skips `sessionTouchedAt` for `stale-archive` so the sweep cannot re-archive). Number the two findings as their own rows so the reason is on the record.

- [ ] **Step 2: Add the History block to the root `AGENTS.md`**

Add a `History of the 2026-10-08 P5 Phase 2 round B undo-UI round` block after the round A block, recording: the one-slot design, the five write sites, the four toast surfaces, the two spec corrections above, the final test counts, and `git diff` empty over `backend/` and `ai-service/`. Then update Owed item `0e` to mark round B complete.

- [ ] **Step 3: Update the roadmap P5 section**

In `docs/superpowers/plans/2026-10-01-feature-roadmap.md`, mark P5 Phase 2 complete (rounds A and B), leaving the deferred items (client-side redo/history, `GROUP_DELETE`/`SESSION_DELETE` undo) explicitly out of scope.

- [ ] **Step 2: Final full verification**

From `extension/`:
```bash
npx jest
npx tsc --noEmit
npm run build
npx playwright test
```
From the repo root:
```bash
node scripts/check-english.mjs
node scripts/check-english.test.mjs
```
Expected: jest all green, tsc 0 errors, build OK, Playwright all green, guard clean, self-test all rules pass. Confirm `git diff --stat HEAD -- backend ai-service` is empty.

- [ ] **Step 3: Commit**

```bash
git add AGENTS.md docs/decisions.md docs/superpowers/plans/2026-10-01-feature-roadmap.md
git commit -m "docs: record the round B client-side undo round"
```

---

## Self-review

**Spec coverage:** P5c-D1 (Task 1 slot + Task 3 handler), D2 (Task 4), D3 (Task 10 listener scope; Tasks 8/9/11 surfaces), D4 (Task 6), D5 (Tasks 2 + 3 + 6), D6 (no redo/history anywhere). Contract types (Task 1), storage (Task 1), protocol (Task 3), engine (Task 2), catalog (Task 7), UI (Tasks 8–11), error handling (Tasks 2/3/8), testing list (Tasks 1–12). Two spec corrections documented above and pinned by tests (Task 3, Task 6, Task 12).

**Placeholder scan:** none — every step shows the code and the command.

**Type consistency:** `ClientUndoRecord`, `ChromeUndoAdapter`, `applyClientUndo`, `showClientUndoToast`, `ClientUndoSend`, `getClientUndo`/`setClientUndo`, `executeArchivePlan`'s `{ failed, archivedIds }` return are used consistently across tasks.

**Review Focus:** each of the five items is pinned — (1) Task 4 `RESTORE_TABS` id capture, (2) Task 6 second-sweep test, (3) Tasks 2/3/8 thrown-inverse tests, (4) Task 3 `stale-archive` session-touch test + Task 12 e2e, (5) Tasks 2/5/11 reopen tests.

# Load suspend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make loading a large session gentle: create tabs in the background, cap how many load at once, and sleep (discard) every tab after the first ten until the user clicks it.

**Architecture:** The restore engine learns an optional suspend policy (`enabled`, `warmTabs`). Per 10-tab chunk it creates the tabs, waits for each url to commit, groups the chunk (existing code), then discards the ids at or past `warmTabs` through two new adapter methods (`waitForCommit`, `discard`). The background wires those to `chrome.tabs.get` / `chrome.tabs.discard`, always creates with `active: false`, and passes the new `suspendBackgroundTabs` setting. No backend work.

**Tech Stack:** TypeScript, Chrome MV3 extension, jest + ts-jest, React manager panel, Playwright (cannot pin discard - see spec LS6).

**Spec:** `docs/superpowers/specs/2026-10-24-load-suspend-design.md`

## Global Constraints

- Chat replies in Vietnamese; every piece of repo content (code, comments, test names, docs, commit messages) in English.
- No new dependency, no new message type, no backend or ai-service change.
- `chrome.tabs.create` in the bulk path is always `active: false`; `RESTORE_TABS` is untouched.
- Discard only after the url committed and only for flat index `>= 10`; failures never abort a load.
- Run `node scripts/check-english.mjs` from the repo root before reporting done.
- Every pin is proved by mutation: break the line, watch the named test fail, restore, re-run green.

## Review Focus

1. A tab discarded before its url commits comes back with an empty `url`/`title` and corrupts capture, cleanup and undo-by-url (pinned by "a tab that never commits is not discarded").
2. `chrome.tabs.discard` changes the tab id, so a discard that runs before `groupTabs` would group stale ids (pinned by the call-order assertion in "groups before it discards").
3. A group that spans several chunks must be discarded as a whole at its group boundary, not per chunk (pinned by the 15-tab group case).
4. `suspendBackgroundTabs: false` must be exactly the old behaviour: no wait, no discard (pinned by "disabled never waits or discards").
5. A slow site must not wedge the load: `waitForCommit` is bounded per tab and a rejection from `discard` is swallowed (pinned by the timeout and rejection tests).

---

### Task 1: Suspend policy in the restore engine

**Files:**
- Modify: `extension/src/shared/engine/restore.ts`
- Test: `extension/src/shared/engine/restore.test.ts`

**Interfaces:**
- Consumes: existing `RestoreCursor`, `RestoreGroupPlan`, `CHROME_GROUP_COLORS`.
- Produces:
  - `RestoreAdapter` gains `waitForCommit(tabId: number, timeoutMs: number): Promise<boolean>` and `discard(tabId: number): Promise<void>`.
  - `executeRestore(adapter, start, opts)` where `opts.suspend?: { enabled: boolean; warmTabs?: number }`.
  - Exported `WARM_TABS = 10` and `COMMIT_TIMEOUT_MS = 8000`.

- [ ] **Step 1: Update the fake adapter and write the failing tests**

In `extension/src/shared/engine/restore.test.ts`, replace `mkAdapter` with a version that logs events and can fail a commit or a discard:

```ts
const mkAdapter = (opts: { neverCommit?: number[]; discardThrows?: number[] } = {}) => {
  const created: number[] = [];
  const groupCalls: { tabIds: number[]; title: string; color: string }[] = [];
  const discardCalls: number[] = [];
  const waitCalls: number[] = [];
  const events: string[] = [];
  let tabId = 100;
  return {
    created,
    groupCalls,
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
        events.push('group');
        groupCalls.push({ tabIds, title: '', color: '' });
        return chromeGroupId ?? 'chromeGroup1';
      },
      updateGroup: async (_chromeGroupId: string, o: { title: string; color: string }) => {
        const last = groupCalls[groupCalls.length - 1];
        if (last) {
          last.title = o.title;
          last.color = o.color;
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
```

Then append these tests at the end of the file:

```ts
const urls = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `https://${prefix}${i}.com`);

test('suspend keeps the first ten tabs live and discards the rest after grouping', async () => {
  const { adapter, discardCalls, waitCalls, events } = mkAdapter();
  const list = urls('x', 25);
  const final = await executeRestore(adapter, cursorOf(list), {
    suspend: { enabled: true },
  });
  expect(final.status).toBe('done');
  expect(waitCalls).toHaveLength(25);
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

test('a group spanning several chunks is discarded once, at its group boundary', async () => {
  const { adapter, discardCalls, groupCalls } = mkAdapter();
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
  expect(groupCalls.map((g) => g.tabIds)).toEqual([
    [100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114],
    [115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129],
  ]);
  expect(discardCalls).toEqual([
    110, 111, 112, 113, 114,
    125, 126, 127, 128, 129,
  ]);
});

test('flat style discards past the first ten and creates no groups', async () => {
  const { adapter, discardCalls, groupCalls } = mkAdapter();
  const flat: RestoreCursor = { ...cursorOf(urls('x', 12)), style: 'flat' };
  await executeRestore(adapter, flat, { suspend: { enabled: true } });
  expect(groupCalls).toHaveLength(0);
  expect(discardCalls).toEqual([110, 111]);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run (from `extension/`): `npx jest src/shared/engine/restore.test.ts`

Expected: FAIL - `waitForCommit` / `discard` are missing from the adapter type and `suspend` is not an option (ts-jest reports the type errors, or the new tests get zero discard calls).

- [ ] **Step 3: Implement the policy**

In `restore.ts`, extend the interface and add the constants:

```ts
export interface RestoreAdapter {
  createTab(opts: { windowId: number; url: string }): Promise<number>;
  groupTabs(tabIds: number[], chromeGroupId?: string): Promise<string>;
  updateGroup(chromeGroupId: string, opts: { title: string; color: string }): Promise<void>;
  /** True once the tab has a committed url; false when it times out or disappears. */
  waitForCommit(tabId: number, timeoutMs: number): Promise<boolean>;
  discard(tabId: number): Promise<void>;
}

const CHUNK = 10;
export const WARM_TABS = 10;
export const COMMIT_TIMEOUT_MS = 8000;
```

Change `executeRestore`'s signature and body:

```ts
export async function executeRestore(
  adapter: RestoreAdapter,
  start: RestoreCursor,
  opts: {
    shouldCancel?: () => boolean | Promise<boolean>;
    onProgress?: (c: RestoreCursor) => void;
    suspend?: { enabled: boolean; warmTabs?: number };
  },
): Promise<RestoreCursor> {
  let cursor: RestoreCursor = { ...start, status: 'running' };
  const flat = cursor.style === 'flat';
  const suspending = opts.suspend?.enabled === true;
  const warmTabs = opts.suspend?.warmTabs ?? WARM_TABS;
```

`pendingIds` becomes typed entries so the flush knows each tab's flat index and readiness:

```ts
  let pending: { id: number; index: number; ready: boolean }[] = [];

  const discardTab = async (id: number) => {
    try {
      await adapter.discard(id);
    } catch {
      // A tab that cannot be discarded stays live; the load itself must not fail.
    }
  };

  const flushGroup = async (gi: number) => {
    if (flat || pending.length === 0) return;
    const g = cursor.groups[gi];
    const chromeGroupId = await adapter.groupTabs(pending.map((p) => p.id));
    await adapter.updateGroup(chromeGroupId, {
      title: g.name,
      color: CHROME_GROUP_COLORS[g.colorIndex],
    });
    if (suspending) {
      for (const p of pending) if (p.ready && p.index >= warmTabs) await discardTab(p.id);
    }
    pending = [];
  };
```

Inside the loop, replace the chunk creation block with:

```ts
    const chunk: { tab: (typeof allTabs)[number]; index: number }[] = [];
    for (let k = 0; k < CHUNK && i < allTabs.length && allTabs[i].groupIndex === gi; k++, i++) {
      chunk.push({ tab: allTabs[i], index: i });
    }
    if (chunk.length === 0) break;
    const created: { id: number; index: number; ready: boolean }[] = [];
    for (const { tab, index } of chunk) {
      const id = await adapter.createTab({ windowId: cursor.windowId, url: tab.url });
      const entry = { id, index, ready: false };
      created.push(entry);
      if (!flat) pending.push(entry);
    }
    if (suspending) {
      await Promise.all(
        created.map(async (e) => {
          e.ready = await adapter.waitForCommit(e.id, COMMIT_TIMEOUT_MS).catch(() => false);
        }),
      );
      if (flat) {
        for (const e of created) if (e.ready && e.index >= warmTabs) await discardTab(e.id);
      }
    }
    cursor = { ...cursor, tabCursor: i };
    opts.onProgress?.(cursor);
```

The rest of the loop (cancel check, group boundary flush, final flush) is unchanged. `pendingIds` no longer exists anywhere.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx jest src/shared/engine/restore.test.ts`
Expected: PASS (all previous tests plus the six new ones).

- [ ] **Step 5: Mutation check**

Temporarily change `p.ready && p.index >= warmTabs` to `p.index >= warmTabs`, run the file: "a tab that never commits is not discarded" must fail. Restore and re-run green. Also temporarily change `suspending` to `false`: "suspend keeps the first ten..." must fail.

- [ ] **Step 6: Commit**

```
git add extension/src/shared/engine/restore.ts extension/src/shared/engine/restore.test.ts
git commit -m "feat(extension): suspend tabs after the warm set during restore"
```

---

### Task 2: The `suspendBackgroundTabs` setting

**Files:**
- Modify: `extension/src/shared/types.ts`, `extension/src/shared/storage.ts`, `extension/src/manager/SettingsPanel.tsx`, `extension/src/shared/i18n/messages.ts`
- Test: `extension/src/shared/storage.test.ts`, `extension/src/manager/SettingsPanel.test.tsx`

**Interfaces:**
- Produces: `Settings.suspendBackgroundTabs: boolean` (default `true`); catalog key `settings.suspendTabs`.
- Consumed by Task 3 (`settings.suspendBackgroundTabs`).

- [ ] **Step 1: Write the failing tests**

In `extension/src/shared/storage.test.ts`, next to the `autoArchiveStale` default pin (line ~55):

```ts
  expect(DEFAULT_SETTINGS.suspendBackgroundTabs).toBe(true);
```

In `extension/src/manager/SettingsPanel.test.tsx`, add the field to the `settings` fixture (`suspendBackgroundTabs: true as const`) and append:

```tsx
test('unchecking the suspend toggle dispatches SET_SETTING with suspendBackgroundTabs false', () => {
  render(<SettingsPanel settings={settings} />);
  const box = screen.getByRole('checkbox', { name: /suspend|ng\u1EE7 \u0111\u00F4ng/i });
  expect(box).toBeChecked();
  fireEvent.click(box);
  expect(managerService.send).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'SET_SETTING',
      key: 'suspendBackgroundTabs',
      value: false,
    }),
  );
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx jest src/shared/storage.test.ts src/manager/SettingsPanel.test.tsx`
Expected: FAIL - the property does not exist (ts-jest error) and the checkbox is not found.

- [ ] **Step 3: Implement the field, default, copy and control**

`types.ts` inside `Settings`:

```ts
  /** Put tabs after the first ten to sleep while a session loads (LS2). Default on. */
  suspendBackgroundTabs: boolean;
```

`storage.ts` in `DEFAULT_SETTINGS`:

```ts
  suspendBackgroundTabs: true,
```

`messages.ts`, in the `en` block next to `settings.autoArchive`:

```ts
  'settings.suspendTabs': 'Sleep background tabs when loading a session',
```

and in the `vi` block:

```ts
  'settings.suspendTabs': 'Ng\u1EE7 \u0111\u00F4ng tab n\u1EC1n khi m\u1EDF phi\u00EAn',
```

`SettingsPanel.tsx`, after the `autoArchiveStale` label and before `</form>`:

```tsx
      <label>
        {t('settings.suspendTabs')}
        <input
          type="checkbox"
          aria-label={t('settings.suspendTabs')}
          checked={settings.suspendBackgroundTabs}
          onChange={(e) => dispatch('suspendBackgroundTabs', e.target.checked)}
        />
      </label>
```

- [ ] **Step 4: Run to verify they pass**

Run: `npx jest src/shared/storage.test.ts src/manager/SettingsPanel.test.tsx src/shared/i18n/catalogParity.test.ts`
Expected: PASS (the parity test proves both catalogs carry the key).

- [ ] **Step 5: Commit**

```
git add extension/src/shared/types.ts extension/src/shared/storage.ts extension/src/manager/SettingsPanel.tsx extension/src/shared/i18n/messages.ts extension/src/shared/storage.test.ts extension/src/manager/SettingsPanel.test.tsx
git commit -m "feat(extension): add the suspendBackgroundTabs setting"
```

---

### Task 3: Wire the background adapter

**Files:**
- Modify: `extension/src/background/handlers.ts` (adapter near line 65; `LOAD_SESSION` `executeRestore` near 693; the local `restoreWithIds` adapter near 777 and its two calls at 801/840)
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `RestoreAdapter.waitForCommit` / `discard` (Task 1), `settings.suspendBackgroundTabs` (Task 2).
- Produces: real `waitForCommit` (poll `chrome.tabs.get` every 200 ms until `url` is set or the deadline passes) and `discard` (`chrome.tabs.discard`); `createTab` sends `active: false`.

- [ ] **Step 1: Write the failing tests**

Append to `handlers.test.ts` (it already has `sessionWithTabs` and the storage mock; keep the shape of the existing RESTORE tests):

```ts
test('RESTORE creates tabs in the background', async () => {
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(['a']));
  (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 1 });
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 100 });
  await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'all' });
  expect(chrome.tabs.create).toHaveBeenCalledWith({ windowId: 1, url: 'https://a.com', active: false });
});

test('RESTORE discards past the warm set when the setting is on', async () => {
  const urls = Array.from({ length: 12 }, (_, i) => `https://s${i}.com`);
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(urls));
  (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 1 });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  let id = 100;
  (chrome.tabs.create as jest.Mock).mockClear().mockImplementation(async () => ({ id: id++ }));
  (chrome.tabs.get as any) = jest.fn(async (tabId: number) => ({ id: tabId, url: 'https://x' }));
  (chrome.tabs as any).discard = jest.fn().mockResolvedValue(undefined);
  await chrome.storage.sync.set({ settings: { suspendBackgroundTabs: true } });
  await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'all' });
  expect((chrome.tabs as any).discard).toHaveBeenCalledTimes(2);
  expect((chrome.tabs as any).discard).toHaveBeenNthCalledWith(1, 110);
  expect((chrome.tabs as any).discard).toHaveBeenNthCalledWith(2, 111);
});

test('RESTORE discards nothing when the setting is off', async () => {
  const urls = Array.from({ length: 12 }, (_, i) => `https://s${i}.com`);
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.getSession as jest.Mock).mockResolvedValue(sessionWithTabs(urls));
  (chrome.windows as any).get = jest.fn().mockResolvedValue({ id: 1 });
  (chrome.tabs.query as jest.Mock).mockResolvedValue([]);
  (chrome.tabs.create as jest.Mock).mockClear().mockResolvedValue({ id: 100 });
  (chrome.tabs as any).discard = jest.fn().mockResolvedValue(undefined);
  await chrome.storage.sync.set({ settings: { suspendBackgroundTabs: false } });
  await handleMessage({ type: 'RESTORE', sessionId: 's1', mode: 'all' });
  expect((chrome.tabs as any).discard).not.toHaveBeenCalled();
});
```

Note: the storage mocks in this file must not overwrite `settings` between these tests - `chrome.storage.sync.set` here matches how `SET_SETTING` tests seed settings; reset it in the test that turns it off if a previous test left it on (each test writes the value it needs).

- [ ] **Step 2: Run to verify they fail**

Run: `npx jest src/background/handlers.test.ts`
Expected: FAIL - `active: false` missing, `chrome.tabs.discard` never called.

- [ ] **Step 3: Implement the adapter and the wiring**

In `handlers.ts`, above `restorationAdapter`:

```ts
const COMMIT_POLL_MS = 200;

const waitForCommit = async (tabId: number, timeoutMs: number): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.url) return true;
    } catch {
      return false;
    }
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, COMMIT_POLL_MS));
  }
};

const discardTab = async (tabId: number): Promise<void> => {
  await chrome.tabs.discard(tabId);
};
```

`restorationAdapter`:

```ts
const restorationAdapter: RestoreAdapter = {
  createTab: async ({ windowId, url }) => {
    const tab = await chrome.tabs.create({ windowId, url, active: false });
    return tab.id ?? -1;
  },
  groupTabs: async (tabIds, chromeGroupId) => { /* unchanged */ },
  updateGroup: async (chromeGroupId, opts) => { /* unchanged */ },
  waitForCommit,
  discard: discardTab,
};
```

The local `restoreWithIds` object (line ~777) gains the same two lines (`waitForCommit`, `discard: discardTab`).

Pass the setting at all three `executeRestore` calls:

```ts
            suspend: { enabled: settings.suspendBackgroundTabs },
```

(`LOAD_SESSION` already has `const settings = await getSettings()` at line ~587; `RESTORE` has it at ~773.)

- [ ] **Step 4: Update the existing call-shape assertions**

The two full-object assertions that now see `active: false` (lines ~239 and ~270) become:

```ts
  expect(chrome.tabs.create).toHaveBeenCalledWith({ windowId: 1, url: 'https://a.com', active: false });
```

Leave `RESTORE_TABS`'s `{ url: 'https://r1.com' }` assertion untouched (that path is unchanged, spec non-goal).

- [ ] **Step 5: Run to verify they pass**

Run: `npx jest src/background/handlers.test.ts`
Expected: PASS. Then `npx tsc --noEmit` -> 0 errors.

- [ ] **Step 6: Mutation check**

Comment out `active: false`: "RESTORE creates tabs in the background" fails. Feed `enabled: false` always: "RESTORE discards past the warm set" fails. Restore both and re-run.

- [ ] **Step 7: Commit**

```
git add extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): create load tabs inactive and discard the cold ones"
```

---

### Task 4: Docs, decisions and the full gate

**Files:**
- Modify: `docs/decisions.md` (new `## LS` section), `AGENTS.md` (History block + "most recent round" note in Owed)
- No code changes.

- [ ] **Step 1: Record the decisions**

Add to `docs/decisions.md`:

```
## LS - Load suspend (2026-10-24)

| id | decision | why |
|---|---|---|
| LS1 | `active: false` on every load tab | the Tabs API defaults `active` to true, so a load stole focus once per tab |
| LS2 | `suspendBackgroundTabs`, default on | escape hatch for a site that misbehaves under discard |
| LS3 | discard only after the url commits, indices >= 10 | discard before commit leaves url/title empty (measured on Edge 156) |
| LS4 | create -> wait -> group -> discard per 10-tab chunk | discard replaces the tab id, so grouping must finish first |
| LS5 | failures are silent, the load never blocks | a timeout or a rejected discard just leaves the tab live |
| LS6 | no e2e pin for discard | Playwright's bundled Chromium exits the browser on discard (reproduced 3 ways) |
```

- [ ] **Step 2: Write the History block**

Append to `AGENTS.md` a `History of the 2026-10-24 load-suspend round` block with: skills used, what shipped, the measured facts from the spec, the mutation proofs actually run, the manual Chrome check result (what was observed, in plain words), and the final counts read from output.

- [ ] **Step 3: Run the whole gate**

From `extension/`:
- `npx jest` (expect the new total: 681 + 6 engine + 1 panel + 3 handler = 691; read the real number)
- `npx tsc --noEmit` -> 0
- `npm run build` -> OK
- `npx playwright test` -> 24/24 (no new spec, spec LS6)

From the repo root:
- `node scripts/check-english.mjs`
- `node scripts/check-english.test.mjs`

Backend and `ai-service/` are untouched: `git diff --stat <round base> HEAD -- backend ai-service` must be empty.

- [ ] **Step 4: Manual check in the user's Chrome**

Load a session with more than 10 tabs; confirm every tab appears, the first ten run, the rest show as discarded (`chrome://discards`), clicking one reloads it, group titles/colours and order survived. Record the result in the History block.

- [ ] **Step 5: Commit**

```
git add docs/decisions.md AGENTS.md
git commit -m "docs: record the load-suspend round"
```

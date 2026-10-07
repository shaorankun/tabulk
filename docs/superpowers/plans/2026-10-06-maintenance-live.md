# Plan: Maintenance goes live - open duplicates + auto-archive stale tabs

**Spec:** docs/superpowers/specs/2026-10-06-maintenance-live-design.md (decisions M1-M7)
**Date:** 2026-10-06
**Status:** spec approved by the user 2026-10-06; this plan is the execution contract.

Two features, both piggybacked on the existing sweep (M1): the maintenance panel reports the
tabs that are **open right now** with the same exact URL (live duplicates), and stale tabs whose
live copy sits in **no Chrome group** are moved into a real Chrome group titled `Archived` (M2).

## Global constraints

- TDD per task: write the failing tests first, run them to see them fail (RED), implement, run
  them green (GREEN), then prove the critical pin by mutation (revert the fix, watch the test
  fail, restore it). Only then the full chain and the commit.
- Commands run from `extension/` unless a step says otherwise. Full chain per task:
  `npx jest`, `npx tsc --noEmit`, `node ../scripts/check-english.mjs` (the guard, from
  `extension/`). `npm run build` + Playwright only in Tasks 8-9 (build first, always).
- The guard scans **docs fully** - this plan, the spec and AGENTS.md must stay ASCII. The
  Vietnamese catalog values below are written as `\u` escapes: **paste them as-is**, they are
  valid TypeScript and evaluate to the real Vietnamese strings (decoding them is optional and
  equally correct; `messages.ts` and test bodies are exempt from the guard either way).
- Commit only the files the task touched, with the exact message given. English commit
  messages, Conventional Commits. Never `git add -A` (the 4 root zips are gitignored on purpose).
- No backend, no ai-service change: before the last commit,
  `git diff --stat -- backend ai-service` must be empty.
- `Settings` gains a **required** field, so every typed `Settings` fixture must learn it; the
  compiler names the offenders (`npx tsc --noEmit` is the finder, do not grep by hand).
- The two pre-existing typed `MaintenanceReport` literals (manager/App.tsx fallback,
  MaintenancePanel.test `base`) must gain `liveDuplicates: []` in Task 1, or everything else
  fails to compile.

## Review Focus (read these first when reviewing the branch)

1. **The archive stage must not fail GET_SESSION and must not leave an untitled group.** Every
   Chrome call in it is caught; a failed title write ungroups the copies it just grouped.
   Pinned by the Task 6 tests D + the Task 5 query-failure test.
2. **A stale tab the user grouped themselves is never moved.** Unknown group titles fail safe
   to "listed". Pinned by the Task 2 truth table and Task 6 tests B/C.
3. **An old stored report without `liveDuplicates` must not crash the panel.** Pinned by the
   Task 7 cast test; the pre-existing `e2e/maintenance.spec.ts` also plants one (line 147) and
   must stay green.
4. **TAB_CLOSE_DUPES never closes the keeper** - an active copy survives even with an older
   `lastAccessed` (M3). Pinned by the Task 4 test 1.
5. **`autoArchiveStale: false` means zero mutating Chrome calls** - no `tabs.group`,
   no `tabGroups.get`. Pinned by the Task 6 test E.

## File structure

Created:

- `extension/e2e/archive.spec.ts` (Task 8)
- `docs/superpowers/plans/2026-10-06-maintenance-live.md` (this file)

Modified:

- `extension/src/shared/engine/maintenance.ts` + `maintenance.test.ts` (Tasks 1-2)
- `extension/src/shared/types.ts`, `shared/storage.ts` + `storage.test.ts`,
  `shared/i18n/messages.ts`, `manager/SettingsPanel.tsx` + `SettingsPanel.test.tsx` (Task 3)
- `extension/src/shared/protocol.ts`, `background/handlers.ts` + `handlers.test.ts` (Tasks 4-6)
- `extension/src/manager/MaintenancePanel.tsx` + `MaintenancePanel.test.tsx`,
  `extension/src/styles.css` (Task 7)
- `extension/src/manager/App.tsx` (Task 1, the fallback literal only)
- `AGENTS.md` (Task 9, History block)

---

## Task 1 - Cluster live tabs by exact URL (engine only)

**Commit:** `feat(extension): cluster live tabs by exact URL (LiveTab, pickKeeper)`
**Files:** `shared/engine/maintenance.ts`, `shared/engine/maintenance.test.ts`,
`manager/App.tsx`, `manager/MaintenancePanel.test.tsx`

### RED

Append to `maintenance.test.ts` (keep the existing import on line 1; add the two new lines):

```ts
import {
  runMaintenance, clusterLiveDuplicates, toLiveTab, pickKeeper,
} from './maintenance';
import type { LiveTab } from './maintenance';
```

Append these helpers + describes at the end of the file (the existing `tab`/`group`/`DAY`
helpers stay untouched):

```ts
const live = (id: number, url: string, over: Partial<LiveTab> = {}): LiveTab => ({
  id, url, title: `Tab ${id}`, active: false, lastAccessed: 1,
  groupId: -1, windowId: 1, ...over,
});

describe('clusterLiveDuplicates', () => {
  it('clusters exact-url copies and keeps the active one even when it is older (M3)', () => {
    const out = clusterLiveDuplicates([
      live(1, 'https://same.com', { active: false, lastAccessed: 999 }),
      live(2, 'https://same.com', { active: true, lastAccessed: 1 }),
      live(3, 'https://other.com'),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].keep.id).toBe(2);
    expect(out[0].close.map((t) => t.id)).toEqual([1]);
    expect(out[0].url).toBe('https://same.com');
  });

  it('with no active copy, keeps the highest lastAccessed; ties go to the first (M3)', () => {
    const out = clusterLiveDuplicates([
      live(1, 'https://same.com', { lastAccessed: 5 }),
      live(2, 'https://same.com', { lastAccessed: 5 }),
      live(3, 'https://same.com', { lastAccessed: 9 }),
    ]);
    expect(out[0].keep.id).toBe(3);
    const tied = clusterLiveDuplicates([
      live(1, 'https://t.com', { lastAccessed: 5 }),
      live(2, 'https://t.com', { lastAccessed: 5 }),
    ]);
    expect(tied[0].keep.id).toBe(1);
  });

  it('does not filter URLs: two chrome://newtab/ copies cluster like any other (M5)', () => {
    const out = clusterLiveDuplicates([
      live(1, 'chrome://newtab/'),
      live(2, 'chrome://newtab/'),
    ]);
    expect(out).toHaveLength(1);
  });

  it('drops singletons and tabs without a url, preserving first-appearance order', () => {
    const out = clusterLiveDuplicates([
      live(1, 'https://b.com'),
      live(2, 'https://a.com'), live(3, 'https://a.com'),
      live(4, 'https://b.com'), live(5, ''),
    ]);
    expect(out.map((c) => c.url)).toEqual(['https://a.com', 'https://b.com']);
  });
});

describe('toLiveTab', () => {
  it('returns null without an id or without a url', () => {
    expect(toLiveTab({ url: 'https://a.com' })).toBeNull();
    expect(toLiveTab({ id: 1 })).toBeNull();
  });

  it('defaults groupId to the ungrouped sentinel and keeps the chrome fields (M2)', () => {
    const t = toLiveTab({
      id: 7, url: 'https://a.com', title: 'A', active: true, lastAccessed: 42, windowId: 3,
    });
    expect(t).toEqual({
      id: 7, url: 'https://a.com', title: 'A', active: true, lastAccessed: 42,
      groupId: -1, windowId: 3,
    });
  });
});

describe('pickKeeper', () => {
  it('prefers active, then lastAccessed, then input order', () => {
    const a = live(1, 'u', { active: false, lastAccessed: 100 });
    const b = live(2, 'u', { active: true, lastAccessed: 1 });
    expect(pickKeeper([a, b]).id).toBe(2);
    expect(pickKeeper([a]).id).toBe(1);
  });
});
```

And inside the existing `describe('runMaintenance')` (append one `it` before its closing `});`):

```ts
  it('reports no live duplicates at the row level (the sweep fills them in)', () => {
    const report = runMaintenance([group([tab('1', 'https://a.com')])], 30);
    expect(report.liveDuplicates).toEqual([]);
  });
```

Run:

```
npx tsc --noEmit        -> RED: module has no exported member 'clusterLiveDuplicates' etc.
npx jest src/shared/engine/maintenance.test.ts -> RED
```

### GREEN

Append to `maintenance.ts` (after the existing `MaintenanceReport` interface and helpers; the
`TAB_GROUP_ID_NONE` constant goes right after the imports so everything below can use it):

```ts
export const TAB_GROUP_ID_NONE = -1;

export interface LiveTab {
  id: number;
  url: string;
  title: string;
  active: boolean;
  lastAccessed?: number;
  groupId: number;
  windowId: number;
}

/** chrome.tabs.Tab-shaped input: this engine never imports chrome itself. */
interface RawTab {
  id?: number;
  url?: string;
  title?: string;
  active?: boolean;
  lastAccessed?: number;
  groupId?: number;
  windowId?: number;
}

export function toLiveTab(raw: RawTab): LiveTab | null {
  if (typeof raw.id !== 'number' || !raw.url) return null;
  return {
    id: raw.id,
    url: raw.url,
    title: raw.title ?? raw.url,
    active: raw.active ?? false,
    lastAccessed: raw.lastAccessed,
    groupId: raw.groupId ?? TAB_GROUP_ID_NONE,
    windowId: raw.windowId ?? -1,
  };
}

/** M3: active first (a click must never close the tab the user is looking at), then
 * lastAccessed; ties fall to the first copy in input order. */
export function pickKeeper(copies: LiveTab[]): LiveTab {
  let best = copies[0];
  for (const c of copies.slice(1)) {
    if (c.active !== best.active) {
      if (c.active) best = c;
      continue;
    }
    if ((c.lastAccessed ?? 0) > (best.lastAccessed ?? 0)) best = c;
  }
  return best;
}

export interface LiveDuplicateCluster {
  url: string;
  keep: LiveTab;
  close: LiveTab[];
}

/** Exact raw URL, no filtering (M5); Map order = first appearance in the window. */
export function clusterLiveDuplicates(live: LiveTab[]): LiveDuplicateCluster[] {
  const byUrl = new Map<string, LiveTab[]>();
  for (const tab of live) {
    if (!tab.url) continue;
    const bucket = byUrl.get(tab.url);
    if (bucket) bucket.push(tab);
    else byUrl.set(tab.url, [tab]);
  }
  const out: LiveDuplicateCluster[] = [];
  for (const [url, tabs] of byUrl) {
    if (tabs.length < 2) continue;
    const keep = pickKeeper(tabs);
    out.push({ url, keep, close: tabs.filter((t) => t.id !== keep.id) });
  }
  return out;
}
```

Then extend `MaintenanceReport` (line 13-18) and the return (line 66):

```ts
export interface MaintenanceReport {
  duplicates: DuplicateCluster[];
  staleTabs: BackendTab[];
  staleThresholdDays: number;
  generatedAt: number;
  /** Filled by the sweep from the currently open tabs; [] at the row level (M6). */
  liveDuplicates: LiveDuplicateCluster[];
}
```

```ts
  return { duplicates, staleTabs, staleThresholdDays, generatedAt: now, liveDuplicates: [] };
```

Fix the two typed literals:

- `manager/App.tsx` fallback (line 384-389): add `liveDuplicates: [],` after `generatedAt: 0,`.
- `manager/MaintenancePanel.test.tsx` `base` (line 10-15): add `liveDuplicates: [],`
  after `generatedAt: 0,`.

### Verify

```
npx jest src/shared/engine/maintenance.test.ts   -> green
npx jest                                          -> full suite green (nothing else breaks:
                                                     only those two literals exist - confirmed
                                                     by grep for generatedAt)
npx tsc --noEmit                                  -> 0 errors
node ../scripts/check-english.mjs                 -> clean
```

**Mutation:** delete the active-preferring branch inside `pickKeeper` (the four lines under
`if (c.active !== best.active)`) -> the M3 test must fail; restore.

**Commit:** `feat(extension): cluster live tabs by exact URL (LiveTab, pickKeeper)`

---

## Task 2 - Plan stale auto-archive, never touching user groups

**Commit:** `feat(extension): plan stale auto-archive, never touching user groups`
**Files:** `shared/engine/maintenance.ts`, `shared/engine/maintenance.test.ts`

### RED

Append to `maintenance.test.ts` (extend the import from Task 1 with
`planStaleArchive, ARCHIVED_GROUP_TITLE`):

```ts
describe('planStaleArchive', () => {
  const stale = [tab('r1', 'https://old.com')];
  const ungrouped = (id = 42): LiveTab =>
    live(id, 'https://old.com', { groupId: -1, windowId: 1 });

  it('lists everything when the feature is disabled (the M4 off switch)', () => {
    const plan = planStaleArchive(stale, [ungrouped()], new Map(), false);
    expect(plan.listed).toHaveLength(1);
    expect(plan.archive).toHaveLength(0);
  });

  it('lists a ghost: a stale row with no live copy stays for the manual button', () => {
    const plan = planStaleArchive(stale, [live(1, 'https://other.com')], new Map(), true);
    expect(plan.listed.map((r) => r.id)).toEqual(['r1']);
    expect(plan.archive).toHaveLength(0);
  });

  it('archives the ungrouped copy and drops the row from listed (M2)', () => {
    const plan = planStaleArchive(stale, [ungrouped()], new Map(), true);
    expect(plan.listed).toHaveLength(0);
    expect(plan.archive).toHaveLength(1);
    expect(plan.archive[0].tabs.map((t) => t.id)).toEqual([42]);
  });

  it('archives only the ungrouped copies when the url is also open in a user group (M2)', () => {
    const plan = planStaleArchive(stale, [
      ungrouped(1),
      live(2, 'https://old.com', { groupId: 5, windowId: 1 }),
    ], new Map([[5, 'Work']]), true);
    expect(plan.archive[0].tabs.map((t) => t.id)).toEqual([1]);
    expect(plan.listed).toHaveLength(0);
  });

  it('leaves a copy in a user group alone: the row stays listed (M2, Review Focus 2)', () => {
    const plan = planStaleArchive(
      stale,
      [live(2, 'https://old.com', { groupId: 5 })],
      new Map([[5, 'Work']]),
      true,
    );
    expect(plan.archive).toHaveLength(0);
    expect(plan.listed).toHaveLength(1);
  });

  it('every copy already in the Archived group counts as handled: the row leaves the list (M2)', () => {
    const plan = planStaleArchive(
      stale,
      [live(3, 'https://old.com', { groupId: 9 })],
      new Map([[9, ARCHIVED_GROUP_TITLE]]),
      true,
    );
    expect(plan.archive).toHaveLength(0);
    expect(plan.listed).toHaveLength(0);
  });

  it('an unknown group id fails safe: listed, never archived (Review Focus 2)', () => {
    const unresolved = planStaleArchive(
      stale,
      [live(4, 'https://old.com', { groupId: 7 })],
      new Map(),
      true,
    );
    expect(unresolved.archive).toHaveLength(0);
    expect(unresolved.listed).toHaveLength(1);
    const explicitlyUndefined = planStaleArchive(
      stale,
      [live(5, 'https://old.com', { groupId: 8 })],
      new Map([[8, undefined]]),
      true,
    );
    expect(explicitlyUndefined.archive).toHaveLength(0);
    expect(explicitlyUndefined.listed).toHaveLength(1);
  });

  it('empty inputs give an empty plan', () => {
    expect(planStaleArchive([], [], new Map(), true)).toEqual({ archive: [], listed: [] });
  });
});
```

Run: `npx tsc --noEmit` fails (no export), jest fails. RED confirmed.

### GREEN

Append to `maintenance.ts`:

```ts
export const ARCHIVED_GROUP_TITLE = 'Archived';

export interface ArchivePlan {
  /** Rows with at least one ungrouped live copy - the ones the sweep may move. */
  archive: { row: BackendTab; tabs: LiveTab[] }[];
  /** Rows that stay in the panel's stale list (ghost, user-grouped, or disabled). */
  listed: BackendTab[];
}

/**
 * Decide what the sweep may do with each stale row (M2). The caller resolves group titles
 * first; a title it could not resolve fails safe - the row is listed, never archived.
 * Decision order per row: disabled -> all listed; no live copy -> ghost listed; any
 * ungrouped copy -> those copies are archived and the row leaves the list; every copy in
 * a group titled Archived -> handled, the row leaves the list; otherwise -> listed.
 */
export function planStaleArchive(
  staleRows: BackendTab[],
  liveTabs: LiveTab[],
  groupTitleById: Map<number, string | undefined>,
  enabled: boolean,
): ArchivePlan {
  const archive: ArchivePlan['archive'] = [];
  const listed: BackendTab[] = [];
  if (!enabled) return { archive, listed: [...staleRows] };

  const liveByUrl = new Map<string, LiveTab[]>();
  for (const t of liveTabs) {
    const bucket = liveByUrl.get(t.url);
    if (bucket) bucket.push(t);
    else liveByUrl.set(t.url, [t]);
  }

  for (const row of staleRows) {
    const copies = liveByUrl.get(row.url) ?? [];
    if (copies.length === 0) {
      listed.push(row);
      continue;
    }
    const ungrouped = copies.filter((t) => t.groupId === TAB_GROUP_ID_NONE);
    if (ungrouped.length > 0) {
      archive.push({ row, tabs: ungrouped });
      continue;
    }
    const allArchived = copies.every(
      (t) => groupTitleById.get(t.groupId) === ARCHIVED_GROUP_TITLE,
    );
    if (allArchived) continue;
    listed.push(row);
  }
  return { archive, listed };
}
```

### Verify

```
npx jest src/shared/engine/maintenance.test.ts   -> green
npx jest && npx tsc --noEmit                     -> green / 0
node ../scripts/check-english.mjs                 -> clean
```

**Mutation:** in `planStaleArchive`, change
`copy.groupId === TAB_GROUP_ID_NONE` (inside the `ungrouped` filter) to
`copy.groupId !== TAB_GROUP_ID_NONE` -> "archives the ungrouped copy" must fail; restore.

**Commit:** `feat(extension): plan stale auto-archive, never touching user groups`

---

## Task 3 - autoArchiveStale setting, default on

**Commit:** `feat(extension): autoArchiveStale setting, default on`
**Files:** `shared/types.ts`, `shared/storage.ts`, `shared/storage.test.ts`,
`shared/i18n/messages.ts`, `manager/SettingsPanel.tsx`, `manager/SettingsPanel.test.tsx`

### RED

`manager/SettingsPanel.test.tsx`:

1. Add `autoArchiveStale: true as const,` to the `settings` literal (after
   `staleThresholdDays: 30 as const,`) - that alone is RED: the literal currently has exactly
   the `Settings` keys, so the extra property is a compile error until `Settings` gains it.
2. Append (escapes paste as-is; `/t\u1EF1 \u0111\u1ED9ng l\u01B0u tr\u1EEF tab c\u0169|auto-archive/i`
   is the dual-language query the existing tests use):

```tsx
it('renders the auto-archive checkbox bound to settings.autoArchiveStale', () => {
  const { rerender } = render(<SettingsPanel settings={settings} />);
  const byName = /t\u1EF1 \u0111\u1ED9ng l\u01B0u tr\u1EEF tab c\u0169|auto-archive/i;
  expect(screen.getByRole('checkbox', { name: byName })).toBeChecked();
  rerender(<SettingsPanel settings={{ ...settings, autoArchiveStale: false }} />);
  expect(screen.getByRole('checkbox', { name: byName })).not.toBeChecked();
});

it('toggling auto-archive dispatches SET_SETTING with a boolean', () => {
  render(<SettingsPanel settings={settings} />);
  fireEvent.click(
    screen.getByRole('checkbox', { name: /t\u1EF1 \u0111\u1ED9ng l\u01B0u tr\u1EEF tab c\u0169|auto-archive/i }),
  );
  expect(managerService.send).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'SET_SETTING', key: 'autoArchiveStale', value: false }),
  );
});
```

`shared/storage.test.ts` append:

```ts
test('autoArchiveStale defaults to on (M4)', () => {
  expect(DEFAULT_SETTINGS.autoArchiveStale).toBe(true);
});

test('a profile saved before this setting existed still gets the default on', async () => {
  await chrome.storage.sync.set({ settings: { theme: 'dark' } });
  expect((await getSettings()).autoArchiveStale).toBe(true);
});
```

Run: `npx tsc --noEmit` -> RED (excess/unknown property), `npx jest src/manager/SettingsPanel.test.tsx
src/shared/storage.test.ts` -> RED (no checkbox, no property).

### GREEN

`shared/types.ts` - inside `Settings`, after `staleThresholdDays`:

```ts
  staleThresholdDays: 7 | 14 | 30 | 60 | -1;
  /** Move stale tabs into a Chrome group 'Archived' during the sweep (M4). Default on. */
  autoArchiveStale: boolean;
```

`shared/storage.ts` - inside `DEFAULT_SETTINGS`, after `staleThresholdDays: 30,`:

```ts
  autoArchiveStale: true,
```

`shared/i18n/messages.ts` - two insertions (key lines are unique anchors):

- after the line with key `'settings.staleThreshold'` in the **en** block (line 114):
  `'settings.autoArchive': 'Auto-archive stale tabs',`
- after the line with key `'settings.staleThreshold'` in the **vi** block (line 302):
  `'settings.autoArchive': 'T\u1EF1 \u0111\u1ED9ng l\u01B0u tr\u1EEF tab c\u0169',`

Plain Vietnamese, no English gloss (L1). No `viSettingsCopy.test.ts` change: the P3 round did
not add its `staleThreshold` row either, and the vi value is pinned by the SettingsPanel
aria-label assertion above.

`manager/SettingsPanel.tsx` - insert after the stale-threshold `</label>` (line 109), still
inside the `<form>`:

```tsx
      <label>
        {t('settings.autoArchive')}
        <input
          type="checkbox"
          aria-label={t('settings.autoArchive')}
          checked={settings.autoArchiveStale}
          onChange={(e) => dispatch('autoArchiveStale', e.target.checked)}
        />
      </label>
```

No handler change: `dispatch` is already `<K extends keyof Settings>` (SettingsPanel.tsx:17).

### Verify

```
npx jest              -> green (if tsc reports another typed Settings fixture, add the field
                         there too - the compiler names the file; alarms.test.ts uses untyped
                         partials and needs nothing)
npx tsc --noEmit      -> 0 errors
node ../scripts/check-english.mjs -> clean
```

**Mutation:** set `autoArchiveStale: false` in `DEFAULT_SETTINGS` -> the storage default test
must fail; restore.

**Commit:** `feat(extension): autoArchiveStale setting, default on`

---

## Task 4 - TAB_CLOSE_DUPES keeps the keeper and closes the copies

**Commit:** `feat(extension): TAB_CLOSE_DUPES keeps the keeper and closes the copies`
**Files:** `shared/protocol.ts`, `background/handlers.ts`, `background/handlers.test.ts`

### RED

`background/handlers.test.ts` - append (beforeEach already clears mocks and stubs
`chrome.tabs.group`/`chrome.tabGroups.update`):

```ts
test('TAB_CLOSE_DUPES: keeps the active copy even when it is older, closes the rest (M3)', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 1, url: 'https://same.com', active: false, lastAccessed: 999, windowId: 1, groupId: -1 },
    { id: 2, url: 'https://same.com', active: true, lastAccessed: 1, windowId: 1, groupId: -1 },
    { id: 3, url: 'https://other.com', active: true, lastAccessed: 50, windowId: 1, groupId: -1 },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear();
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'TAB_CLOSE_DUPES', url: 'https://same.com' });
  expect(res).toEqual({ ok: true, data: { closed: 1 } });
  expect(chrome.tabs.remove).toHaveBeenCalledWith([1]);
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('TAB_CLOSE_DUPES with fewer than two copies closes nothing but still refreshes', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 1, url: 'https://same.com', active: true, lastAccessed: 1, windowId: 1, groupId: -1 },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'TAB_CLOSE_DUPES', url: 'https://same.com' });
  expect(res).toEqual({ ok: true, data: { closed: 0 } });
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('TAB_CLOSE_DUPES: tabs.remove rejecting still answers ok and still touches the session', async () => {
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 1, url: 'https://same.com', active: false, lastAccessed: 1, windowId: 1, groupId: -1 },
    { id: 2, url: 'https://same.com', active: false, lastAccessed: 2, windowId: 1, groupId: -1 },
  ]);
  (chrome.tabs.remove as jest.Mock).mockClear().mockRejectedValueOnce(new Error('gone'));
  const res = await handleMessage({ type: 'TAB_CLOSE_DUPES', url: 'https://same.com' });
  expect(res.ok).toBe(true);
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});
```

Run: `npx tsc --noEmit` -> RED ("TAB_CLOSE_DUPES" not in `UiToSw`).

### GREEN

`shared/protocol.ts` - after the `TAB_CLOSE_KEEP` member (line 26):

```ts
  | { type: 'TAB_CLOSE_KEEP'; url: string }
  // Maintenance's live-duplicate block: close every extra copy of one exact url, keep the
  // M3 keeper. Url, not id - same rationale as ACTIVATE_TAB, and TAB_CLOSE_KEEP already
  // matches live tabs by url.
  | { type: 'TAB_CLOSE_DUPES'; url: string }
```

`background/handlers.ts` - extend the maintenance import (line 9):

```ts
import {
  runMaintenance,
  toLiveTab,
  pickKeeper,
  type LiveTab,
} from '../shared/engine/maintenance';
```

Add the case directly after `TAB_CLOSE_KEEP` (after line 456):

```ts
      case 'TAB_CLOSE_DUPES': {
        const open = await chrome.tabs.query({});
        const copies = open
          .map(toLiveTab)
          .filter((t): t is LiveTab => t !== null)
          .filter((t) => t.url === msg.url);
        let closed = 0;
        if (copies.length >= 2) {
          const keeper = pickKeeper(copies);
          const toRemove = copies.filter((t) => t.id !== keeper.id).map((t) => t.id);
          closed = toRemove.length;
          try {
            await chrome.tabs.remove(toRemove);
          } catch {
            // a copy closed itself between query and remove - count what we tried, like TAB_CLOSE_KEEP
          }
        }
        // Same refresh chain TAB_DELETE uses: the App listener sees sessionTouchedAt and
        // refetches, which reruns the sweep and drops this cluster from the open panel.
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true, data: { closed } };
      }
```

### Verify

```
npx jest src/background/handlers.test.ts -> green
npx jest && npx tsc --noEmit              -> green / 0
node ../scripts/check-english.mjs         -> clean
```

**Mutation:** replace `pickKeeper(copies).id` with `copies[0].id` -> the M3 test must fail
(remove would get `[2]`); restore.

**Commit:** `feat(extension): TAB_CLOSE_DUPES keeps the keeper and closes the copies`

---

## Task 5 - The sweep reports live open duplicates

**Commit:** `feat(extension): the sweep reports live open duplicates`
**Files:** `background/handlers.ts`, `background/handlers.test.ts`

### RED

Append to `handlers.test.ts`:

```ts
test('the sweep adds liveDuplicates: exact-url copies across windows, keeper active (M5)', async () => {
  await chrome.storage.local.remove('maintenanceReport');
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    { id: 1, url: 'https://same.example.com', title: 'A', active: true, lastAccessed: 10, windowId: 1, groupId: -1 },
    { id: 2, url: 'https://same.example.com', title: 'B', active: false, lastAccessed: 9, windowId: 2, groupId: -1 },
    { id: 3, url: 'https://unique.example.com', title: 'C', active: false, lastAccessed: 8, windowId: 1, groupId: -1 },
  ]);
  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  const stored = await chrome.storage.local.get('maintenanceReport');
  expect(stored.maintenanceReport.liveDuplicates).toHaveLength(1);
  expect(stored.maintenanceReport.liveDuplicates[0]).toMatchObject({
    url: 'https://same.example.com',
    keep: expect.objectContaining({ id: 1 }),
    close: [expect.objectContaining({ id: 2 })],
  });
});

test('the live query failing still writes a row-only report (P3 behaviour never regresses)', async () => {
  await chrome.storage.local.remove('maintenanceReport');
  const client = (await import('../shared/apiClient')).apiClientFor;
  (client.getSession as jest.Mock).mockResolvedValueOnce({
    id: 's1',
    name: 'S1',
    updatedAt: 0,
    groups: [{ id: 'g', name: 'G', tabs: [{
      id: 't1',
      title: 'Old',
      url: 'https://old.example.com',
      groupId: 'g1',
      lastAccessedAt: new Date(Date.now() - 60 * 86_400_000).toISOString(),
    }] }],
  });
  (chrome.tabs.query as jest.Mock).mockRejectedValueOnce(new Error('query exploded'));
  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  const stored = await chrome.storage.local.get('maintenanceReport');
  expect(stored.maintenanceReport.liveDuplicates).toEqual([]);
  expect(stored.maintenanceReport.staleTabs.map((t: { id: string }) => t.id)).toEqual(['t1']);
});
```

Run: `npx jest src/background/handlers.test.ts` -> RED (the report carries no
`liveDuplicates`; the second test fails on `toEqual([])` against `undefined`).

### GREEN

`background/handlers.ts`:

1. Imports - extend line 9 to the cumulative form and add the Settings type:

```ts
import {
  runMaintenance,
  toLiveTab,
  pickKeeper,
  clusterLiveDuplicates,
  type LiveTab,
  type LiveDuplicateCluster,
} from '../shared/engine/maintenance';
import type { ApiClient } from '../shared/apiClient';
import type { Settings } from '../shared/types';
```

2. Rewrite `sweepAndStoreReport` (lines 84-97) - the signature takes the whole settings object
   now, because Task 6 needs `autoArchiveStale` from the same place:

```ts
/**
 * Re-fetch the session after cleanup/sync and store the maintenance report.
 * Best-effort on purpose: a failed sweep must never change the handler's
 * response, so the previous report simply stays until the next pass.
 * The live half (open tabs -> liveDuplicates) has its own inner guard: if the
 * live query throws, the row-only report below still gets written.
 */
async function sweepAndStoreReport(
  client: ApiClient,
  token: string,
  sessionId: string,
  settings: Settings,
): Promise<void> {
  try {
    const fresh = await client.getSession(token, sessionId);
    const rowReport = runMaintenance(fresh.groups, settings.staleThresholdDays ?? 30);
    let liveDuplicates: LiveDuplicateCluster[] = [];
    try {
      const live = (await chrome.tabs.query({}))
        .map(toLiveTab)
        .filter((t): t is LiveTab => t !== null);
      liveDuplicates = clusterLiveDuplicates(live);
    } catch {
      // no live view: the row-only report below still gets written
    }
    await chrome.storage.local.set({ maintenanceReport: { ...rowReport, liveDuplicates } });
  } catch {
    // keep the previous report
  }
}
```

3. The two call sites pass the object instead of one field:

- line 178: `await sweepAndStoreReport(client, token, sessionId, settings);`
- lines 325-327:

```ts
        await sweepAndStoreReport(client, token, msg.sessionId, settings);
```

### Verify

```
npx jest src/background/handlers.test.ts -> green
npx jest && npx tsc --noEmit              -> green / 0 (the existing report toMatchObject
                                             tests at lines 775/788 keep passing - they do not
                                             pin the absence of a new field)
node ../scripts/check-english.mjs         -> clean
```

**Mutation:** in the new sweep, replace `clusterLiveDuplicates(live)` with `[]` -> the first
test must fail; restore.

**Commit:** `feat(extension): the sweep reports live open duplicates`

---

## Task 6 - The sweep archives stale ungrouped tabs into `Archived`

**Commit:** `feat(extension): the sweep archives stale ungrouped tabs into Archived`
**Files:** `background/handlers.ts`, `background/handlers.test.ts`

### RED

Append to `handlers.test.ts`. The fixtures (a fresh group/title stub per test - wholesale
assignment, no `Once` queue surprises with what beforeEach may have left behind):

```ts
const staleSession = (url: string) => ({
  id: 's1',
  name: 'S1',
  updatedAt: 0,
  groups: [{ id: 'g', name: 'G', tabs: [{
    id: 't1',
    title: 'Old tab',
    url,
    groupId: 'g1',
    lastAccessedAt: new Date(Date.now() - 60 * 86_400_000).toISOString(),
  }] }],
});

const liveTab = (id: number, url: string, over: Record<string, unknown> = {}) => ({
  id, url, title: `Live ${id}`, active: false, lastAccessed: 1,
  windowId: 1, groupId: -1, ...over,
});

/** Fresh chrome.tabGroups stub: no jest-chrome defaults, no leftover Once queues. */
function stubTabGroups() {
  const tg: Record<string, jest.Mock> = {};
  (chrome as any).tabGroups = tg;
  tg.update = jest.fn().mockResolvedValue({});
  tg.get = jest.fn();
  return tg;
}

function stubTabsGroup() {
  const group = jest.fn().mockResolvedValue(7);
  (chrome.tabs as any).group = group;
  const ungroup = jest.fn();
  (chrome.tabs as any).ungroup = ungroup;
  return { group, ungroup };
}
```

The tests (each begins with
`await chrome.storage.local.remove('maintenanceReport');`):

```ts
test('auto-archive: an ungrouped stale copy is grouped, titled Archived, and the row leaves the list (M2)', async () => {
  await chrome.storage.local.remove('maintenanceReport');
  const tg = stubTabGroups();
  const { group } = stubTabsGroup();
  const client = (await import('../shared/apiClient')).apiClientFor;
  (client.getSession as jest.Mock).mockResolvedValueOnce(staleSession('https://old.example.com'));
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([liveTab(42, 'https://old.example.com')]);

  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(group).toHaveBeenCalledWith({ tabIds: [42], windowId: 1 });
  expect(tg.update).toHaveBeenCalledWith(7, { title: 'Archived' });
  const stored = await chrome.storage.local.get('maintenanceReport');
  expect(stored.maintenanceReport.staleTabs).toEqual([]);
});

test('a stale copy the user grouped under Work is never touched: the row stays listed (Review Focus 2)', async () => {
  await chrome.storage.local.remove('maintenanceReport');
  const tg = stubTabGroups();
  tg.get = jest.fn().mockResolvedValue({ id: 5, title: 'Work' });
  const { group } = stubTabsGroup();
  const client = (await import('../shared/apiClient')).apiClientFor;
  (client.getSession as jest.Mock).mockResolvedValueOnce(staleSession('https://old.example.com'));
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    liveTab(42, 'https://old.example.com', { groupId: 5 }),
  ]);

  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(tg.get).toHaveBeenCalledWith(5);
  expect(group).not.toHaveBeenCalled();
  const stored = await chrome.storage.local.get('maintenanceReport');
  expect(stored.maintenanceReport.staleTabs.map((t: { id: string }) => t.id)).toEqual(['t1']);
});

test('tabGroups.get failing lists the row: unknown is never read as Archived (Review Focus 2)', async () => {
  await chrome.storage.local.remove('maintenanceReport');
  const tg = stubTabGroups();
  tg.get = jest.fn().mockRejectedValue(new Error('nope'));
  const { group } = stubTabsGroup();
  const client = (await import('../shared/apiClient')).apiClientFor;
  (client.getSession as jest.Mock).mockResolvedValueOnce(staleSession('https://old.example.com'));
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    liveTab(44, 'https://old.example.com', { groupId: 7 }),
  ]);

  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(group).not.toHaveBeenCalled();
  const stored = await chrome.storage.local.get('maintenanceReport');
  expect(stored.maintenanceReport.staleTabs.map((t: { id: string }) => t.id)).toEqual(['t1']);
});

test('tabGroups.update failing rolls the copies back out and the row stays listed (M7, Review Focus 1)', async () => {
  await chrome.storage.local.remove('maintenanceReport');
  const tg = stubTabGroups();
  tg.update = jest.fn().mockRejectedValue(new Error('title refused'));
  const { group, ungroup } = stubTabsGroup();
  const client = (await import('../shared/apiClient')).apiClientFor;
  (client.getSession as jest.Mock).mockResolvedValueOnce(staleSession('https://old.example.com'));
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([liveTab(42, 'https://old.example.com')]);

  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(group).toHaveBeenCalledWith({ tabIds: [42], windowId: 1 });
  expect(ungroup).toHaveBeenCalledWith([42]);
  const stored = await chrome.storage.local.get('maintenanceReport');
  expect(stored.maintenanceReport.staleTabs.map((t: { id: string }) => t.id)).toEqual(['t1']);
});

test('a copy already inside the Archived group counts as handled: row gone, nothing grouped', async () => {
  await chrome.storage.local.remove('maintenanceReport');
  const tg = stubTabGroups();
  tg.get = jest.fn().mockResolvedValue({ id: 9, title: 'Archived' });
  const { group } = stubTabsGroup();
  const client = (await import('../shared/apiClient')).apiClientFor;
  (client.getSession as jest.Mock).mockResolvedValueOnce(staleSession('https://old.example.com'));
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    liveTab(43, 'https://old.example.com', { groupId: 9 }),
  ]);

  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(group).not.toHaveBeenCalled();
  const stored = await chrome.storage.local.get('maintenanceReport');
  expect(stored.maintenanceReport.staleTabs).toEqual([]);
});

test('autoArchiveStale off: no group/title calls at all, every stale row stays (Review Focus 5)', async () => {
  await chrome.storage.sync.set({ settings: { autoArchiveStale: false } });
  try {
    await chrome.storage.local.remove('maintenanceReport');
    const tg = stubTabGroups();
    const { group } = stubTabsGroup();
    const client = (await import('../shared/apiClient')).apiClientFor;
    (client.getSession as jest.Mock).mockResolvedValueOnce(staleSession('https://old.example.com'));
    (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([liveTab(42, 'https://old.example.com')]);

    const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
    expect(res.ok).toBe(true);
    expect(tg.get).not.toHaveBeenCalled();
    expect(group).not.toHaveBeenCalled();
    const stored = await chrome.storage.local.get('maintenanceReport');
    expect(stored.maintenanceReport.staleTabs.map((t: { id: string }) => t.id)).toEqual(['t1']);
  } finally {
    await chrome.storage.sync.remove('settings');
  }
});

test('stale copies in two windows are grouped per window, one Archived group each', async () => {
  await chrome.storage.local.remove('maintenanceReport');
  const tg = stubTabGroups();
  const { group } = stubTabsGroup();
  group.mockReset().mockResolvedValueOnce(7).mockResolvedValueOnce(8);
  const client = (await import('../shared/apiClient')).apiClientFor;
  (client.getSession as jest.Mock).mockResolvedValueOnce(staleSession('https://old.example.com'));
  (chrome.tabs.query as jest.Mock).mockResolvedValueOnce([
    liveTab(1, 'https://old.example.com', { windowId: 1 }),
    liveTab(2, 'https://old.example.com', { windowId: 2 }),
  ]);

  const res = await handleMessage({ type: 'GET_SESSION', sessionId: 's1' });
  expect(res.ok).toBe(true);
  expect(group).toHaveBeenNthCalledWith(1, { tabIds: [1], windowId: 1 });
  expect(group).toHaveBeenNthCalledWith(2, { tabIds: [2], windowId: 2 });
  expect(tg.update).toHaveBeenNthCalledWith(1, 7, { title: 'Archived' });
  expect(tg.update).toHaveBeenNthCalledWith(2, 8, { title: 'Archived' });
  const stored = await chrome.storage.local.get('maintenanceReport');
  expect(stored.maintenanceReport.staleTabs).toEqual([]);
});
```

Run: `npx jest src/background/handlers.test.ts` -> RED (no archive stage exists: test 1 finds
no `tabs.group` call, test D no `ungroup`, etc.).

### GREEN

`background/handlers.ts`:

1. Cumulative imports - extend the maintenance import with
   `planStaleArchive, ARCHIVED_GROUP_TITLE, TAB_GROUP_ID_NONE, type ArchivePlan` and add
   `type BackendTab` to the `shared/types` import:

```ts
import {
  runMaintenance,
  toLiveTab,
  pickKeeper,
  clusterLiveDuplicates,
  planStaleArchive,
  ARCHIVED_GROUP_TITLE,
  TAB_GROUP_ID_NONE,
  type LiveTab,
  type LiveDuplicateCluster,
  type ArchivePlan,
} from '../shared/engine/maintenance';
import type { ApiClient } from '../shared/apiClient';
import type { BackendTab, Settings } from '../shared/types';
```

2. Add `executeArchivePlan` directly above `sweepAndStoreReport`:

```ts
/**
 * Group every entry's copies into the per-window `Archived` group: one group per window
 * per run (the run-local Map is the cache), created through tabs.group - chrome.tabGroups
 * has no create method (P2b) - and titled through tabGroups.update. A failed title write
 * ungroups what it just grouped so no half-created untitled group survives, and the row
 * comes back in failedRows (M7) instead of vanishing from the panel.
 */
async function executeArchivePlan(
  entries: ArchivePlan['archive'],
): Promise<BackendTab[]> {
  const failed: BackendTab[] = [];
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
          continue;
        }
        const groupId = await chrome.tabs.group({ tabIds: ids, windowId });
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
      } catch {
        entryFailed = true;
      }
    }
    if (entryFailed) failed.push(entry.row);
  }
  return failed;
}
```

3. Rewrite the body of `sweepAndStoreReport` (the Task 5 version) - the live half stays, the
   archive stage is inserted between `clusterLiveDuplicates` and the storage write:

```ts
async function sweepAndStoreReport(
  client: ApiClient,
  token: string,
  sessionId: string,
  settings: Settings,
): Promise<void> {
  try {
    const fresh = await client.getSession(token, sessionId);
    const rowReport = runMaintenance(fresh.groups, settings.staleThresholdDays ?? 30);
    let live: LiveTab[] = [];
    try {
      live = (await chrome.tabs.query({}))
        .map(toLiveTab)
        .filter((t): t is LiveTab => t !== null);
    } catch {
      // no live view: the row-only report below still gets written
    }
    const liveDuplicates = clusterLiveDuplicates(live);

    let staleTabs = rowReport.staleTabs;
    if (rowReport.staleTabs.length > 0) {
      const staleUrls = new Set(rowReport.staleTabs.map((t) => t.url));
      const titles = new Map<number, string | undefined>();
      if (settings.autoArchiveStale) {
        const grouped = new Set(
          live
            .filter((t) => staleUrls.has(t.url) && t.groupId !== TAB_GROUP_ID_NONE)
            .map((t) => t.groupId),
        );
        for (const id of grouped) {
          try {
            titles.set(id, (await chrome.tabGroups.get(id)).title);
          } catch {
            titles.set(id, undefined); // unknown: the plan lists the row instead of archiving
          }
        }
      }
      const plan = planStaleArchive(
        rowReport.staleTabs, live, titles, settings.autoArchiveStale,
      );
      const failedRows = plan.archive.length ? await executeArchivePlan(plan.archive) : [];
      staleTabs = [...plan.listed, ...failedRows];
    }

    await chrome.storage.local.set({
      maintenanceReport: { ...rowReport, staleTabs, liveDuplicates },
    });
  } catch {
    // keep the previous report
  }
}
```

Note the settings guard wraps the `tabGroups.get` loop, so `autoArchiveStale: false` makes no
Chrome call at all, while `planStaleArchive` still receives the real flag (its disabled branch
is the off switch, unit-tested in Task 2).

### Verify

```
npx jest src/background/handlers.test.ts -> green (all 7 new + every old one)
npx jest && npx tsc --noEmit              -> green / 0
node ../scripts/check-english.mjs         -> clean
```

**Mutation:** delete the `failed.push(entry.row)` line -> test D must fail (staleTabs would be
`[]` while the row was never archived); restore.

**Commit:** `feat(extension): the sweep archives stale ungrouped tabs into Archived`

---

## Task 7 - Live-duplicate block in the maintenance panel

**Commit:** `feat(extension): live-duplicate block in the maintenance panel`
**Files:** `manager/MaintenancePanel.tsx`, `manager/MaintenancePanel.test.tsx`,
`shared/i18n/messages.ts`, `styles.css`

### RED

`manager/MaintenancePanel.test.tsx`:

1. Line 1: add `within` to the RTL import.
2. Line 3: add `type LiveDuplicateCluster` to the engine type import.
3. After the `staleTab` fixture, add:

```tsx
const liveCluster: LiveDuplicateCluster = {
  url: 'https://same.example.com',
  keep: {
    id: 5, url: 'https://same.example.com', title: 'Live keep',
    active: true, lastAccessed: 10, groupId: -1, windowId: 1,
  },
  close: [{
    id: 6, url: 'https://same.example.com', title: 'Live copy',
    active: false, lastAccessed: 9, groupId: -1, windowId: 1,
  }],
};
```

4. Append inside `describe('MaintenancePanel')` (before its closing `});`):

```tsx
  it('renders the live block: own count, keeper badge, close-extras button', () => {
    render(<MaintenancePanel report={{ ...base, liveDuplicates: [liveCluster] }} onRefresh={jest.fn()} />);
    const live = document.querySelector('.maintenance-live');
    expect(live).not.toBeNull();
    const scope = within(live as HTMLElement);
    expect(scope.getByText('Live keep')).toBeInTheDocument();
    expect(scope.getByText('Live copy')).toBeInTheDocument();
    expect(scope.getByText('Gi\u1EEF')).toBeInTheDocument();
    expect(scope.getByText('1 tab tr\u00F9ng')).toBeInTheDocument();
  });

  it('the close-extras button sends TAB_CLOSE_DUPES with the exact url, then refreshes', async () => {
    const onRefresh = jest.fn();
    render(<MaintenancePanel report={{ ...base, liveDuplicates: [liveCluster] }} onRefresh={onRefresh} />);
    const scope = within(document.querySelector('.maintenance-live') as HTMLElement);
    fireEvent.click(
      scope.getByRole('button', { name: /\u0110\u00F3ng tab tr\u00F9ng|close extras/i }),
    );
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith({
        type: 'TAB_CLOSE_DUPES',
        url: 'https://same.example.com',
      }),
    );
    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  });

  it('live duplicates alone are not "nothing to act on": no empty message anywhere', () => {
    render(<MaintenancePanel report={{ ...base, liveDuplicates: [liveCluster] }} onRefresh={jest.fn()} />);
    expect(document.querySelectorAll('.maintenance-empty')).toHaveLength(0);
    expect(document.querySelector('.maintenance-tab--stale')).toBeNull();
  });

  it('a report stored before this round (no liveDuplicates field) still renders (Review Focus 3)', () => {
    const old = {
      duplicates: [],
      staleTabs: [],
      staleThresholdDays: 30,
      generatedAt: 0,
    } as unknown as MaintenanceReport;
    render(<MaintenancePanel report={old} onRefresh={jest.fn()} />);
    expect(document.querySelectorAll('.maintenance-empty')).toHaveLength(2);
    expect(document.querySelector('.maintenance-live')).toBeNull();
  });
```

Run: `npx jest src/manager/MaintenancePanel.test.tsx` -> RED (no `.maintenance-live`, the
one-extra live count not found).

### GREEN

`manager/MaintenancePanel.tsx` - three edits:

1. After `removeIds` (line 29):

```tsx
  // Live duplicates are closed by exact url (TAB_CLOSE_DUPES); the handler writes
  // sessionTouchedAt and the existing App listener refetches, so onRefresh here is the
  // same belt-and-braces TAB_DELETE already does - not a second refetch chain.
  const closeExtras = (url: string) => {
    void send({ type: 'TAB_CLOSE_DUPES', url }).then(onRefresh);
  };

  // ?? []: a report written by an older version of the extension has no such field.
  const liveDuplicates = report.liveDuplicates ?? [];
  const liveExtraCount = liveDuplicates.reduce((n, c) => n + c.close.length, 0);
```

2. Replace the duplicates section body (lines 50-73) with the two-level structure - the row
   clusters keep their exact current markup, the live block wraps them:

```tsx
        {report.duplicates.length === 0 && liveDuplicates.length === 0 ? (
          <p className="maintenance-empty">{t('maintenance.noDuplicates')}</p>
        ) : (
          <>
            {report.duplicates.map((cluster) => (
              <div key={cluster.normalisedUrl} className="maintenance-cluster">
                <div className="maintenance-cluster-url">{cluster.normalisedUrl}</div>
                <div className="maintenance-tab maintenance-tab--keep">
                  <span className="maintenance-tab-title">{cluster.keep.title}</span>
                  <span className="maintenance-badge">{t('maintenance.keep')}</span>
                </div>
                {cluster.duplicates.map((d) => (
                  <div key={d.id} className="maintenance-tab maintenance-tab--dup">
                    <span className="maintenance-tab-title">{d.title}</span>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => removeIds(cluster.duplicates.map((d) => d.id))}
                >
                  {t('maintenance.removeDuplicates', { count: cluster.duplicates.length })}
                </button>
              </div>
            ))}
            {liveDuplicates.length > 0 && (
              <div className="maintenance-live">
                <div className="maintenance-section-head">
                  <h4 className="maintenance-section-title">
                    {t('maintenance.liveDuplicates')}
                  </h4>
                  <span className="maintenance-count">
                    {t('maintenance.duplicatesCount', { count: liveExtraCount })}
                  </span>
                </div>
                {liveDuplicates.map((cluster) => (
                  <div key={cluster.url} className="maintenance-cluster">
                    <div className="maintenance-cluster-url">{cluster.url}</div>
                    <div className="maintenance-tab maintenance-tab--keep">
                      <span className="maintenance-tab-title">{cluster.keep.title}</span>
                      <span className="maintenance-badge">{t('maintenance.keep')}</span>
                    </div>
                    {cluster.close.map((c) => (
                      <div key={c.id} className="maintenance-tab maintenance-tab--dup">
                        <span className="maintenance-tab-title">{c.title}</span>
                      </div>
                    ))}
                    <button type="button" onClick={() => closeExtras(cluster.url)}>
                      {t('maintenance.closeDupes')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
```

The stale section (lines 75-109) is untouched.

3. `shared/i18n/messages.ts` - two insertions (both anchored on the unique line with key
   `'maintenance.keep'`):

- **en** (after `'maintenance.keep': 'Keep',`):
  `'maintenance.liveDuplicates': 'Open duplicates',` and
  `'maintenance.closeDupes': 'Close extras',`
- **vi** (after the line with key `'maintenance.keep'` in the vi block):
  `'maintenance.liveDuplicates': 'Tr\u00F9ng \u0111ang m\u1EDF',` and
  `'maintenance.closeDupes': '\u0110\u00F3ng tab tr\u00F9ng',`

Both plain Vietnamese, no gloss (L1). `catalogParity.test.ts` picks them up automatically
(both catalogs changed together).

4. `styles.css` - one rule after `.maintenance-section` (line 742); the live block is a column
   of sub-head + cluster cards, the same rhythm the section already has:

```css
.maintenance-live { display: flex; flex-direction: column; gap: var(--grid); }
```

No border, no hex - `src/styles.test.ts` stays green.

### Verify

```
npx jest src/manager/MaintenancePanel.test.tsx -> green
npx jest && npx tsc --noEmit                   -> green / 0
node ../scripts/check-english.mjs              -> clean
```

**Mutation:** change `report.liveDuplicates ?? []` to `report.liveDuplicates` -> the old-report
test must fail (TypeError on `.reduce` of undefined); restore.

**Commit:** `feat(extension): live-duplicate block in the maintenance panel`

---

## Task 8 - E2E: live-duplicate close and auto-archive in a real browser

**Commit:** `test(e2e): live-duplicate close and auto-archive in a real browser`
**Files:** `e2e/archive.spec.ts` (new)

**Preconditions:** backend up (`docker compose ps` from the repo root, port 3000 answering),
and `npm run build` **before** any Playwright run.

### RED / GREEN

One test, one flow: seed two backend rows (a stale one and a ghost), open three real tabs,
let the manager's mount-time GET_SESSION run the real sweep in the real service worker, then
click the real button. Nothing is planted except the backend rows - every assertion reads the
real browser (real `tabGroups`, real `tabs`, real `storage.local`).

New file `extension/e2e/archive.spec.ts`:

```ts
import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync } from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API = 'http://localhost:3000';

async function api(p: string, init?: RequestInit) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers ?? {}) };
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body };
}

/**
 * The live half of the maintenance round in one real browser, against the real backend.
 *
 * Two backend rows are seeded through the sync endpoint - one last touched 60 days ago
 * (the auto-archive candidate, also opened as a real tab) and one that is never opened
 * (a ghost: it must stay in the stale list, because only a row with an ungrouped live copy
 * may be archived). Then three real tabs: two on one URL (live duplicates) and one on the
 * stale row's URL.
 *
 * The assertions deliberately avoid Vietnamese literals: the group title 'Archived', the
 * URLs and the tab titles are ASCII, and the panel is located by class. The wrench is the
 * one exception - it is clicked by its default-locale name (decoded here as a regexp).
 */
test('live duplicates close for real and a stale ungrouped tab lands in the Archived group', async () => {
  test.setTimeout(240_000);

  const uid = Date.now();
  const email = `arch_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };
  const sess = await api('/sessions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Archive spec' }),
  });
  expect(sess.status).toBe(201);
  const sid = (sess.body as { id: string }).id;

  const sixtyDaysAgo = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const staleUrl = `${API}/stale-live`;
  const ghostUrl = `${API}/ghost-row`;
  const dupUrl = `${API}/dup-live`;
  const sync = await api(`/sessions/${sid}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      tabs: [
        { title: 'Stale live row', url: staleUrl, lastAccessedAt: sixtyDaysAgo },
        { title: 'Ghost row', url: ghostUrl, lastAccessedAt: sixtyDaysAgo },
      ],
    }),
  });
  expect(sync.status).toBe(200);

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-arch-'));
  const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: false,
    reducedMotion: 'reduce',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 1280, height: 800 },
  });

  try {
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

    // Three real tabs: a duplicate pair and the stale row's live copy.
    const dup1 = await context.newPage();
    await dup1.goto(dupUrl);
    const dup2 = await context.newPage();
    await dup2.goto(dupUrl);
    const staleTab = await context.newPage();
    await staleTab.goto(staleUrl);

    const manager = await context.newPage();
    const pageErrors: string[] = [];
    manager.on('pageerror', (e) => pageErrors.push(e.message));
    manager.on('console', (m) => {
      if (m.type() === 'error') pageErrors.push(m.text());
    });
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });

    // The mount-time sweep really archived: a Chrome group titled 'Archived' holds the
    // stale live tab. Poll - the sweep runs inside the mount GET_SESSION.
    await expect
      .poll(
        async () =>
          manager.evaluate(async (url) => {
            const groups = await chrome.tabGroups.query({});
            const g = groups.find((x) => x.title === 'Archived');
            if (!g) return false;
            const inGroup = await chrome.tabs.query({ groupId: g.id });
            return inGroup.some((t) => t.url === url);
          }, staleUrl),
        { timeout: 30_000 },
      )
      .toBe(true);

    // The report the real sweep wrote: ghost row still listed, archived row gone,
    // exactly one live cluster (the duplicate pair - a singleton never clusters).
    await expect
      .poll(
        async () =>
          manager.evaluate(async () => {
            const r = (await chrome.storage.local.get('maintenanceReport')).maintenanceReport as
              | { staleTabs?: { url: string }[]; liveDuplicates?: { url: string }[] }
              | undefined;
            if (!Array.isArray(r?.staleTabs) || !Array.isArray(r?.liveDuplicates)) return false;
            return (
              r.staleTabs.length === 1 &&
              r.staleTabs[0].url.endsWith('/ghost-row') &&
              r.liveDuplicates.length === 1
            );
          }),
        { timeout: 30_000 },
      )
      .toBe(true);

    // Archiving moves, it never closes: the stale tab is still open and grouped.
    expect(
      await manager.evaluate(
        async (url) => (await chrome.tabs.query({ url })).length,
        staleUrl,
      ),
    ).toBe(1);
    await expect
      .poll(
        async () =>
          manager.evaluate(async (url) => {
            const [t] = await chrome.tabs.query({ url });
            return t ? (t.groupId ?? -2) : -2;
          }, staleUrl),
        { timeout: 10_000 },
      )
      .toBeGreaterThan(-1);

    // Open the panel: live block carries the duplicate pair, the stale list only the ghost.
    await manager.getByRole('button', { name: /b\u1EA3o tr\u00EC/i }).click();
    const panel = manager.locator('.maintenance-panel');
    await expect(panel).toBeVisible({ timeout: 10_000 });
    await expect(manager.locator('.maintenance-live .maintenance-cluster-url')).toHaveText(dupUrl);
    await expect(manager.locator('.maintenance-tab--stale .maintenance-tab-title')).toHaveText(
      'Ghost row',
    );
    await expect(manager.locator('.maintenance-tab--stale')).toHaveCount(1);

    // Close the extras for real: one copy survives, the block disappears once the
    // touched-session refetch reruns the sweep, the ghost row is untouched.
    await manager.locator('.maintenance-live .maintenance-cluster button').click();
    await expect
      .poll(
        async () =>
          manager.evaluate(
            (url) => chrome.tabs.query({ url }).then((ts) => ts.length),
            dupUrl,
          ),
        { timeout: 20_000 },
      )
      .toBe(1);
    await expect(manager.locator('.maintenance-live')).toHaveCount(0, { timeout: 20_000 });
    await expect(manager.locator('.maintenance-tab--stale')).toHaveCount(1, { timeout: 20_000 });

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});
```

Note the wrench regexp: `/b\u1EA3o tr\u00EC/i` decodes to the default-locale maintenance
title (the same one `e2e/maintenance.spec.ts` matches with real characters); paste as-is.

### Verify

```
npm run build                        -> OK (always before Playwright)
npx playwright test e2e/archive.spec.ts   -> 1 passed
npx playwright test                  -> full suite green (the pre-existing
                                        e2e/maintenance.spec.ts must still pass - it also
                                        plants a report without liveDuplicates, line 147)
```

**Mutation (the E2E's own proof):** set `autoArchiveStale: false` in `DEFAULT_SETTINGS`,
`npm run build`, re-run `e2e/archive.spec.ts` -> must fail at the Archived-group poll;
restore, rebuild, green.

**Commit:** `test(e2e): live-duplicate close and auto-archive in a real browser`

---

## Task 9 - Docs and the final chain

**Commit:** `docs(maintenance): record the live-duplicates + auto-archive round`
**Files:** `AGENTS.md`, this plan (`## Outcome` section)

1. Append a `History of the 2026-10-06 maintenance-live round` block to `AGENTS.md` (after the
   P3 block), in the house shape: skills used, what shipped (M1-M7), the bugs/lessons actually
   hit during execution, and the final verified counts. Update the "Owed / not done yet"
   intro line, which currently names the P3 round as the most recent one, to name this round.
   H1: the decisions rows M1-M7 are already in `docs/decisions.md` - add a row only if
   execution produced a new ruling (none is planned).
2. Add an `## Outcome (executed 2026-10-06)` table to this plan: task -> commit -> result.
3. Full verification chain, run by this task, output read:

```
node ../scripts/check-english.mjs         (from extension/)
node scripts/check-english.test.mjs       (from the repo root - the guard's own self-test)
npx jest
npx tsc --noEmit
npm run build
npx playwright test
git diff --stat -- ../backend ../ai-service   -> must print nothing
```

4. **Commit:** `docs(maintenance): record the live-duplicates + auto-archive round`

---

## Outcome (executed 2026-10-06)

| Task | Commit | Result |
|---|---|---|
| 1 | `feat(extension): cluster live tabs by exact URL (LiveTab, pickKeeper)` | jest 395/395; mutation (active-branch removal) caught 2 tests; ruling: plan test input corrected |
| 2 | `feat(extension): plan stale auto-archive, never touching user groups` | jest 403/403; mutation (ungrouped `===` -> `!==`) caught 5 tests |
| 3 | `feat(extension): autoArchiveStale setting, default on` | jest 407/407; mutation (default false) caught 2 (the M4 pin) |
| 4 | `feat(extension): TAB_CLOSE_DUPES keeps the keeper and closes the copies` | jest 410/410; mutation (`pickKeeper` -> `copies[0]`) caught 1 |
| 5 | `feat(extension): the sweep reports live open duplicates` | jest 412/412; mutation (cluster -> `[]`) caught 1; 3 rulings (apiClientFor is a factory, reject-once eaten by cleanupSession + `toHaveBeenCalledTimes(2)`, queue 1 -> 2 for the two GET_SESSION flows) |
| 6 | `feat(extension): the sweep archives stale ungrouped tabs into Archived` | jest 419/419; both mutations caught (`failed.push` removal, `autoArchiveStale` guard removal); ruling: `tabs.group` wants `createProperties.windowId`, not top-level (official docs + @types, tsc TS2769) |
| 7 | `feat(extension): live-duplicate block in the maintenance panel` | jest 423/423; both mutations caught (`?? []`, ternary live-guard); ruling: live-only report keeps exactly 1 empty (the stale one) |
| 8 | `test(e2e): live-duplicate close and auto-archive in a real browser` | playwright 10/10 (full suite); mutation (`autoArchiveStale: false`) fails at the Archived poll; 2 rulings (@IsUrl `require_tld` -> `https://example.com/arch-*`, report assertion suffix) |
| 9 | `docs(maintenance): record the live-duplicates + auto-archive round` | this commit: AGENTS.md History block + Owed 0c + Outcome table; final chain jest 423/423 + tsc 0 + build OK + playwright 10/10 + guard clean 229 + self-test |

# Spec — Maintenance goes live: open duplicates + auto-archive stale tabs (2026-10-06)

## Context

The P3 round (`2026-10-06-tab-age-and-dedupe-design.md`) shipped row-level duplicate and stale
reporting. Review by the user found two gaps:

1. Two Chrome tabs open with the **identical URL** never appear in the Duplicates section. The
   backend sync treats the raw URL as identity (`backend/src/sync/sync.service.ts` skips a payload
   entry whose URL already exists), so the database holds one row and the sweep - which groups
   rows - can never build a cluster. The section only catches different-raw-URLs-same-page
   variants (utm, www/case, trailing slash).
2. The panel's "Archive" button only runs `TAB_DELETE` (removes the row). The user expects a
   30-day-old tab that is still open to be **moved into a Chrome group named `Archived`
   automatically**, and did not know Chrome tabs are ungrouped by default.

User decisions taken during the review:

- Live duplicates are detected in the extension (service worker), with **no backend change**.
- Auto-archive runs inside the existing sweep, is controlled by a setting, and that setting is
  **on by default**.
- Auto-archive only touches tabs that are **not in any Chrome group**. A tab the user filed into
  their own group is left alone and stays in the panel's stale list for a manual decision.
- Vietnamese catalog values carry **no English gloss** (decisions.md L1 applies to the new keys).

## Decisions

| ID | Decision | Reason |
|---|---|---|
| M1 | Both features run inside the sweep already piggybacked on CAPTURE_NOW / GET_SESSION. No `chrome.alarms`, no new endpoint | Same ruling as P3-D4: a dedicated schedule wakes the worker for nothing when nothing changed. In Auto capture mode the snapshot interval already drives the sweep, so "automatic after 30 days" still happens periodically without a new timer; in Manual mode it happens on Sync now / opening the manager |
| M2 | A stale tab is auto-archived only when its live copy is in no Chrome group (`groupId === chrome.tabGroups.TAB_GROUP_ID_NONE`, i.e. -1). Copies in a group whose title is `Archived` are treated as handled and the row leaves the stale list. Copies in any other group are the user's grouping and the row stays listed | Moving a tab out of a group the user built would fight the user's own organisation; `Archived` is the one group this feature itself creates, so it is the one group it may consider itself done with. The group **title** (not id) is the idempotence key because group ids die with the browser session while the title is stable |
| M3 | When closing extras, the copy kept is an active tab if there is one, otherwise the copy with the highest `chrome.tabs.Tab.lastAccessed`; ties resolve to the first in input order | The tab the user is looking at must never be the one a click closes; `lastAccessed` is already the P3 access signal |
| M4 | New setting `autoArchiveStale: boolean`, default `true`, shown directly under the stale-threshold select | The user chose "on by default", with an off switch because the feature mutates the browser window on its own |
| M5 | Live duplicates are matched on the **exact raw URL**, across all windows (`chrome.tabs.query({})`), with no URL filtering (`chrome://newtab/` copies count like any other) | Exact-URL collapse is precisely what sync does, so this is the same fact seen from the window side. `TAB_CLOSE_KEEP` already queries all windows. A filter list would be a rule to justify and test for no clear benefit |
| M6 | The stored `maintenanceReport` gains a `liveDuplicates` array. The shape is extension-internal (storage.local) and does not change any backend contract | The user chose the no-backend-change path; rows and live tabs are two different facts and the panel can render both from one report |
| M7 | A stale row leaves the panel's stale list only when it was really archived (or already sits in an `Archived` group); a row whose window-group step throws stays in `staleTabs` (`failedRows`) | Reporting only `plan.listed` would hide a stale tab forever while Chrome refuses to group it - neither archived nor deleted - with the manual Archive button out of reach; the failed row stays visible and the next sweep retries |

## Scope

**In scope (extension only):**

- Pure engine functions: live-duplicate clustering, stale archive planning.
- The sweep step in the background handler: one extra `tabs.query`, group-title resolution,
  archive execution, enriched report.
- One new internal message: `TAB_CLOSE_DUPES { url }`.
- A live-duplicates sub-block inside the Maintenance panel's Duplicates section.
- Setting `autoArchiveStale` (types, SettingsPanel row, catalog keys).
- Unit tests for all of the above plus one new E2E spec.

**Out of scope:**

- Any backend or ai-service change (`git diff backend/` stays empty).
- A new alarm or endpoint (M1).
- Auto-deleting ghost rows (rows whose tab is already closed keep the manual Archive button).
- Normalised-URL matching for live tabs (the row-level clusters already cover variants).
- Restyling or renaming the existing Archive button.

## Design

### 1. Pure engine (`extension/src/shared/engine/maintenance.ts`)

```ts
/** A tab as seen by chrome.tabs.query, normalised for the pure functions. */
export interface LiveTab {
  id: number;
  url: string;
  title: string;
  active: boolean;
  lastAccessed?: number;
  groupId: number; // chrome.tabGroups.TAB_GROUP_ID_NONE (-1) when ungrouped
  windowId: number;
}

export interface LiveDuplicateCluster {
  url: string;
  /** The copy that stays (M3). */
  keep: LiveTab;
  /** The copies to close, input order preserved. */
  close: LiveTab[];
}

/** Exact-URL clusters among live tabs. Tabs with a falsy url are skipped;
 *  singletons are dropped; input order of first appearance is preserved (M5). */
export function clusterLiveDuplicates(tabs: LiveTab[]): LiveDuplicateCluster[];
```

Keep selection (M3): among a cluster, active copies first; if several copies are active (one per
window), the one with the higher `lastAccessed`; if none is active, the highest `lastAccessed`;
ties fall through to input order.

```ts
export interface ArchivePlan {
  /** Rows to archive, each with the live tab ids to group into that window's Archived group. */
  archive: { row: BackendTab; tabs: LiveTab[] }[];
  /** What the panel's stale section still shows. */
  listed: BackendTab[];
}

export function planStaleArchive(
  staleRows: BackendTab[],
  liveTabs: LiveTab[],
  groupTitleById: Map<number, string | undefined>,
  enabled: boolean,
): ArchivePlan;
```

Row decision table (rows arrive from `runMaintenance`, already threshold-checked and
null-`lastAccessedAt`-free):

| Condition (first match wins) | Result |
|---|---|
| `enabled === false` | row listed |
| no live tab with the row's exact URL | row listed (ghost - the tab is closed; the manual Archive button stays the way to drop the row) |
| at least one live copy has `groupId === TAB_GROUP_ID_NONE` | those ungrouped copies go to `archive`, row is **not** listed (copies already in the user's groups are left where they are) |
| every live copy is in a group titled `Archived` | row is **not** listed (already handled; M2) |
| every live copy is in some other group | row listed (the user's grouping, manual decision) |

The function never calls Chrome: `groupTitleById` is passed in, titles are resolved by the caller
(see below), and a `groupId` missing from the map counts as "unknown group" and follows the
last-but-one rule only when the map says `Archived` - otherwise the row is listed (fail-safe:
when we cannot tell whose group it is, we do not touch the tab).

### 2. Background integration (`extension/src/background/handlers.ts`)

The existing `sweepAndStoreReport()` grows one stage. Order of operations:

1. Fetch the session, run `runMaintenance` exactly as today -> row report.
2. `chrome.tabs.query({})` once -> normalise to `LiveTab[]`.
3. `liveDuplicates = clusterLiveDuplicates(liveTabs)`.
4. If `settings.autoArchiveStale` and the row report has stale tabs:
   - Resolve the titles of the distinct non-`NONE` groupIds among the live copies of stale rows
     via `chrome.tabGroups.get`, one `get` per group id, cached in a `Map` for the run; a failing
     `get` resolves to "unknown" (row listed, tab untouched).
   - `plan = planStaleArchive(staleRows, liveTabs, titles, true)`.
   - Execute `plan.archive`, grouped **per window** (see below).
5. Write one report:
   `{ ...rowReport, staleTabs: [...plan.listed, ...failedRows], liveDuplicates, staleThresholdDays, generatedAt }`
   to `storage.local.maintenanceReport`, where `failedRows` are the rows whose window-group
   step threw (see below). Only a row that was actually archived - or was already in an
   `Archived` group - leaves the stale list; a row whose archiving failed stays visible with
   its manual Archive button, because the alternative would hide a stale tab from the panel
   forever while Chrome keeps refusing to group it.

Archive execution (step 4), per archive entry; the whole step **returns the rows it could not
fully archive** (`failedRows` above), so a row is only removed from the stale list when its
copies are really inside a titled `Archived` group:

- Partition the entry's tab ids by `windowId`.
- For each window: look up `windowArchivedId` in a run-local `Map<windowId, number>`; on a miss
  call `chrome.tabs.group({ tabIds: [id, ...], windowId })` - **without** `groupId`, which per the
  Chrome docs creates a new group - then `chrome.tabGroups.update(newId, { title: 'Archived' })`
  and cache it. `chrome.tabGroups` has no `create` method (P2b correction), which is why the
  group comes into existence through `tabs.group`.
- Every Chrome call is wrapped so that **one failing tab cannot fail the sweep**: a throw in this
  path sits right after GET_SESSION, where the existing catch would misreport an offline sync
  (the Task 6 lesson). A failed `update(title)` rolls the group back with
  `chrome.tabs.ungroup(tabIds)` (best effort, also swallowed) so the user is never left with an
  untitled group this feature half-created. Failures are not surfaced anywhere; the failed row
  stays in the report's stale list (with its manual Archive button) and the next sweep retries.
- No colour is set: Chrome's default group colour is fine until a user decision says otherwise.

### 3. Protocol (`extension/src/shared/protocol.ts`)

```ts
{ type: 'TAB_CLOSE_DUPES'; url: string }   // UiToSw
// SwResponse: { ok: true, data: { closed: number } }
```

Handler: `tabs.query({})`, keep only entries with that exact URL and a non-null id; if fewer
than two, return `{ closed: 0 }`. Otherwise choose the keeper by the M3 rule, `tabs.remove` the
rest in one call (a tab that closes itself between query and remove is caught and ignored, same
as `TAB_CLOSE_KEEP`), then set `sessionTouchedAt`. The existing App listener bumps the session
tick -> GET_SESSION -> the sweep reruns -> the fresh report loses that cluster. **No new refetch
code anywhere**: the report refresh chain already exists for `TAB_DELETE`.

### 4. Panel (`extension/src/manager/MaintenancePanel.tsx`)

Inside the Duplicates section, above the row clusters, a sub-block rendered only when
`report.liveDuplicates.length > 0`:

- sub-head: `maintenance.liveDuplicates` + a count chip reusing `maintenance.duplicatesCount`
  with the number of extras (`sum(close.length)`), so both blocks count the same thing;
- one card per cluster: the URL line (same `.maintenance-cluster-url` style), the keeper's
  title with the existing Keep badge, the other titles, and one button bound to
  `maintenance.closeDupes` that sends `TAB_CLOSE_DUPES { url }`;
- the section's "no duplicates" message renders only when **both** row clusters and live
  clusters are empty.

The stale section renders `report.staleTabs` as today - which after the sweep is exactly the
post-archive list, so archived and already-archived rows do not appear there and no extra
filtering is needed in the component.

### 5. Settings and catalog

- `Settings.autoArchiveStale: boolean` added to `shared/types.ts` with `DEFAULT_SETTINGS` value
  `true`; `getSettings()` spreads defaults, so existing profiles pick it up with no migration.
- `SettingsPanel`: a checkbox row directly under the stale-threshold select, wired through the
  existing `SET_SETTING` message with a boolean value.
- New keys (vi plain, no English gloss per L1; en is the translation target):

| Key | en | vi |
|---|---|---|
| `maintenance.liveDuplicates` | Open duplicates | Vietnamese, plain, gloss-free |
| `maintenance.closeDupes` | Close extras | Vietnamese, plain, gloss-free |
| `settings.autoArchive` | Auto-archive stale tabs | Vietnamese, plain, gloss-free |

- `styles.css`: the sub-block reuses `.maintenance-cluster*`; the settings checkbox gets a row
  consistent with the panel's existing label/control pairs. Both checked against light and dark
  tokens (the `styles.test.ts` dark-counterpart rule applies to any hardcoded border).

## Data flow

User opens the manager (or presses Sync now) -> GET_SESSION -> `sweepAndStoreReport` ->
row report + live query -> cluster + plan -> optional archive execution -> one
`maintenanceReport` write -> App's storage listener repaints the open panel. Clicking
"Close extras" -> `TAB_CLOSE_DUPES` -> tabs removed -> `sessionTouchedAt` -> App refetches ->
sweep reruns -> the cluster is gone from the same still-open panel.

## Error handling

- Every Chrome call in the archive stage and in `TAB_CLOSE_DUPES` is individually guarded; the
  sweep and the message both resolve `ok` rather than throwing (offline-misreport lesson).
- `tabGroups.get` failures resolve to "unknown title" -> row listed, tab untouched.
- A row whose live copies span windows is archived per window; a partial failure leaves the
  remaining copies untouched, keeps that row in `staleTabs` (`failedRows`), and the next sweep
  retries it.
- `chrome.tabs.query` itself throwing must leave the sweep able to write the row-only report
  (live section simply absent/empty) - the row-level P3 behaviour never regresses because of the
  live stage.

## Testing

**Unit (jest):**

- `clusterLiveDuplicates`: two exact copies cluster; singleton does not; keep = active beats
  higher `lastAccessed`; two actives in different windows resolve by `lastAccessed`; no URL
  filtering (a `chrome://newtab/` pair clusters); input order preserved; falsy URL skipped.
- `planStaleArchive`: full truth table of the decision table above, including disabled, ghost,
  mixed ungrouped + user-grouped copies, all-`Archived`, unknown groupId, and empty inputs.
- Handler tests: `TAB_CLOSE_DUPES` keeper choice, zero-copy short-circuit, `tabs.remove` error
  swallowed, `sessionTouchedAt` set; archive stage with mocked Chrome: per-window grouping,
  title-update failure -> `ungroup` rollback called, `tabGroups.get` failure -> row listed,
  `tabs.query` failure -> row-only report still written.
- Settings: default `true`, toggle dispatches `SET_SETTING` with a boolean; panel renders the
  checkbox and the live sub-block (button dispatch, empty-state interaction with row clusters).
- Catalog parity test picks up the three new keys automatically; a literal pin on the
  gloss-free vi values follows the L1 style of `viSettingsCopy.test.ts`.

**E2E (`extension/e2e/archive.spec.ts`, new, real Chromium + real backend):**

1. Live duplicates: open two real tabs on the same localhost URL, open the manager, assert the
   live sub-block lists the cluster, click "Close extras", assert via `chrome.tabs.query` from
   the extension page that one copy remains and the sub-block is gone (after the refetch).
2. Auto-archive: seed a row through the sync API with `lastAccessedAt` 60 days old whose URL
   matches a real open tab that is in no group, open the manager, assert the tab lands in a real
   Chrome group titled `Archived` (`chrome.tabGroups.query`) and that the stale section no
   longer lists that row; a second row whose tab is closed stays listed (ghost path).
3. The report poll from `maintenance.spec.ts` style proves the sweep wrote the new shape; no
   Vietnamese literals in assertions (house rule).

**Full chain before done:** `npx jest`, `npx tsc --noEmit`, `npm run build`,
`npx playwright test`, `node scripts/check-english.mjs` + self-test. Backend and ai-service are
not touched and are not re-run.

## Contract impact

None. `TAB_CLOSE_DUPES` is extension-internal (UiToSw), `maintenanceReport` lives in
`storage.local`, and the Settings default rides on `getSettings()`'s spread. `git diff
backend/` and `git diff ai-service/` stay empty for the whole round.

## Risks / open edges

- The -1 ungrouped test is verified against `chrome.tabGroups.TAB_GROUP_ID_NONE` in the official
  docs and pinned by the E2E; if a Chromium build differs, the archive simply never fires (the
  plan treats a groupId missing from the title map as unknown -> no touch), so the failure mode
  is inert, not destructive.
- Grouping tabs that sit in different windows is avoided by partitioning per window, so the
  cross-window behaviour of `tabs.group` is never depended on.
- After archiving, the row reappears in the stale list only when the tab leaves the `Archived`
  group while still older than the threshold - which is the correct nag, because then the user
  has deliberately un-archived it and still has not touched it.

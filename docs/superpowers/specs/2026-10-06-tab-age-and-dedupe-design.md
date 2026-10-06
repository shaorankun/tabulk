# P3 Design Spec — Tab Age: Dedupe + Stale Archive

**Date:** 2026-10-06
**Phase:** P3 of the 5-feature roadmap
**Goal:** "I have 74,310 tabs. Which of these have I not opened in a month, and why do I have the same page three times?"

---

## 1. Decisions (settled during brainstorm)

| ID | Decision | Reason |
|---|---|---|
| P3-D1 | **Maintenance panel** in the manager (Modal, like Settings/Help), opened from topbar icon + command palette | Dedicated surface, no clutter in the session view |
| P3-D2 | **Duplicates grouped visually**: keep tab shown normally, rest greyed-out, "Remove N duplicates" per cluster | The user sees clusters, not a flat list; one click per cluster |
| P3-D3 | **Stale threshold configurable**: 7d / 14d / 30d / 60d / never (default 30d) in Settings | Different users have different tolerances |
| P3-D4 | **Sweep runs on every CAPTURE_NOW / GET_SESSION**, no `chrome.alarms` | Piggybacks on existing sync; the sweep is a pure comparison, O(N) on the session's tabs |
| P3-D5 | **Both `lastAccessedAt` and `accessCount` on the backend** `Tab` model. `lastAccessedAt` comes from `chrome.tabs.Tab.lastAccessed`; `accessCount` incremented on every sync where the tab is present | `lastAccessedAt` is the column P4 cross-session search needs; `accessCount` is cheap and useful for ranking |
| P3-D6 | **URL normaliser is a pure function in the extension** (`shared/engine/normaliseUrl.ts`). Dedupe is resolved client-side by comparing normalised forms. The backend stores the raw URL as before | No backend change beyond the two new columns; the normaliser is heavily unit-tested |

## 2. Backend Changes

### 2.1 Migration

Add two nullable columns to `Tab`:

```prisma
model Tab {
  // ... existing fields ...
  lastAccessedAt DateTime?
  accessCount    Int       @default(0)
}
```

Both nullable so the migration is safe on 74k existing rows (they get `null` / `0`). No backfill needed — the next capture fills them in.

### 2.2 Sync DTO

`SyncTabInput` gains one optional field:

```typescript
export interface SyncTabInput {
  title: string;
  url: string;
  favIconUrl?: string;
  groupTitle?: string;
  lastAccessedAt?: string;  // ISO 8601, optional
}
```

The controller DTO (`sync.controller.ts`) adds the same field with `@IsOptional() @IsISO8601()`.

### 2.3 Sync Service

In `syncTabs`:

- **On refresh** (existing URL): set `lastAccessedAt` to the incoming value (if present), increment `accessCount` by 1.
- **On create** (new tab): set `lastAccessedAt` to the incoming value (if present), set `accessCount` to 1.

Both inside the existing transaction. The `accessCount` increment is `{ increment: 1 }` via Prisma's atomic operation.

### 2.4 Session Response

`BackendTab` (returned by GET `/sessions/:id`) gains the two new fields. They are optional in the TypeScript type so the extension doesn't break when the backend hasn't been updated yet:

```typescript
export interface BackendTab {
  id: string;
  title: string;
  url: string;
  favIconUrl?: string;
  groupId: string;
  lastAccessedAt?: string;
  accessCount?: number;
}
```

The session query (`sessions.service.ts`) already does `include: { groups: { include: { tabs: true } } }` — Prisma will include the new columns automatically.

## 3. Extension Changes

### 3.1 Capture

`captureWindow()` reads `chrome.tabs.Tab.lastAccessed` (epoch ms, available with the `tabs` permission the manifest already declares) and converts it to ISO 8601:

```typescript
// In the CapturedTab loop:
lastAccessedAt: t.lastAccessed
  ? new Date(t.lastAccessed).toISOString()
  : undefined,
```

`CapturedTab` type gains `lastAccessedAt?: string`.

### 3.2 URL Normaliser

New file: `extension/src/shared/engine/normaliseUrl.ts`

Pure function `normaliseUrl(url: string): string`:
1. Parse with `new URL(url)`
2. Remove the fragment (`hash = ''`)
3. Remove `utm_*` query params
4. Sort remaining query params (deterministic)
5. Remove trailing slash from pathname (unless pathname is `/`)
6. Lowercase hostname (already done by URL constructor)
7. Return `url.toString()`

Edge cases:
- Invalid URL → return the original string unchanged
- `about:`, `chrome://` → return unchanged (they never reach the normaliser because capture filters to `http(s)` only, but the function is defensive)

Test file: `normaliseUrl.test.ts` — heavily tested, this is the core of dedupe correctness.

### 3.3 Sweep (Maintenance Engine)

New file: `extension/src/shared/engine/maintenance.ts`

```typescript
export interface DuplicateCluster {
  normalisedUrl: string;
  keep: BackendTab;           // most recently accessed
  duplicates: BackendTab[];   // the rest, sorted by lastAccessedAt desc
}

export interface MaintenanceReport {
  duplicates: DuplicateCluster[];
  staleTabs: BackendTab[];
  staleThresholdDays: number;
  generatedAt: number;        // epoch ms
}

export function runMaintenance(
  groups: BackendGroup[],
  staleThresholdDays: number,
  now?: number,
): MaintenanceReport;
```

Logic:
1. Flatten all tabs from all groups
2. Group by `normaliseUrl(tab.url)` → clusters of size > 1 are duplicates
3. In each cluster, the tab with the latest `lastAccessedAt` is the "keep"; the rest are duplicates
4. Tabs with `lastAccessedAt` older than `now - thresholdDays * 86400000` are stale (if threshold is `-1` / "never", skip)
5. A tab that is both duplicate and stale appears in both lists

Pure function, no side effects, no Chrome API. Test file: `maintenance.test.ts`.

### 3.4 Integration into Handlers

In the `CAPTURE_NOW` and `GET_SESSION` handlers, after the session data is fetched:

```typescript
const report = runMaintenance(session.groups, settings.staleThresholdDays);
await chrome.storage.local.set({ maintenanceReport: report });
```

The Maintenance panel reads `maintenanceReport` from `storage.local` and subscribes to changes.

### 3.5 Settings

`Settings` type gains:

```typescript
staleThresholdDays: 7 | 14 | 30 | 60 | -1;  // default: 30
```

Settings panel gains one `<select>` row for "Stale tab threshold".

### 3.6 Maintenance Panel (UI)

New file: `extension/src/manager/MaintenancePanel.tsx`

Opened via:
- Topbar icon (a broom or wrench icon, next to the Settings gear)
- Command palette: `action:maintenance` → label from catalog

Uses the shared `Modal` component at the default size (same as Settings/Help).

**Layout:**

```
┌─────────────────────────────────────────┐
│  Maintenance                        [X] │
├─────────────────────────────────────────┤
│  Duplicates (12)          [Remove all]  │
│  ┌───────────────────────────────────┐  │
│  │ example.com/page                  │  │
│  │  ✓ Tab title (Group A) — keep     │  │
│  │  ✗ Tab title (Group B) — greyed   │  │
│  │  ✗ Tab title (Group C) — greyed   │  │
│  │              [Remove 2 duplicates]│  │
│  └───────────────────────────────────┘  │
│  ┌───────────────────────────────────┐  │
│  │ another.com/path                  │  │
│  │  ...                              │  │
│  └───────────────────────────────────┘  │
├─────────────────────────────────────────┤
│  Stale (45, >30 days)     [Archive all] │
│  ┌───────────────────────────────────┐  │
│  │ 🌐 Old page title                │  │
│  │    Last accessed: 2026-08-15      │  │
│  │    Group: Research    [Archive]   │  │
│  └───────────────────────────────────┘  │
└─────────────────────────────────────────┘
```

**Actions:**
- "Remove N duplicates" per cluster → sends `TAB_DELETE` for each duplicate tab id
- "Remove all duplicates" → sends `TAB_DELETE` for all duplicate tabs across all clusters
- "Archive" per stale tab → sends `TAB_DELETE` for that tab id
- "Archive all" → sends `TAB_DELETE` for all stale tabs

After any action, re-runs `GET_SESSION` which triggers a new `runMaintenance` and updates the report.

### 3.7 i18n

New catalog keys (both `en` and `vi`):

- `maintenance.title` — panel title
- `maintenance.duplicates` — "Duplicates" section heading
- `maintenance.duplicatesCount` — "{count} duplicates" (plural)
- `maintenance.removeAll` — "Remove all"
- `maintenance.removeDuplicates` — "Remove {count} duplicates"
- `maintenance.keep` — "Keep" label
- `maintenance.stale` — "Stale tabs" section heading
- `maintenance.staleCount` — "{count} stale" (plural)
- `maintenance.archiveAll` — "Archive all"
- `maintenance.archive` — "Archive"
- `maintenance.lastAccessed` — "Last accessed: {date}"
- `maintenance.noDuplicates` — empty state
- `maintenance.noStale` — empty state
- `settings.staleThreshold` — Settings label
- `palette.maintenance` — command palette label

## 4. Contract Boundary

| Surface | Change |
|---|---|
| Sync DTO (`POST /sessions/:id/sync`) | +1 optional field `lastAccessedAt` on each tab |
| Session response (`GET /sessions/:id`) | +2 optional fields `lastAccessedAt`, `accessCount` on each tab |
| Extension `CapturedTab` | +1 optional field `lastAccessedAt` |
| Extension `BackendTab` | +2 optional fields `lastAccessedAt`, `accessCount` |
| Extension `Settings` | +1 field `staleThresholdDays` |
| Extension protocol | No new message types — actions use `TAB_DELETE` |
| Extension storage | +1 key `maintenanceReport` in `storage.local` |

## 5. What This Phase Does NOT Do

- **Cross-session dedupe** — P3 is within one session. P4's cross-session search will enable cross-session dedupe naturally.
- **Auto-close** — the extension suggests, the user decides. No tab is closed without a click.
- **Backfill `lastAccessedAt`** — existing tabs get `null`; the next capture fills them. A tab that was never captured after P3 ships will not appear in the stale list (null is "unknown", not "old").
- **New backend endpoints** — P4 adds the search scope; P3 only adds columns and passes data through.

## 6. Risk

**Medium.** The migration touches 74k rows but only adds nullable columns with defaults, which Postgres handles as metadata-only (no table rewrite). The normaliser is the correctness-critical piece and gets heavy unit testing. The sweep is a pure function with no side effects.

# RAM savings dashboard - design

Date: 2026-10-27
Status: design approved in chat (estimator, net model, batch flush, API, UI direction)

## Goal

Prove the product's effect instead of only managing tabs: show how much RAM Tabulk has
freed over time. The manager gains a dedicated dashboard view (reachable from the topbar and
the command palette) that renders an estimate of the memory released by closing or suspending
tabs, net of tabs the user opened again. The backend owns the arithmetic and the history, so
the number is auditable, aggregation can change without a migration, and retries cannot
double-count.

Success is a user opening the dashboard and understanding, within two seconds: how much has
been freed in total, how much today, and what the trend and the top sources are - with an
honest label that the figures are estimates, not measured RSS.

## Non-goals

- No real RSS measurement: Chrome exposes no per-tab memory. `chrome.system.memory` only
  reports whole-machine memory, and `chrome.processes` is dev-channel only. No new permission
  is added.
- No historical backfill: events start being recorded when this version runs. Older sessions
  are not retroactively counted.
- No per-event history view, no CSV/JSON export, no undo for a savings record, no push/email
  reports, no multi-device merging.
- No savings for grouping-only actions (sort, archive move, split) - nothing is freed.
- No measured-vs-estimated comparison chart.

## Decisions (to be recorded in docs/decisions.md as R1-R9)

- **R1** Estimate by domain, deterministic, in the extension; the estimate is stored with the
  event so later table changes do not rewrite history.
- **R2** Net, not gross: a `reopen` event reverses the newest un-reversed positive event for
  the same url on the backend (a marker, not a negative amount).
- **R3** Batch: the extension queues events in `storage.local` and flushes them after a
  successful capture/sync and when the dashboard opens. Client-generated uuid ids make the
  endpoint idempotent.
- **R4** Daily buckets are computed in the user's timezone via `tzOffsetMinutes`, not UTC.
- **R5** The dashboard is its own view inside the manager, not a modal; the rail stays and a
  rail click returns to the sessions view.
- **R6** No charting dependency: the chart is a hand-written SVG component.
- **R7** Retention is 365 days, pruned opportunistically on insert (same pattern as
  `operationLog`).
- **R8** The local queue is capped at 2,000 events; the oldest are dropped.
- **R9** Recording savings is best-effort and never blocks or fails the action it describes:
  events are enqueued after the Chrome call succeeded, and queue/flush errors are swallowed
  (the action's own error surface stays untouched).

## Estimator

`extension/src/shared/engine/ramEstimate.ts` (pure, no chrome calls):

```ts
export interface EstimateInput { url: string; discarded?: boolean }
export function estimateTabMb(input: EstimateInput): number | null
```

Returns `null` for a url that is not http(s) (chrome://, file://, extension pages). Otherwise
matches the hostname against an ordered rule table (first match wins, suffix match on a dot
boundary) and returns the live MB, or the suspended MB when `discarded` is true. Result is
clamped to [20, 500].

| Hosts (suffix match)                                                        | Live | Suspended |
| --------------------------------------------------------------------------- | ---- | --------- |
| youtube.com, youtu.be, netflix.com, twitch.tv, vimeo.com, meet.google.com, zoom.us | 320  | 40        |
| figma.com, notion.so, docs.google.com, miro.com, canva.com, airtable.com     | 220  | 35        |
| x.com, twitter.com, facebook.com, instagram.com, reddit.com, tiktok.com, linkedin.com | 200  | 30        |
| mail.google.com, outlook.com, outlook.office.com                            | 150  | 25        |
| github.com, gitlab.com, stackoverflow.com                                   | 140  | 25        |
| anything else                                                               | 90   | 20        |

The table lives in one exported constant (`DOMAIN_ESTIMATES`) so the tests and the "How it is
calculated" card can describe the same source. The UI must never present these numbers as
measured memory; the copy says estimate in both the eyebrow and the method card.

## Events and capture points

Three kinds, all carrying `mb` >= 0; the backend applies the meaning:

- `close` - the tab was closed (RAM released).
- `suspend` - the tab was discarded and still exists.
- `reopen` - the tab was opened or woken again; `mb = 0`, it only reverses a positive event.

Recording helper in the background (not a message): `recordSavings(kind, tabs)` where `tabs`
are `{ url, discarded? }`. It never throws, skips non-http urls and tabs without a url, and
appends to the queue. Domain is derived with `new URL(url).hostname`.

Capture points (inside existing handlers, after the Chrome action succeeded):

| Action | Kind | Tabs |
| --- | --- | --- |
| `CLOSE_TO_SAVE` | close | the tabs it removed |
| cleanup during `GET_SESSION` / `CAPTURE_NOW` (`planCleanup` result) | close | removed tabs |
| `TAB_CLOSE_DUPES` | close | duplicate copies it closed (keeper excluded) |
| `TAB_DELETE` live copies (W18) | close | open copies it closed |
| `LOAD_SESSION` close phase | close | `plan.close` |
| `LOAD_SESSION` open phase | reopen | tabs it created |
| `RESTORE` / `RESTORE_TABS` | reopen | urls it opened |
| `executeRestore` discard phase | suspend | tabs it discarded |
| `ACTIVATE_TAB` on a tab with `discarded === true` | reopen | that tab |
| `CLIENT_UNDO` / `CLIENT_HISTORY_STEP` | close or reopen | tabs the inverse removed or created |
| `ARCHIVE_STALE`, `SORT_SESSION`, `GROUP_SPLIT`, renames, moves | none | grouping only |

`ACTIVATE_TAB` decides the reopen from the `tabs.query` snapshot it already reads to find the
target (`target.discarded === true`), which is the pre-activation state - no extra API call.

`executeRestore` currently returns only the cursor and discards internally, so it gains an
optional `onSuspended?: (tabs: { url: string; tabId: number }[]) => void` option, invoked
once per chunk right after the discard calls resolve (only the tabs that were actually
discarded). The three handlers that call it (`LOAD_SESSION`, `RESTORE`, `RESTORE_TABS`)
pass a callback that enqueues `suspend` events. This keeps the engine free of storage access
and testable with the existing adapter mock.

`CLIENT_UNDO` / `CLIENT_HISTORY_STEP` record by comparing the current tab set before and
after the inverse: ids that appeared are `reopen`, ids that disappeared are `close`; the
`stale-archive` kind moves tabs between groups only and records nothing.

## Queue and flush

- `storage.local.savingsQueue`: `SavingsEvent[]`, each
  `{ id: uuid, kind: 'close' | 'suspend' | 'reopen', url, domain, mb, occurredAt: epoch ms }`.
- Append with the existing `updateBindings`-style serialization (a module-level promise chain)
  so concurrent handlers cannot lose an append. Cap 2,000, oldest dropped.
- Flush (background): read the queue, sort by `occurredAt` ascending, send in chunks of 500 via
  `apiClient.postSavings(token, chunk)`; on success remove exactly the flushed ids; on any
  error keep the rest (including the failed chunk) and stop. No token -> keep the queue.
- Triggers: after a successful `CAPTURE_NOW` / `SYNC_FLUSH` (where a token is already in hand),
  after a successful dashboard load request, and on the existing capture alarm when the queue
  is non-empty.
- New messages: `FLUSH_SAVINGS` -> `{ ok, sent? }` (never surfaces an error toast; dashboard
  reads its data separately) and `GET_SAVINGS { days, tzOffsetMinutes }` -> the summary from
  the backend, forwarded unchanged, plus `{ ok: false, error }` mapping.

## Backend

New module `backend/src/savings/` (`savings.module.ts`, `savings.controller.ts`,
`savings.service.ts`, `dto/post-savings.dto.ts`, `dto/summary-query.dto.ts`) registered in
`AppModule`, JWT-protected like every other module.

### Model (Prisma)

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

`User` gains `savingsEvents SavingsEvent[]`. One migration; no data backfill.

### `POST /savings/events`

Body `{ events: SavingsEventInput[] }` with 1..500 entries. Validation: `id` uuid, `kind` in
the three values, `url` http(s) URL, `domain` non-empty <= 255, `mb` 0..1000, `occurredAt` ISO
date string not in the future by more than an hour. The whole batch is rejected with 400 when
any entry is invalid (the extension only sends well-formed events; partial acceptance would
hide a bug).

Processing in one transaction, events sorted by `occurredAt` ascending:
1. `create` the event; a P2002 on the client id means a retry -> count as duplicate, skip.
2. For `reopen`: find the newest event for `(userId, url)` with `kind in (close, suspend)` and
   `reversed = false`; set `reversed = true`; count it. No match -> ignore (a tab that predates
   the feature, not an error).

Response 201 `{ accepted, duplicates, reversed }`. After the transaction, prune
`occurredAt < now - 365d` for that user, fire-and-forget (same shape as operations pruning).

### `GET /savings/summary`

Query: `days` default 30 (1..365), `tzOffsetMinutes` default 0 (-840..840; the client sends
`-new Date().getTimezoneOffset()`, so Vietnam sends 420).

Response:

```ts
{
  totalMb: number;      // all time, positive events not reversed
  todayMb: number;      // local day containing "now"
  last7Mb: number;      // local days now-6..now
  firstEventAt: string | null; // ISO; drives the "since" line
  daily: Array<{
    date: string;            // YYYY-MM-DD in the request's timezone
    savedMb: number;         // closedMb + suspendedMb, net
    closedMb: number;        // closed tabs only
    suspendedMb: number;     // suspended tabs only
    closed: number;          // event counts, for the tooltip
    suspended: number;
    reversed: number;
  }>;
  topDomains: Array<{ domain: string; savedMb: number; tabs: number }>;
}
```

- Net rule: only `kind in (close, suspend) AND reversed = false` contributes MB. `reopen` rows
  and reversed rows contribute 0.
- `daily` always returns exactly `days` buckets, oldest first, zero-filled; grouping uses
  `date_trunc('day', "occurredAt" + tzOffset)` via `$queryRaw`, so the browser needs no second
  pass. `reversed` counts the reversal markers that fell on that local day.
- `topDomains`: top 5 by `savedMb`, same net rule, plus the number of contributing tabs.
- Every query filters `userId`.

## Dashboard UI

`extension/src/manager/SavingsDashboard.tsx` + a small SVG chart component
(`SavingsChart.tsx`, same folder). Pure data comes from `GET_SAVINGS`; the view owns the
range state and the retry.

Navigation: `App.tsx` gains `view: 'sessions' | 'savings'`. A topbar icon button with the
accessible name from `savings.title` toggles the view and shows a pressed state; the palette
gets `action:savings`; selecting a session in the rail sets the view back to `sessions`. The
rail is not hidden.

Layout, desktop:

- Eyebrow `RAM SAVINGS - ESTIMATE` (uppercase, small, letter-spaced).
- Hero: `approx. 4.8 GB` in mono tabular numerals (~48px), a smaller today delta next to it,
  then a muted line: "freed and not reopened - since <first event date>".
- Chart card: text-link range switcher (7 / 30 / 90 days, active underlined in
  `--accent-ink`), stacked daily bars (closed on `--accent`, suspended on `--swatch-blue`),
  dashed `color-mix(in srgb, var(--muted) 18%, transparent)` gridlines, labels for the first
  and last date, a legend of two swatches.
- Two cards below: "Top domains" (5 rows, domain, thin proportional bar, MB right) and
  "How this is calculated" (three short lines: domain estimate, suspended tabs still count a
  little, reopening cancels the saving).
- No gradients, shadows, glass, donuts or 3-D. Card surface is `--bg-2` with the existing 1px
  border and radius. Numerals use the mono font/tabular numbers.

Interaction and accessibility:

- Each bar is a focusable `<button>` with `aria-label` = date + total MB + counts; a tooltip
  appears on hover and focus. The chart has `role="img"` with a summary `aria-label` and a
  visually hidden table of the same data for screen readers.
- Range switch is a group of text buttons with `aria-pressed`; a change refetches with the new
  `days` (no client-side recompute).
- Bars animate `scaleY` 180ms on mount/range change unless `prefers-reduced-motion: reduce`.
- 400px window: hero wraps, today delta moves below, chart bars shrink (no horizontal scroll),
  the two cards stack - the existing responsive E2E is extended with this view.

States: loading (existing skeleton pattern, three blocks), error (`ErrorState` with retry, copy
from `errorMessage`), empty (`0 MB`, dashed chart placeholder, "Close tabs to start saving" +
a button that returns to sessions). No fabricated numbers.

Catalog keys (en + vi) under `savings.*` and `palette.savings`: title, estimate, totalLabel,
since, today, range7, range30, range90, chartAria, legendClosed, legendSuspended, topDomains,
tabsCount, methodTitle, methodBody, emptyTitle, emptyBody, emptyAction, errorRetry. Numbers
are formatted with `Intl.NumberFormat` and a small unit helper (MB below 1000, GB above, one
decimal).

## Error handling

- The background recording helper can never throw into a handler; a failed enqueue is ignored
  (R9).
- Flush never toasts. A dashboard load failure shows `ErrorState` with the mapped backend error
  and a retry; the retry calls `FLUSH_SAVINGS` first, then `GET_SAVINGS`.
- `GET_SAVINGS` maps a missing token to `not-authenticated`, a network failure to
  `queued-offline`, and any other failure to the new `savings-load-failed` code, which
  `errorMessage` renders through the new `error.savingsLoadFailed` catalog key.
- Backend `POST` is idempotent; a retried chunk cannot inflate totals.

## Testing

- Estimator: table cases per host family, suffix boundary (`notyoutube.com` is not YouTube),
  unknown host, non-http urls, discarded vs live, clamp.
- Queue: append, cap drops oldest, flush success removes exactly the sent ids, failure keeps
  them, chunks of 500 in `occurredAt` order, no token keeps the queue.
- Handlers: one test per capture point asserting the enqueued kinds/urls and that the action's
  own response is unchanged; ACTIVATE_TAB records only when the tab was discarded; grouping
  actions record nothing.
- Backend unit: reversal picks the newest un-reversed positive for the same url; duplicate ids
  are skipped; another user's event is never reversed; summary net excludes reversed and
  reopen rows; bucket fill and `tzOffsetMinutes` shift the day correctly; days/tz clamp; prune
  called after insert.
- Backend e2e: post batch -> summary totals; repeat the same batch -> unchanged; reopen lowers
  the total and raises `reversed`; second user sees zeros; 400 for a bad kind and for 501
  events; the timezone parameter moves an event across the day boundary.
- Manager: totals and dates render, bar count equals the range, switching range refetches with
  the right `days`, empty state, error + retry, topbar toggle returns to sessions, palette
  command opens the view, `styles.test.ts` guard for the new chart rules and dark tokens.
- Playwright: seed events through the API for the e2e user, open the manager, toggle the
  dashboard, assert the hero total and the number of bars, switch to 7 days, assert the empty
  state for a user with no events, and the 400px layout (no horizontal scroll).
- Gate: extension jest + tsc + build + Playwright 26+; backend vitest + e2e + lint + tsc; guard
  clean; backend/ai-service diff for ai-service empty.

## Risks

- Estimates will not match Activity Monitor; the UI says estimate everywhere and the method
  card explains the model. Misreading it as measured RSS is the main product risk.
- The queue is best-effort: a browser crash between the action and the flush loses those
  events. Acceptable for a dashboard; the action itself is unaffected.
- `ACTIVATE_TAB` reopens are only detectable while the tab is still discarded; a tab woken by
  another extension or by navigation is not counted, so the net figure can be slightly
  optimistic.
- 365-day retention bounds growth; heavy users can still add tens of thousands of rows, so the
  indexes above are part of the design, not a later optimisation.

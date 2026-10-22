# Tab ordering: same-domain neighbours, manual reorder, order-preserving load (2026-10-20) - Design

Status: draft for user review. Round prefix: `TO` (tab ordering). This round adds the first
user-controlled *order* the product has ever had: until now a group's tab order was whatever
Postgres happened to return, and every consumer (manager, restore, load) inherited it.

## Goal

A session's tabs have an explicit, persisted order:

1. The manager shows tabs in that order inside each group.
2. The user can move a tab up/down **within** its group and drag it into **another** group at a
   chosen position.
3. The user can press **Sort** on a single group to move tabs that share a domain next to each
   other.
4. Loading or restoring a session opens the new tabs in exactly that order.
5. Auto-capture never disturbs an order the user set (user ruling, 2026-10-20).

## Why this round

The request came from real use: sessions hold hundreds of tabs across many groups, and a group is
an alphabetical accident of sync time. Grouping by site is how people actually think ("all my
YouTube tabs together"), and the manager is where they curate it. The load path already creates
tabs in array order, so the only missing piece is a stable, persisted order and two write paths.

## Context (verified 2026-10-20)

- `backend/prisma/schema.prisma` `Tab` has `createdAt` but **no** `position`; `Session.findOne`
  includes `groups: { include: { tabs: true } }` with no `orderBy`, and `GroupsService` reads tabs
  the same way. This is the documented root cause of the P2b Playwright flake ("the DOM's first row
  is whatever Postgres returned").
- `restore.ts` `planRestore` builds one plan entry per group in `session.groups` order and
  `executeRestore` creates tabs in `g.urls` order in chunks, grouping as it goes - so ordering is
  already "whatever the arrays contain".
- `planLoad`/`executeLoad` (session-workspace round) reuse an open tab by url and open the rest in
  list order.
- `TAB_MOVE` -> `PATCH /tabs/:id { groupId }` only appends to the target group
  (`prisma.tab.update` with no position concept).
- `GroupRow` has a "select several tabs + Move to..." dropdown for cross-group moves; there is no
  drag and drop anywhere in the manager.
- `shared/engine/normaliseUrl.ts` normalises query params for duplicate detection; it does not
  expose a hostname/domain helper.
- The search endpoint orders by vector distance / relevance and must stay that way.

## Decisions

### TO1 - `Tab.position` is a per-group integer, renumbered on reorder

`position Int @default(0)` on `Tab`, index `@@index([groupId, position])`. Positions are relative
to the group and are renumbered to a dense `0..n-1` range by the two paths that set an order:
reordering a group and moving a tab. A delete or a split can leave holes - renumbering a whole
group for one removal would turn every delete into an N-row write - and nothing depends on
density. Reads always sort `position`, then `createdAt`, then `id` - the final two keys make the
order total even if two rows ever share a position (sync race, manual SQL).

### TO2 - Migration backfills from arrival order

The migration sets `position` with
`ROW_NUMBER() OVER (PARTITION BY "groupId" ORDER BY "createdAt", id) - 1`, i.e. the order rows were
created in. The old screens had no `ORDER BY`, so there is no exact "same order as before" to
preserve - the backfill gives one stable, sensible order instead of a reshuffle.

### TO3 - Capture appends, never reorders (user ruling)

`sync` behaviour, all inside the existing transaction:

- A **new** tab gets `max(position) + 1` in its resolved group.
- A **known** tab that only changed title/favicon keeps its position.
- A **known** tab whose Chrome group title changed (P2b `toMove`) moves to the **end** of the
  resolved group and the source group is renumbered.
- A group created by sync starts at `0`.

Consequence, accepted: reordering tabs in Chrome itself does not flow into the session; the saved
order wins. That is what makes a manual order durable across the next capture.

### TO4 - `PATCH /groups/:id/order { tabIds }` reorders a whole group atomically

- Body: `tabIds: string[]`, which must be a **permutation of the group's current tab ids** (every
  id exactly once, nothing foreign). Anything else is `400 order-mismatch`, so a stale client can
  never silently drop or duplicate a tab.
- Implementation: one transaction; verify group ownership and membership, then update each row's
  position to its index. `204 No Content` on success (house style for writes with no body;
  `PATCH /tabs/:id` keeps returning the tab).
- Used by drag-within-group and by Sort.

### TO5 - `PATCH /tabs/:id` gains an optional `position`

`{ groupId?, position? }`:

- `position` absent or `>=` the target length -> append (today's behaviour), so the existing Move
  dropdown and its tests keep working unchanged.
- `position` given -> insert at that index: rows at `>= position` shift down by one, the source
  group is renumbered. One transaction, ownership checked on both groups.
- Still returns the moved `BackendTab` (now including `position`).
- `groupId` missing means "same group", which is how a single-tab drop inside a group could be
  expressed - the UI uses `GROUP_ORDER` for that, but the API allows it.

### TO6 - Domain grouping is a pure extension-side rule, no new dependency

`shared/engine/domain.ts` exports `domainKey(url): string`:

- Parse with `new URL`; use `hostname.toLowerCase()`, strip a leading `www.`.
- Recognised multi-label public suffixes (small, documented list: `co.uk`, `org.uk`, `ac.uk`,
  `com.au`, `net.au`, `co.jp`, `co.kr`, `co.in`, `co.nz`, `com.br`, `com.mx`, `com.cn`, `com.sg`)
  keep three labels; everything else keeps the last two (`music.youtube.com` -> `youtube.com`).
- `localhost`, IP literals and non-http(s) schemes fall back to the full host (or the raw string
  when the url does not parse), so they simply never merge with anything.
- Rationale for not adding `tldts`: the list is 13 strings, the failure mode of an unknown suffix
  is "one extra boundary between two sites", and the project's dependency budget is deliberately
  small (ponytail ruling, same as the palette matcher).

`planDomainSort(tabs)` returns the tabs in a **stable** order: domains are ordered by their first
appearance in the incoming array, and tabs of one domain keep their current relative order. A
first-appearance rule keeps "the tab I put first stays near the top" true; alphabetical order would
reshuffle an entire group the first time a new site appears.

### TO7 - UI: native drag and drop, plus a per-group Sort button

- A drag **handle** on each `TabRow` (the row text stays selectable); HTML5 DnD, no library.
- Dropping on a row's upper/lower half inserts before/after it; dropping on the group's empty tail
  appends. Dropping inside the same group sends `GROUP_ORDER` with the recomputed id list; dropping
  into another group sends `TAB_MOVE { id, groupId, position }`.
- A distinct drop style (insertion line) while dragging, and `Esc`/drop-outside cancels.
- Group header gains a small **Sort** icon button, same family as the existing group actions that sends `GROUP_ORDER` with `planDomainSort(group.tabs)` ids. Hidden when the group has
  fewer than 2 tabs.
- The existing multi-select + "Move to..." dropdown stays as the non-drag path (and the only path
  for keyboard users for now).
- After any write the UI relies on the existing `sessionTouchedAt` -> `GET_SESSION` refetch. No
  optimistic local reordering: one source of truth, and the round's other scenes already prove the
  refetch is fast.

### TO8 - Load/reuse keeps Chrome-side positions; only new tabs follow the order

On Load, tabs already open are reused in place; the rest are created in list order. `chrome.tabs.move`
is not used to shuffle the window. Accepted trade-off from the user decision: the absolute window
order can differ if a reused tab was already sitting elsewhere, but nothing jumps in front of the
user.

### TO9 - Group order is pinned too, so restore is deterministic

`Session.findOne` and the sync read paths order groups `createdAt asc, id asc` (a total order).
Without this, the order in which groups are restored is still Postgres' choice even when tab order
is fixed. No API shape change.

### TO10 - No undo, no cross-session order, no group sorting

Reordering is a low-risk, instantly reversible action (drag it back), and logging every drop would
flood the operation log and the client history. Cross-session ordering, sorting groups themselves,
"auto-sort on capture", and order-aware search results are out of scope. Recorded rather than
deferred silently.

## Data model

```prisma
model Tab {
  // ...existing fields
  position Int @default(0)
  @@index([groupId, position])
}
```

Migration in two statements: `ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0` and the
`ROW_NUMBER()` backfill (TO2), then the index.

## API contract (backend <-> extension, changed together)

| Method | Path | Body | Response |
|---|---|---|---|
| PATCH | `/groups/:id/order` | `{ tabIds: string[] }` | `204` |
| PATCH | `/tabs/:id` | `{ groupId?: string; position?: number }` | `BackendTab` |

Errors: `400 order-mismatch` (TO4 body not a permutation), `403` not the owner, `404` group/tab
gone. `position` must be an integer `>= 0` (`@IsInt @Min(0)`, optional).

`BackendTab` gains `position: number` (required in responses; the extension's stored `BackendTab`
type marks it optional so an old cached session still type-checks).

## Extension contract

- `protocol.ts`: `{ type: 'GROUP_ORDER'; groupId: string; tabIds: string[] }`; `TAB_MOVE` gains
  `position?: number`.
- `apiClient`: `reorderGroup(token, groupId, tabIds)` and `moveTab(token, id, groupId, position?)`.
- `handlers.ts`: both write `sessionTouchedAt` on success (so the manager and the popup refresh);
  `GROUP_ORDER` resolves the session id from the group for the marker.

## Data flows

- **Drag within a group**: `GROUP_ORDER(ids)` -> backend sets positions -> `sessionTouchedAt` ->
  refetch -> new order rendered.
- **Drag into another group**: `TAB_MOVE { id, groupId, position }` -> backend moves + renumbers
  source and target -> `sessionTouchedAt` -> refetch.
- **Sort**: `planDomainSort(group.tabs)` in the manager -> `GROUP_ORDER(ids)` -> same refetch.
- **Capture**: new tabs appended; existing unchanged; Chrome-group moves go to the end (TO3).
- **Load/restore**: backend returns tabs sorted -> `planRestore`/`planLoad` inherit it -> new tabs
  open in order (TO8).

## Error handling

- `order-mismatch` and any other backend failure surface as the standard error toast/alert path
  already used by `GroupRow` (the round adds no new copy beyond one catalog key for the mismatch
  and one for a drag that fails).
- A drop that arrives after another client changed the group -> `400` -> refetch, no local state
  change.
- A `TAB_MOVE` to a group deleted meanwhile -> `404` -> toast + refetch.

## Testing

### Backend unit

- create appends `max+1`; delete does not renumber on its own (documented gap-free behaviour) but a
  later reorder normalises.
- `reorder`: happy path sets `0..n-1`; non-permutation (missing, duplicate, foreign id) -> 400; no
  writes on validation failure.
- `move` with position: insert at index shifts the tail; `position` absent appends; moving within
  the same group to a lower index; cross-group; ownership on both groups.
- sync: new tab appended; known tab keeps position; `toMove` appends to target (assert positions).
- `findOne` orders groups and tabs (TO9, TO1).

### Backend e2e

- Create a session via the sync path, reorder via `PATCH /groups/:id/order`, read it back and assert
  the array order.
- Move a tab across groups at index 1 and assert both groups' arrays.
- `400 order-mismatch` leaves the stored order untouched.
- Another user's token -> 403, and group order untouched.

### Extension unit (Jest)

- `domainKey` table: `www.youtube.com`/`m.youtube.com`/`music.youtube.com` -> `youtube.com`;
  `a.b.example.co.uk` -> `example.co.uk`; `localhost`; `127.0.0.1`; an unparseable string; an
  uppercase host.
- `planDomainSort`: first-appearance order, stable within a domain, single tab, empty group.
- `GroupRow` DnD wiring in jsdom: jsdom has no `DataTransfer`, so the test passes a stub object
  carrying `setData/getData`; assert `GROUP_ORDER` ids and the `TAB_MOVE` payload for a cross-group
  drop, and that the Sort button sends `planDomainSort`'s ids (mock the shared rule, as the P2
  swatch test does).
- `apiClient.reorderGroup` / `moveTab` request shapes; handlers tests for `sessionTouchedAt`.

### E2E (Playwright, real drag)

- `e2e/order.spec.ts`: seed a group through the sync API with three tabs out of order; drag the
  third above the first with `dragTo`; assert the manager's rendered order and then assert the
  **restored window's tab order** (a second scenario) matches it.
- Cross-group drag: two groups, drag one tab into the other at the top, assert both group sections.
- Sort: seed `a.com`, `b.com`, `a.com`, press Sort, assert `a.com` tabs are adjacent in the persisted
  order (read back via the service worker rather than only the DOM, so the pin is on data).
- All assertions read the real browser/backend; nothing mocked.

### Mutation proofs to run

- Remove the `ORDER BY position` -> the reorder e2e fails.
- Remove the `>= position` shift -> the insert-at-index test and the cross-group e2e fail.
- Make `planDomainSort` alphabetical -> the sort e2e fails (first-appearance fixture).
- Drop the permutation check -> the 400 test fails.

### Verification gate

extension `npx jest` + `npx tsc --noEmit` + `npm run build` + `npx playwright test`;
backend `npm test` + `npm run test:e2e` + `npm run lint` + `npx tsc --noEmit`;
`node scripts/check-english.mjs` + `node scripts/check-english.test.mjs` from the repo root.
Backend container must be rebuilt before the e2e (`docker compose build backend`; stale-container
trap recorded in the P3/P5 rounds).

## Files touched (expected)

- `backend/prisma/schema.prisma`, new migration
- `backend/src/tabs/tabs.service.ts`, `tabs.controller.ts`, `dto/*`
- `backend/src/groups/groups.service.ts` (reorder), `groups.controller.ts`
- `backend/src/sessions/sessions.service.ts` (ordering), `backend/src/sync/sync.service.ts`
- `backend/test/*` (unit + e2e)
- `extension/src/shared/types.ts`, `protocol.ts`, `apiClient.ts`
- `extension/src/background/handlers.ts` (+ tests)
- `extension/src/shared/engine/domain.ts` (new) + tests
- `extension/src/manager/GroupRow.tsx`, `TabRow.tsx` (+ tests), `styles.css`
- `extension/src/shared/i18n/messages.ts` (new keys: sort label/aria, mismatch error)
- `extension/e2e/order.spec.ts` (new)
- `docs/decisions.md` (TO1-TO10 + implementation rulings), `AGENTS.md` History block

## Acceptance criteria

1. Reordering a group persists across a refetch and a browser restart.
2. A tab dragged into another group lands at the dropped index.
3. Sort moves same-domain tabs together and leaves everything else where it was, deterministically.
4. Loading a session with tabs closed opens them in the saved order (verified in a real browser).
5. Auto-capture after a manual order, including a title change and a new tab, preserves the manual
   order (new tab at the end).
6. The migration leaves every existing group's visible order unchanged.

## Recorded limitations

- Chrome-side reordering is ignored by design (TO3).
- Reused tabs on Load keep their Chrome position (TO8).
- Drag and drop is pointer-only; the Move dropdown remains the keyboard path.
- No undo for reordering (TO10).
- The suffix list in TO6 is a heuristic and can be wrong for an unlisted multi-label suffix, in
  which case two sites that share a parent but not a real domain may be grouped (or a real domain
  split) - it never affects stored data, only the Sort result.

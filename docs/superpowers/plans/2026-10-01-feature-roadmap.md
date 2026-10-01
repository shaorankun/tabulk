# Five-Feature Roadmap (2026-10-01)

**Goal:** five features on top of the finished tab manager, each shipped as working, testable
software on its own. One plan document per feature, written immediately before the phase it
covers.

**Status:** this is the planning artefact for all five. Only the first feature's plan is written
in task-level detail (`2026-10-01-command-palette.md`); see "Why one plan at a time" below.

---

## The five, and the order

| # | Phase | Feature | Plan file | Size | Touches |
|---|---|---|---|---|---|
| 4 | **P1** | Command palette (Ctrl/Cmd+P) | `2026-10-01-command-palette.md` | S | extension only |
| 1 | **P2** | Real Chrome tab groups + a real group colour | `2026-10-02-chrome-tab-groups.md` | M | extension + migration + DTO |
| 2 | **P3** | Tab age: dedupe + stale archive | `2026-10-02-tab-age-and-dedupe.md` | M | extension + migration + a sweep |
| 5 | **P4** | Cross-session, time-filtered search | `2026-10-03-cross-session-search.md` | M | backend query + extension UI |
| 3 | **P5** | Undo for the operations that mutate tabs | `2026-10-03-undo.md` | L | backend table + every mutating path |

**The Plan file column names files that do not exist yet.** Only P1 has one, because a task-level
plan is written immediately before its phase starts (see *Why one plan at a time* below) - the names
are the filenames each phase will get, not links. Do not go looking for them.

**Why this order.** P1 first because it needs no contract change, no migration and no new
permission - the cheapest way to find out whether the keyboard-first idea holds up. P2 before P3
because P3's "Archive" group needs the group colour work to already exist, and because both write
to `Group`. P4 after P3 because P3 adds `Tab.lastAccessedAt` and the "what was I doing last week"
question is exactly what that column makes answerable. **P5 last, deliberately**: undo is a set
of inverse operations for everything that mutates tabs, and P2/P3 are still adding such
operations. Writing its plan first would guarantee a rewrite.

**Why one plan at a time.** The `writing-plans` skill's own scope check says that a spec covering
several independent subsystems should be broken into separate plans, one per subsystem, each
producing working software on its own - and these are five subsystems. The deeper reason is that
P5's design depends on the operation shapes P2 and P3 introduce, and P4's UI depends on P2's
colour work. A task-level plan written today for either would be wrong before the first line of
code exists. The roadmap below therefore fixes **the decisions and the file paths** for all five
(which is the part that goes stale least), and each phase gets its full plan right before it
starts.

---

## P1 - Command palette (Ctrl/Cmd+P)

**Goal:** every action and every session reachable from one keyboard chord, without a pointer.

**Decisions**
- `Ctrl/Cmd+P` opens the palette. `Ctrl/Cmd+K` **keeps** focusing the topbar search - two chords,
  no regression, and the palette has a "Search this session" command that hands off to the
  topbar field, so the two are linked rather than duplicated.
- The palette lists **commands and sessions only**, not tabs. The topbar already has hybrid
  vector+keyword tab search (`backend/src/search/search.service.ts`); a second tab search inside
  the palette would be the same feature twice.
- Matching is a **pure** subsequence scorer (`matchScore`) and the command list is a **pure**
  builder (`buildCommands(ctx, t)`). Only the component is stateful. This is what makes the
  interesting half of the feature unit-testable in jsdom, which cannot measure a dropdown.
- i18n: command labels come from the catalog, and the test injects `t = (k) => k` so it asserts
  **key wiring**, never English text. Same trap the popup test fell into in 2026-10-01 (H: five
  assertions silently riding on `vi === en`).

**Tasks:** fuzzy scorer -> command builder -> palette component -> wire into `App.tsx` ->
catalog keys -> styles + contrast -> HelpPanel copy + Playwright E2E.

**Risk:** low. No contract change, so nothing outside `extension/` can break.

---

## P2 - Real Chrome tab groups + a real group colour

**Goal:** the groups show up in the browser's own tab strip, coloured, and the colour is the same
colour the manager shows.

**Decisions**
- **One-way, not two-way.** The extension writes `chrome.tabGroups` on capture/restore; it does
  not import edits the user makes in the browser. Two-way sync is a distributed-systems problem
  (which side wins on a rename?) and the manifest already asks for `tabGroups`.
- The colour becomes **data**: `Group.color` in Prisma, in the DTO, in `protocol.ts`'s
  `BackendGroup`, and in the `GroupRow` swatch that is currently hardcoded `#e8590c` (this is what
  `docs/decisions.md` J9 deferred as "not a colour feature"). Assigned deterministically from the
  group's id so a capture is idempotent - no stored randomness - and overridable per group later.
- Chrome's 12 tab-group colours map to `--accent`-like tokens, so the manager's swatch is the
  real colour rather than a decoration.
- Migration: `Group.color Int @default(0)`, so existing rows are valid immediately.

**Tasks:** migration + `color` on the DTO -> assign the colour on capture -> `GroupRow` renders it
-> mirror to `chrome.tabGroups` on capture -> mirror on restore (`RestoreGroupPlan.colorIndex`
already exists!) -> the swatch test.

**Risk:** medium. A migration plus two packages' contracts. The restore path is the delicate one:
`chrome.tabs.group` during a restore must not fight the user's own tab groups.

---

## P3 - Tab age: dedupe + stale archive

**Goal:** "I have 74,310 tabs. Which of these have I not opened in a month, and why do I have the
same page three times?"

**Decisions**
- `Tab.lastAccessedAt DateTime?` + `Tab.accessCount Int @default(0)`, both nullable/backfilled so
  the migration is safe on 74k rows. `chrome.tabs.Tab.lastAccessedTime` is the source and needs
  the `tabs` permission only - verified in the official Chrome docs before the handler is written,
  per the "look it up, then explain it" rule.
- Capture writes the access data; a weekly `chrome.alarms` sweep finds duplicates and stale tabs.
- **Suggest, never close.** Dedupe keeps the most recently accessed tab and offers to close the
  rest; stale tabs are *listed* in an "Archive" group with a one-click close. An extension that
  silently closes tabs is one bug away from data loss, and the user's trust is the product.
- Duplicate = same normalised URL (strip the fragment, drop a trailing slash, ignore a `utm_*`
  query) **within one session** first. Cross-session dedupe is a second phase, because "the same
  page in two sessions" is often intentional.

**Tasks:** migration + DTO -> access data on capture -> the normaliser (pure, heavily tested) ->
weekly sweep -> the dedupe/stale report -> the UI that acts on it.

**Risk:** medium. The migration touches the table with 74k rows, so it must be tested against the
real database, not only against a fresh one.

---

## P4 - Cross-session, time-filtered search

**Goal:** "What was I reading yesterday?" - not just "what is in the session I happen to have open".

**Decisions**
- `GET /search` gains optional `sessionId` (absent = all the user's sessions) and optional
  `since`/`until` on `lastAccessedAt`. The existing hybrid behaviour is preserved: vector first,
  ILIKE fallback.
- The vector query currently filters `g."sessionId" = ${sessionId}` inside a CTE. Removing the
  filter for a cross-session search means scanning every tab the user owns, so the plan must
  measure the query plan with `EXPLAIN ANALYZE` against the real 74k-row table **before** it
  ships, and add the index it needs (`Tab(lastAccessedAt)`) if the plan says so.
- The UI keeps one search box with a scope switch ("This session" / "All sessions") plus a time
  shortcut (24h / 7d / 30d), and a result shows which session it came from.

**Tasks:** the query + `EXPLAIN` measurement -> the endpoint parameters -> the client scope/time
state -> the results list with the session name -> E2E.

**Risk:** the query cost at 74k rows is the whole risk, and it is measurable rather than arguable.

---

## P5 - Undo

**Goal:** nothing that mutates the tab list is irreversible.

**Decisions**
- A backend `OperationLog` row: `{ id, userId, kind, payload Json, createdAt }`, where `kind` is
  one of `restore` / `close-to-save` / `split` / `dedupe-close` / `stale-close` / `tab-delete`, and
  `payload` is exactly what is needed to invert it. Retention 30 days, pruned by a job.
- The endpoint is `GET /operations?limit=20` and `POST /operations/:id/undo`, and **undo is itself
  logged** - so an undo can be undone, and a second undo of the same operation is a 409 rather than
  double damage.
- Each mutating path writes its log row **in the same transaction** as the mutation, or the log
  is a lie.
- The extension shows a toast with Undo on every destructive action, plus a history panel in the
  manager.
- This is the only phase that changes shared behaviour rather than adding to it, so it gets a
  full review round, not a pass.

**Tasks:** the table + payload types -> the log helper -> one operation end to end (tab-delete) ->
each remaining kind -> undo + re-undo -> the toast + the history panel -> retention.

**Risk:** high, and deliberately last. The dangerous failure is an undo that half-applies, so the
transaction boundary and the 409 are the two things the tests must pin.

---

## Rules that hold for all five

- One package contract is never changed on one side only (`docs/decisions.md` B1).
- Every plan's task ends in a commit; Conventional Commits, English messages.
- Every pin is proved by mutation before it counts, per the lesson in the 2026-10-01 rounds.
- `node scripts/check-english.mjs` from the repo root, plus the full suite of every package the
  task touched. Backend and ai-service are only re-run when they were touched.
- P2 and P3 close open item C in the 2026-10-02 `AGENTS.md` owed list - the swatch becomes real
  data instead of a hardcoded colour, and the owed note is updated in the same commit that does it.

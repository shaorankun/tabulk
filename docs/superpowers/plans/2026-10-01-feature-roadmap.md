# Five-Feature Roadmap (2026-10-01)

**Goal:** five features on top of the finished tab manager, each shipped as working, testable
software on its own. One plan document per feature, written immediately before the phase it
covers.

**Status: this is the planning artefact for all five. P1, P2 (with P2b), P3, P4 and P5 (both
Phase 1 and Phase 2, rounds A and B) have task-level plans and have shipped; the remaining open
work is the specced-but-unplanned P2b-backlog items recorded in AGENTS.md, plus the P5 non-goals
(client-side redo/history and `GROUP_DELETE`/`SESSION_DELETE` undo). See "Why one plan at a time"
below.

---

## The five, and the order

| # | Phase | Feature | Plan file | Size | Touches |
|---|---|---|---|---|---|
| 4 | **P1** | Command palette (Ctrl/Cmd+P) | `2026-10-01-command-palette.md` | S | extension only | **done** |
| 1 | **P2** | Real Chrome tab groups + a real group colour | `2026-10-02-chrome-tab-groups.md` | M | extension only | **done** |
| 2 | **P3** | Tab age: dedupe + stale archive | `2026-10-06-tab-age-and-dedupe.md` | M | extension + migration + a sweep | **done** |
| 5 | **P4** | Cross-session, time-filtered search | `2026-10-08-cross-session-search.md` | M | backend query + extension UI | **done** |
| 3 | **P5** | Undo for the operations that mutate tabs | `2026-10-08-undo.md` | L | backend table + every mutating path | **done (Phase 1 + Phase 2)** |

**The Plan file column names the documentation files.** P1 to P4 have theirs (P3's plan and
design spec were written 2026-10-06, P4's and P5's 2026-10-08, each the day its phase started), and
P5's exists — a task-level plan is written immediately before its phase starts (see *Why one plan
at a time* below), which is why P5's was the last to appear.

**Why this order.** P1 first because it needs no contract change, no migration and no new
permission - the cheapest way to find out whether the keyboard-first idea holds up. P2 before P3
because P3's "Archive" group needs the group colour work to already exist, and because both touch
`Group`. P4 after P3 because P3 adds `Tab.lastAccessedAt` and the "what was I doing last week"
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

**Status: shipped 2026-10-02** (`a9589f2`, `f0d436f`, `4779c65`, `0eedf1e`, `ee15509`). This
section was written before the phase and got the mechanism wrong in four places; the corrections
are the point of the rewrite, so the reasoning that produced them is kept.

**Decisions**
- **One-way, not two-way.** The extension writes `chrome.tabGroups`; it does not import edits the
  user makes in the browser. Two-way sync is a distributed-systems problem (which side wins on a
  rename?), and the manifest already asks for `tabGroups`. Still true.
- **The colour is derived, not stored.** The plan called for `Group.color` in Prisma, in the DTO and
  in `protocol.ts`, plus a migration. That was dropped: the colour is a pure function of the group
  id, so a column would be a value nothing can override yet, carried through two package contracts
  and a migration. `schema.prisma` is untouched and `git diff` over `backend/` is empty for the whole
  phase. The cost is that changing the palette size recolours every group once, which is why the
  indices are pinned per id in `tabGroupColor.test.ts`.
- **Chrome has 9 tab-group colours, not 12.** `grey, blue, red, yellow, green, pink, purple, cyan,
  orange`, in that order, verified against the extension API docs, MDN and Chromium's
  `tab_group_color.cc`. The palette shipped with 8 for months and `orange` was unreachable - nothing
  caught it because the only colour test range-checked the index.
- **The manager's swatch is a token, not a hex.** Chrome resolves its group colours through its
  `ColorProvider` and moves them with the theme, so no sRGB value here could honestly be called "the
  Chrome colour". Nine `--swatch-*` tokens are named after the colour they stand in for and follow
  light/dark like every other token, and `styles.test.ts` requires a dark counterpart and 3:1
  contrast for each.

**P2b, capture-side grouping, shipped 2026-10-02** (`ca83b8e`..`3096952`, plan
`2026-10-02-capture-grouping.md`, spec `2026-10-02-capture-grouping-design.md`, decisions
P2b-D1–P2b-D6): `captureWindow()` now carries `groupTitle` per tab and `syncTabs` files new tabs by
that name and moves known ones. It replaced the open item that said capture was flat by construction
and therefore out of this phase - that reasoning is kept as the record of why the work was split into
its own round, the same way the wrong version of this section is kept above.

**Risk, as it turned out:** low, and not for the reason predicted. The delicate part named here -
`chrome.tabs.group` during a restore fighting the user's own tab groups - never changed, because
that path already existed. The real work was that a 3x24px swatch is invisible to jsdom, which
pushed the colour verification into a real browser.

---

## P3 - Tab age: dedupe + stale archive

**Status: shipped 2026-10-06** (plan `2026-10-06-tab-age-and-dedupe.md`, design spec
`2026-10-06-tab-age-and-dedupe-design.md`, decisions P3-D1-P3-D7 in `docs/decisions.md`).
The Decisions below are this roadmap's original draft; three of them did not survive contact with
the code and are corrected here rather than left to mislead the next reader - the sweep is **not**
a weekly `chrome.alarms` (it runs on the existing CAPTURE_NOW / GET_SESSION, decision P3-D4), the
stale list is **not** an "Archive" group (it is the second section of the Maintenance panel), and
the Chrome property is `tabs.Tab.lastAccessed`, not `lastAccessedTime`.

**Goal:** "I have 74,310 tabs. Which of these have I not opened in a month, and why do I have the
same page three times?"

**Decisions (as shipped)**
- `Tab.lastAccessedAt DateTime?` + `Tab.accessCount Int @default(0)`, both nullable/backfilled so
  the migration is safe on 74k rows. `chrome.tabs.Tab.lastAccessed` is the source - checked against
  the official `tabs` reference at the close of the round: it is a number of milliseconds since
  epoch, **Chrome 121+**, and an extension's `tabs` permission suffices. Chrome 121+ means an older
  browser simply has no value, which the capture already treats as "unknown, not old" (it omits
  `lastAccessedAt` when the field is absent, pinned by a Task 6 test).
- Capture writes the access data; the sweep runs after every CAPTURE_NOW and GET_SESSION (no new
  alarm, no new endpoint) and stores its report in `storage.local` under `maintenanceReport`.
- **Suggest, never close.** Dedupe keeps the most recently accessed tab and offers to close the
  rest; stale tabs are *listed* in the Maintenance panel with a one-click Archive. An extension
  that silently closes tabs is one bug away from data loss, and the user's trust is the product.
- Duplicate = same normalised URL (fragment dropped, trailing slash dropped, `utm_*` query
  ignored) **within one session** first. Cross-session dedupe is a second phase (P4's search makes
  it answerable), because "the same page in two sessions" is often intentional.

**Tasks (as executed):** migration + DTO -> access data on sync -> the normaliser (pure, heavily
tested) -> the sweep -> the Maintenance panel -> the threshold setting -> i18n + E2E.

**Risk:** medium. The migration touches the table with 74k rows, so it must be tested against the
real database, not only against a fresh one. Shipped against the real database (the docker
Postgres with the 74k-row table), and the fresh-database e2e covers the shape.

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

**Phase 1 (COMPLETED 2026-10-08):** the backend undo subsystem — plan
`2026-10-08-undo.md`, spec `docs/superpowers/specs/2026-10-08-undo-design.md`, decisions
P5-D1..P5-D10. An `OperationLog` row `{ id, userId, kind, payload Json, undone, undoneAt,
createdAt }` logged in the same transaction as the mutation (P5-D4); `GET /operations?limit=20`
and `POST /operations/:id/undo` with an atomic 409 on a second undo (P5-D5); undo is itself
logged so undo-of-undo toggles back (P5-D6); a split inverse never deletes a group that gained
tabs (P5-D7); missing parents fall back or 409 (P5-D8); retention 30 days pruned by the history
poll rather than a job (P5-D9); split redo recreates the created groups with ids and names
(P5-D10). The extension change in Phase 1 is `source=cleanup` plumbing only (P5-D3).

**Phase 2 (COMPLETED 2026-10-08, rounds A and B):** the extension toast with Undo on every
destructive action plus a history panel in the manager (P5-D1) shipped as round A - spec
`docs/superpowers/specs/2026-10-08-undo-phase2-design.md`, decisions P5b-D1..P5b-D11. The
client-side undo for the four Chrome-only kinds (P5-D2) shipped as round B — spec
`docs/superpowers/specs/2026-10-08-undo-phase2-round-b-design.md`, decisions P5c-D1..P5c-D6 (one
`storage.local.clientUndo` slot; `restore`/`close-to-save`/`dedupe-close`/`stale-archive`; a
`tabs.ungroup` inverse for the auto-archive; a shared `clientUndoToast` helper; `CLIENT_UNDO`
skips `sessionTouchedAt` for `stale-archive`). **Round C (COMPLETED 2026-10-09)** added the redo +
client-side history round B deferred — spec
`docs/superpowers/specs/2026-10-09-client-side-redo-history-design.md`, decisions P5d-D1..P5d-D9
(one `storage.session.clientHistory` list + cursor, max 20; an entry carrying both URLs and live
ids; `CLIENT_UNDO` becomes "step the cursor back one" with new `CLIENT_HISTORY_LIST` /
`CLIENT_HISTORY_STEP`; the client rows merged into the existing History panel with Undo at
`cursor - 1` and Redo at `cursor`). The only P5 non-goals left are undo for
`GROUP_DELETE`/`SESSION_DELETE` and durable client history across a browser restart (P5c-D6,
P5b-D1, P5d-D9).

**Amended when the design was written (2026-10-08)** rather than assumed from the roadmap — the
same correction the P2 section records above: Phase 1 logs only the two database-mutating kinds,
because the other four (`restore`/`close-to-save`/`dedupe-close`/`stale-close`) are Chrome-only
window mutations with no database row to invert (P5-D2); retention is pruned by the poll, not "by
a job" (P5-D9); and the toast + history panel are Phase 2, not Phase 1 (P5-D1).

**Tasks:** the table + payload types -> the log helper -> both mutating paths write their log ->
GET /operations + pruning -> the tab-delete inverse -> the split inverse + the redo toggle -> the
e2e integration suite -> docs/review. A second undo is a 409, and undo-of-undo is a redo.

**Risk:** high, and deliberately last. The dangerous failure is an undo that half-applies, so the
transaction boundary and the 409 are the two things the tests pinned — and the whole branch gets a
full review round, not a pass.

---

## Rules that hold for all five

- One package contract is never changed on one side only (`docs/decisions.md` B1).
- Every plan's task ends in a commit; Conventional Commits, English messages.
- Every pin is proved by mutation before it counts, per the lesson in the 2026-10-01 rounds.
- `node scripts/check-english.mjs` from the repo root, plus the full suite of every package the
  task touched. Backend and ai-service are only re-run when they were touched.
- P2 does what `docs/decisions.md` J9 declined for that round, and it turned out not to need the
  contract change J9 assumed. J9 was a deliberate non-goal at the time, not an owed item - so P2
  supersedes J9's reasoning rather than closing a debt, and J9 is kept as the record of why it looked
  expensive then. P3 is the next phase.

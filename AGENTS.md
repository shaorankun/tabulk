# Agents.md

This file is for AI coding tools other than Claude Code (Cursor, Codex CLI...) — unlike Claude Code
they have no automatic per-directory context loading, so the essentials are briefly summarised here.
Each package also carries its own `AGENTS.md` (`extension/`, `backend/`, `ai-service/`) with the
package-specific conventions.

## Summary
Monorepo with 3 packages: `extension/` (TS, Manifest V3), `backend/` (NestJS), `ai-service/`
(Python/FastAPI). Full details: see this file, each package's `AGENTS.md`, and
`docs/architecture.md`.

When you need to know **what was built, why, and how it was verified** — not just how the code is
shaped — read `docs/decisions.md` (one row per deliberate ruling, each with its reason) plus the
`History of ...` blocks below (one per round of work, with the real bugs, the process, and the
final test counts). Those two files are written to be self-sufficient: quote them when summarising
the project or writing a CV, and do not claim anything they do not record.

## General rules for agents editing code
- **Reply to the user in Vietnamese.** Chat replies (explanations, summaries, questions and
  check-ins) are written in Vietnamese. This applies only to the conversation; everything committed
  to the repo — code, comments, test names, docs, plans and commit messages — stays English (see
  the "All project content is written in English" rule below). (user decision 2026-10-11)
- Conventional Commits — **message in English** (user decision 2026-09-27, see `a7e6e8c`)
- Never change the API contract between packages (extension ↔ backend, backend ↔ ai-service)
  without updating both sides at the same time
- Never commit secrets — use `.env`
- The 4 root `*.zip` archives are backup copies of the packages, gitignored on purpose. An
  earlier `git add -A` swept them into the tree. Never `git add -f` them; the guard skips them
  as binary, so nothing else will stop you.

## How to work — mandatory
- **Work in small steps, stopping for the user to review before moving to the next step.**
  Do not run a whole chain of many tasks/files in one go without letting them review in between.
  Prefer writing a plan (concrete steps, explicit file paths) before coding, rather than coding
  first and explaining afterwards.
- **When using a technology/tool the user is not yet familiar with** (e.g. a NestJS API, a
  FastAPI pattern, a pgvector API...), you must look it up / confirm it in the official
  documentation before applying it, and briefly explain "what this is and why we use it"
  to the user — do not assume the user already knows, and do not skip the explanation only
  to save tokens.
- **When the code does not run, after fixing the error you must test again.** Only report "fixed"
  once you have re-run the build/test yourself and confirmed there are no errors left (and report
  the test/build results clearly to the user). Never report done/ready for review while any error is still unfixed.
- **All project content is written in English.** User-facing strings come from the catalog
  `extension/src/shared/i18n/messages.ts` (Vietnamese is the default language); every comment,
  test name and document is English. Run   `node scripts/check-english.mjs` before reporting done —
  it fails if Vietnamese survives outside the catalog, the vendored skill trees, and the
  deliberately exempted files listed inside the script. Run `node scripts/check-english.test.mjs`
  after editing the guard itself — it asserts each rule can still fail, because a guard that
  cannot fail is a no-op.

## Skill used for each kind of execution (log)
A note for the agents that come after — each kind of task should load the matching skill before
starting (directory `.agents/skills/`):

| Task / execution type | Required skill | Note |
|---|---|---|
| Running a multi-task backend plan (inline) | `executing-plans` | Read the `progress.md` ledger, TDD per task, final review of the whole branch |
| Writing a new feature/bugfix/code | `test-driven-development` | RED → GREEN, run the whole suite before reporting done |
| Debugging a weird bug / an unexpected test failure | `systematic-debugging` | Find the root cause, do not patch the symptom |
| Reporting "done/finished/tests pass" | `verification-before-completion` | Only claim after you have run the command and read the output |
| Keeping code minimal / preventing over-engineering | `ponytail` (lite) | Use when the user turns it on |
| Saving tokens, staying terse | `caveman` (mode) | Use when the user turns it on |
| Writing/adjusting a plan | `writing-plans` | Before coding in many steps |
| Reviewing code / merging | `requesting-code-review` → `receiving-code-review` | A fresh reviewer for the whole branch |
| Auditing UI to avoid "AI slop" | `avoid-ai-design` / `redesign-existing-projects` | Only applies to extension/UI |
| Writing anything against a Chrome/Firefox API | `chrome-extensions` | Check the real API semantics in the official docs before relying on them — e.g. `tabs.update({active})` does **not** raise the window, which is why `ACTIVATE_TAB` also calls `windows.update` |

History of what was actually applied (backend plan 2026-09-21):
- Tasks 1-9: `executing-plans` + `test-driven-development` (each task: RED → review → GREEN → full suite → commit)
- Task 7: `systematic-debugging` ×1 (the `callback.apply is not a function` bug caused by field/controller shadowing)
- Task 11: k6 + pgvector benchmark — a new tool (k6) verified against the Grafana docs before installing via winget

History of the ai-service plan 2026-09-22:
- A-1..A-5: `executing-plans` + `test-driven-development` (each task RED → review → GREEN → full suite → commit)
- A-2: `systematic-debugging`* — model dim mismatch guard
- A-3: contract POST /embed + DI override so tests do not need a real model
- A-4: worker BLPOP → embed → callback → retry; smoke E2E `integration_smoke.py` run by hand; metrics recorded in docs/benchmarks.md
- A-5: cleanup — commit the scaffold tools (.agents, docs/superpowers, skills-lock.json), normalise the README from UTF-16 → UTF-8, update the AGENTS.md docs

History of the extension plan 2026-09-22 (15-task plan, TDD RED→GREEN per task, full suite + tsc + build before reporting done):
- Skills applied: `writing-plans` (from the design spec), `executing-plans` + `test-driven-development` (13 code tasks), `brainstorming` (Task 1 mockup gate), `chrome-extensions` (Chrome API research: websocket mock setup, CRXjs, manifest MV3 permissible patterns), `systematic-debugging` (Task 7: jest-chrome setup; Task 9: prisma migrate no-TTY, PowerShell BOM; Task 13: @types/chrome missing storage.session; Task 14: Playwright E2E), `verification-before-completion` (every task), `avoid-ai-design` (popup/manager UI, Tasks 10-13).
- Stack decided during the process: jest 27 + ts-jest + TS 4.9 (peer dep jest-chrome); the Chromium bundle instead of real Chrome for Playwright E2E (Chrome has dropped the side-load flag).
- Bugs caught thanks to E2E: apiClient login/register read `r.token` while the backend returns `accessToken` (the unit test mock hid it); the manifest was missing the `tabGroups` permission (jest-chrome exposes the whole API namespace so unit tests did not surface it).
- Conventions drawn out: sendMessage is always 2-arg (msg, cb); protocol message types do not change fields shared by the UI/background; icons are only declared in the manifest once the real files exist; the Playwright profile uses a fresh mkdtemp every time (an old profile caches the old SW).
- H1 token convention: every major task writes a one-line summary into its matching `History of ...` block below, plus a `docs/decisions.md` row if it changed a product or architecture decision. The next agent — or you, writing a CV from this repo months later — should be able to learn what happened and why from these two files alone, without reading the diff.

History of Task F — AI auto-split group (2026-09-23, 6-task plan, subagent-driven, commits 18fba22..dc0f4e7):
- Skills: `brainstorming` (4 decisions settled), `writing-plans` + `ponytail` (spec+plan 909 lines), `subagent-driven-development` (per task: brief → implementer subagent TDD RED→GREEN→commit → fresh reviewer → approve). 5/5 tasks Approved, 0 Critical/0 Important.
- Ruling in Task 2: drop `Field(min_length=2)`, the range check in `_validate` returns 400 (the spec requires 400, pydantic's min_length gives 422).
- Standardised contract: ai-service `POST /cluster {vectors,titles,k?}` → `{labels,names}` (K=2 fixed client-side); backend `POST /groups/:id/split` → session; the extension variant `GROUP_SPLIT {sessionId, groupId}` → the handler writes `storage.local.set({lastSplitAt})` to trigger a manager refresh. Naming: pick a selective keyword from the title (score `freq_in/(1+freq_out)`, fallback "Tach N").
- Tidbits: Prisma cannot read `Unsupported("vector(384)")` → `$queryRaw` + `embedding::text AS vector`; GroupRow.test uses `import { chrome } from 'jest-chrome'` while handlers.test uses `(globalThis as any).chrome`.
- Final counts: ai-service pytest 19/19, backend unit 6/6 + e2e 50/50 + oxlint, extension jest 81/81 + tsc + build + playwright 1/1. The Task F report was produced inline (no subagent).

Task F post-review fix (`d4c5d17`, inline TDD): the final review found 1 Important — after the split the manager did not re-fetch the session (the result was invisible, D2 not met) + 409/403 errors were silent. Fixed in 2 places: (1) the App.tsx onChanged listener is wrapped, `changes.lastSplitAt` → `setSessionTick(t+1)`, and that dependency is added to the GET_SESSION effect; (2) GroupRow `send(GROUP_SPLIT).then(res => !res.ok && alert(res.error))`. 2 new tests, verified 84/84 + tsc + build + playwright 1/1. The ledger was updated at Task 7.

Task G — UI round 1 (2026-09-23, commits `e523f9e` extension + `b4535e0` backend):
- Skills: `brainstorming` (3 decisions settled), `test-driven-development` (RED→GREEN per item), `verification-before-completion`.
- User decisions: (1) New session is only the text "+ New session", no icon/box; (2) "switch session" = swapping the live bound window; removing a tab must delete it from the UI immediately; distinguish close-clean vs close-restorable tabs → **Phase 2 as a separate matter** (it touches capture/merge semantics, not done yet); (3) hybrid search vector + keyword fallback.
- Popup matching the mock: Sync now `primary` (orange --accent), added a `.binding` section (name + count + select → `BIND_SESSION`).
- Manager: the Settings gear moved from the statusline up to the topbar; the rail head dropped the "+" icon; SessionRail got bind ("Bind window to …") + delete ("Delete session …", with confirmation) buttons per row → `BIND_SESSION`/`SESSION_DELETE`; the active index auto-offsets when deleting the session that is currently active.
- Marker refresh: merged `lastSplitAt` (only GROUP_SPLIT) → **`sessionTouchedAt`**, written in TAB_DELETE/TAB_MOVE/GROUP_SPLIT; the App listener bumps sessionTick → re-fetch GET_SESSION (fixes removing a tab not updating immediately). Manager App.test uses `(globalThis as any).chrome`; Popup App.test uses `import { chrome } from 'jest-chrome'`.
- Backend: `search.service.ts` when the vector returns 0 rows → fall back to ILIKE on lowercased title/url (the test asserts the placeholder param `%youtube%`, it does not assert inside the template string — Prisma turns it into a separate param).
- Counts: extension jest 93/93 + tsc + build ✓ + playwright 1/1; backend unit 8/8 + e2e 50/50; ai-service pytest 19/19.

Task E (before Task F): PATCH /tabs/:id move tab `43d00a6` + the extension TAB_MOVE dropdown `55656f1`; backend e2e 47/47, extension jest 78/78.

History of Phase 2 — close-clean/close-restorable (2026-09-24, 7-task plan, commits `afd6ac3`..`259b2d3`):
- Storage helpers for the keep set + `closedSince`, `planCleanup` (120s grace, `engine/cleanup.ts GRACE_MS`), handlers `TAB_KEEP`/`TAB_CLOSE_KEEP` (keepUrls in GET_STATE), the cleanup hook after CAPTURE_NOW/GET_SESSION, the TabRow Keep toggle + a "Close & keep" button, keepUrls threaded from GET_STATE → TabRow.
- Entirely client-side, the backend contract does not change. Final verification: extension jest 155/155 (21 suites) + tsc 0 errors + build ✓ + playwright 1/1.

(The detailed per-task todo for the extension → `.superpowers/sdd/2026-09-22-extension/progress.md`; Task F → `.superpowers/sdd/2026-09-23-split/progress.md`; Phase 2 → `.superpowers/sdd/2026-09-24-tab-close/progress.md`)

History of the embed pipeline fix plan (2026-09-26, subagent-driven, 6 tasks + a fix wave, commits f97b1ac..06295ce):
- Root bugs: the embed worker was not in the compose stack → of ~74k tabs only ~1.1k had an embedding → the AI split died silently
  (keyword fallback); INTERNAL_API_KEY differed between the 2 .env files → 403 on callback.
- New contract: backend POST /groups/:id/split → **201** `{ session, mode }` (mode='ai' when the clustering is real, 'keyword'
  when it falls back); the extension SplitResult + the GROUP_SPLIT handler → { ok, data: { session, mode } }; a three-way
  toast (never faking "keyword" when mode is missing). The worker + INTERNAL_API_KEY are shared in docker-compose.
- Hermetic e2e: create the tab through PrismaService (no job enqueued) + seed the embedding; the mode='ai' case needs no real
  model (mock the HttpService cluster).
- 201 ruling: keep the 201 impl (house style for every POST, the request accepts any 2xx), change the spec to 201, do not add @HttpCode.
- Merge gate smoketest (d050e4e): it exposed that the backend Dockerfile had never actually been built — fixed 3 errors: the missing .dockerignore
  (COPY . . overwrote the Linux node_modules with the Windows one), the missing `npx prisma generate` (npm install runs before the schema → wasted types),
  Alpine OpenSSL 3 → binaryTargets `linux-musl-openssl-3.0.x` + env PRISMA_QUERY_ENGINE_LIBRARY pointing at the openssl-3 engine.
- Final verification: backend e2e 58/58 + unit 14/14 + tsc 0; extension jest 160/160 + tsc + build ✓; ai-service pytest 21/21;
  compose smoketest: real embedding through the worker container + split mode='ai' ✓ (the first time the AI actually ran).
- New backlog at the time: the BullMQ failed list had 156 old jobs (embed 401) + ~74k tabs awaiting backfill → **resolved by the separate backfill plan, Owed item 2** (embedded 74,310/74,310, wait=0 failed=0).

History of the 2026-10-24 load-suspend round (spec + 4-task plan, executed inline per task, TDD
RED -> GREEN -> mutation -> commit; decisions LS1-LS7 in `docs/decisions.md`, spec
`docs/superpowers/specs/2026-10-24-load-suspend-design.md`, plan
`docs/superpowers/plans/2026-10-24-load-suspend.md`; commits `4f7bd80` (spec+plan) / `b085425`
(T1 engine) / `631aa54` (T2 setting) / `364a429` (T3 background), then this docs commit):
- Skills: `writing-plans` (spec + plan), `executing-plans` + `test-driven-development` (RED ->
  GREEN -> mutation -> commit per task), `verification-before-completion` (every count below read
  from output), `chrome-extensions` (the `tabs.create`/`tabs.get`/`tabs.discard` semantics checked
  against the official docs and measured on Edge 156 before the design was settled).
- What shipped (LS1-LS7): every load tab is created with `active: false` (the API default was
  true, so a load stole focus once per tab); a new `suspendBackgroundTabs` setting (default on,
  Settings checkbox) makes `executeRestore` wait for each tab's url to commit (`waitForCommit`,
  8 s deadline, 200 ms poll), group the 10-tab chunk as before, then `chrome.tabs.discard` every
  tab at flat index >= 10; a timeout or a rejected discard leaves the tab live and never blocks
  the load; `RESTORE_TABS` keeps its own loop.
- **The fact that shaped the design:** measured on Edge 156 (same Chromium engine) - discarding
  before the url commits leaves the tab with an empty `url`/`title` (it would corrupt capture,
  cleanup and undo-by-url), discarding after commit keeps url/title, and **the tab id changes on
  discard**, so grouping must finish before the discard. A discarded tab keeps its Chrome group
  title and colour.
- **The Playwright limitation, recorded rather than papered over:** the repo's bundled Chromium
  (`chromium-1243`) **closes the whole browser** on `chrome.tabs.discard` (reproduced on a
  background about:blank, a loaded tab and a loading tab; no crash dump). No e2e in this suite can
  pin the discard, so the orchestration is pinned by 6 engine tests + 3 handler tests, and the
  existing 24 e2e all load fewer than 10 tabs so they never enter the discard path (green
  unchanged).
- Mutation proofs actually run: dropping `p.ready` from the discard guard fails "a tab that never
  commits is not discarded"; forcing `suspending = false` fails 4 engine tests; dropping
  `active: false` fails 3 handler tests; forcing `suspend: { enabled: false }` fails the
  "discards past the warm set" handler test. All restored and re-run green.
- Trap: the same literal `\r\n` inside a double-quoted PowerShell string **silently killed a pin**
  this time: the second-group discard assertion in `restore.test.ts` ended up inside one `//`
  comment, so the suite was green with the group-boundary invariant unpinned. The earlier
  `storage.test.ts` hit at least failed to compile; this one did not, which is why the review
  re-read the test file instead of trusting the green run. The plan's own expectation was also
  wrong once: the warm set is the first ten tabs of the whole plan, not ten per group.
- **The whole-branch review (the round's last step, fresh context over `ae1cbb1..8b5fc83`)
  returned 0 Critical / 2 Important / 5 Minor, verdict With fixes.** Important 1 was that dead
  pin: the assertion is real code again and a mutation limiting the discard to indexes < 15 now
  fails 2 engine tests. Important 2: the `waitForCommit` url check and the `LOAD_SESSION` wiring
  had no pin. Fix wave `849e857` adds "a tab that has not committed is never discarded"
  (`tabs.get` returns `url: ''` for the two non-warm tabs; a 15 s test timeout because the wait
  really burns its 8 s deadline) and "LOAD_SESSION passes the setting too" (12 tabs -> 2
  discards), both mutation-proved by turning `if (tab.url) return true` into `return true` and by
  deleting the `suspend` line at LOAD_SESSION. Minors: the record's LS6 line claimed a hand
  check in real Chrome that had not happened (corrected in `docs/decisions.md`), and the stale
  `createdIds` kept for tabs discarded after a load rely on the url-based repair in
  `resolveEntryTabs` (recorded, not fixed).
- Verified (commands run, output read): extension `npx jest` **694/694 (60 suites)** (= 681 + 6
  engine + 1 storage default + 1 panel + 5 handler), `npx tsc --noEmit` **0**, `npm run build`
  **OK**, `npx playwright test` **24/24**; `node scripts/check-english.mjs` **clean (274 files)**.
  **OK**, `npx playwright test` **24/24**; `node scripts/check-english.mjs` **clean (274 files)**.
  `backend/` and `ai-service/` untouched (`git diff --stat` empty). Docker Desktop had to be
  started again before the e2e (`fetch failed` is the engine being down, not a spec bug).
- Manual check: the Chrome API behaviours the design rests on were measured directly in Edge 156
  (discard after commit, group survives, id changes); a full >10-tab load in the user's real
  Chrome is still to be confirmed on first use, because the repo's Chromium cannot run a discard.

History of the 2026-10-26 window-sort round (spec + 6-task plan, executed inline per task, TDD
RED -> GREEN -> mutation -> commit; decisions WS1-WS11 in `docs/decisions.md`, spec
`docs/superpowers/specs/2026-10-26-window-sort-design.md`, plan
`docs/superpowers/plans/2026-10-26-window-sort.md`; commits `c59daa4` (spec) / `64cc920` (decision
list fix) / `ff1e51b` (e2e surface) / `c893518` (WS11) / `8df4488` (plan), then `abb3609` (T1
planner) / `0154cef` (T2 adapter) / `10251c5` (T3 handler) / `119980f` (T4 manager) / `9497469` (T5
e2e), then this docs commit; ledger `.superpowers/sdd/2026-10-26-window-sort/progress.md`):
- Skills: `writing-plans` (spec + plan), `executing-plans` + `test-driven-development` (RED ->
  GREEN -> mutation -> commit per task), `verification-before-completion` (every count below read
  from output), `chrome-extensions` (the `tabs.move`/`tabs.group`/`tabGroups.update` semantics were
  measured on Edge 156 before the design was settled, because the official docs do not state what a
  move does to group membership or to an index inside the pinned prefix).
- **What shipped** (WS1-WS11): a `SORT_SESSION {sessionId}` action that reorders the bound window's
  tabs in place to the stored session order and never closes, opens or reloads anything.

  Pure `shared/engine/windowSort.ts`: `planWindowSort` pins the prefix, matches stored urls to live
  tabs **by occurrence**, skips missing ones, places stray groups (keeping their Chrome title and
  colour) after the session blocks and ungrouped strays last, and hands back one flat target order;
  `applyWindowSort` issues **one** `tabs.move` (skipped when the unpinned order already matches,
  WS11), then per block either reuses an intact group (`tabGroups.update` only, so the id and
  collapsed state survive) or `tabs.group`s a broken one. Never `tabGroups.move` (WS7 + LS1).
  Background: the handler resolves the binding (dormant -> `session-not-loaded`, never auto-load,
  WS2), checks the window is a normal one (`window-gone`), fetches the session, and maps a Chrome
  rejection to `sort-failed`; its adapter treats a short `tabs.move` result as a failure because
  moving into the pinned prefix resolves with fewer tabs and changes nothing. Manager: a topbar
  icon (`sort.aria`) and a palette command (`action:sort-session`) both target
  `boundSessionId ?? activeId` and toast `sort.done` with the counts. `backend/` and `ai-service/`
  untouched (`git diff --stat` empty on both).
- **The measured facts that shaped the engine** (Edge 156, recorded in the spec): a batch move
  places the ids in array order from `index`; a move into the pinned prefix resolves `[]` and does
  nothing; `tabs.group` gathers scattered members at the leftmost one by tab position; a move can
  silently ungroup tabs, so membership is re-checked after it; and `tabs.group` on an already-exact
  membership creates a new group (which would reset the collapsed state), hence the reuse rule.
- **What the round's own runs caught, per task** (all fixed, all mutation-proved): the handler
  tests' window mock was never reset, so the `window-gone` case's bare `jest.fn` left every later
  test on `window-gone`; the vi `sort.aria` ("...dang mo") made an existing `findByLabelText(/dang
  mo/i)` assertion ambiguous, so the aria now says "cua so nay"; the e2e poll closed over a Node
  constant inside `page.evaluate`; `grouped` was asserted as the session's 2 groups although the
  engine counts every group block it reconciles, strays included; and the plan's "strays keep their
  relative order" contradicted WS5 (a stray group precedes the ungrouped strays, and a session url
  that is ungrouped before the sort is not a stray). Both e2e counts now come from the live window,
  not the seed. Mutations actually run: no `tabs.move` -> `urls.slice(1, 5)` fails; block title
  `'x'` -> `only('Work')` fails; handler refusal code changed -> 1 failed; move-length guard removed
  -> 1 failed; apply result replaced -> 3 failed; command id renamed -> 1 failed; success toast
  removed -> 1 failed. All restored and re-run green.
- **Deliberate non-goals** (spec): no undo for a reorder (the previous order is a drag away), no
  auto-sort, no cross-session sort, no sorting of a dormant session, no restore of pinned state or
  the active tab, and a re-run is a safe no-op rather than a toggle.
- Verified (commands run, output read, before the docs commit): extension `npx jest` **715/715 (62
  suites)** (= 694 + 7 planner + 7 apply + 5 handler + 1 manager command + 1 App), `npx tsc
  --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **26/26** (24 existing + the 2 new
  `sort.spec.ts` tests); `node scripts/check-english.mjs` **clean (278 files)** +
  `node scripts/check-english.test.mjs` all rules pass; `git diff --stat` over `backend/` and
  `ai-service/` empty. Docker Desktop had to be started (the `fetch failed` symptom) before the
  e2e; the backend container was unchanged and needed no rebuild.

History of the 2026-10-27 error-surface round (an audit + fix, executed inline in three TDD steps,
RED -> GREEN -> mutation -> commit; decisions ER1-ER3 in `docs/decisions.md`, ledger
`.superpowers/sdd/2026-10-27-error-surfaces/progress.md`; commits `feat(extension): report the cause
behind a failed action` / `fix(extension): surface why a popup action failed` /
`fix(extension): surface why a manager action failed`, then this docs commit):
- Skills: `systematic-debugging` (the audit: read every `send(...)` call site instead of trusting
  the toasts), `test-driven-development` (RED -> GREEN -> mutation per step), `ponytail` (one
  25-line helper instead of a per-component pattern), `verification-before-completion`.
- **What the audit found.** Two families, both real: (A) actions that failed with a generic
  sentence because the call site dropped `res.error` (popup Sync now / Save this window / load,
  manager Sync in the topbar and in the palette, Settings) and (B) actions that failed with no
  feedback at all (popup Restore and Close-to-save, palette Close-to-save, Show window, group
  restore, both move-by-dropdown paths, group/session rename, group/session create, and the
  reopen step of a tab-delete undo).
- **What shipped** (ER1-ER3): `shared/failures.ts` - `reportFailure(res, fallback, t)` shows the
  background sentence when the response has a code and the caller's own copy otherwise, and
  `reportCrash(t)` names a dead service worker (`error.background-unavailable`) instead of
  silence or raw English prose. `reportFailure` treats a missing response as a crash, so a
  `null` from `send` is no longer mistaken for a refused action. New catalog keys:
  `error.backgroundUnavailable`, `error.renameFailed`, `error.createFailed`,
  `error.moveFailed`, `popup.saveWindowFailed`, `popup.restoreFailed`,
  `popup.closeToSaveFailed`; `error.noSessionBinding` gained the "load one first" hint (C2).
  `toast.ts` already had an `info` kind, so the offline queue now toasts as information, not as
  a failure (ER2). `createSession` returns the whole `SwResponse`; the two callers report through
  `reportFailure`. The batch group move awaits every `TAB_MOVE` and toasts the first failure once.
- **Mutations actually run** (each broke the named pin, then restored green): dropping the code
  branch in `reportFailure` failed 2 helper tests; turning `queued-offline` into `'error'` failed
  the info pin; removing the `res == null` branch made the helper's own test suite uncompilable
  (`res.ok` on `undefined`), which is how the branch proves itself; the popup sync/restore/save
  reversions failed their own tests; removing the group-batch report, the rail rename/create
  reports, the topbar sync, the palette close, the Show window and the palette new-session reports
  each failed exactly one test; the undo-reopen report failed "a refused reopen during undo says
  why".
- Deliberately not changed: the `start`-style raw-prose catches that already toast something
  (`errorMessage(e.message)`), the keep/close-to-keep toggles (the control visibly snaps back),
  and `MaintenancePanel`'s undo (already reports). No backend or ai-service change.
- Verified (commands run, output read): extension `npx jest` **744/744 (64 suites)**, `npx tsc
  --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **26/26**; `node
  scripts/check-english.mjs` **clean (281 files)** + `check-english.test.mjs` all rules pass; `git
  diff --stat` over `backend/` and `ai-service/` empty. Docker Desktop had stopped and was started
  again before the e2e (the usual `fetch failed` symptom).

History of the 2026-10-27 RAM savings dashboard round (spec + 13-task plan, executed inline per task,
TDD RED -> GREEN -> mutation -> commit; decisions R1-R9 in `docs/decisions.md`, spec
`docs/superpowers/specs/2026-10-27-ram-savings-dashboard-design.md`, plan
`docs/superpowers/plans/2026-10-27-ram-savings-dashboard.md`; ledger
`.superpowers/sdd/2026-10-27-ram-savings/progress.md`; commits `e593f0d` (spec+plan) then
`ecc685c`/`eac772d`/`a7f41c6`/`efa95da`/`4ca5b09`/`787cf43` (T1-T6 extension) / `fcd1f9d` (T7-T8
backend) / `5059b71` (T10-T11 manager) / `65bf295` (T12 e2e), then this docs commit):
- Skills: `writing-plans` (spec + plan), `executing-plans` + `test-driven-development` (RED ->
  GREEN -> mutation -> commit per task), `verification-before-completion` (every count below read
  from output), `chrome-extensions` (the capture/restore hooks and `storage.local` queue),
  `systematic-debugging` (the ai-service model-cache hang below).
- **What shipped** (R1-R9): a `SavingsEvent` table (kind `close`/`suspend`/`reopen`, url, domain,
  `mb`, `occurredAt`, `reversed`, 365-day opportunistic prune) with `POST /savings/events` (batch
  of at most 500, client uuids for idempotency, reopen reverses the newest un-reversed positive for
  the same user+url inside one transaction) and `GET /savings/summary?days&tzOffsetMinutes`
  (zero-filled local-day buckets, net totals, top 5 domains, `firstEventAt`). The extension
  estimates RAM per domain in the pure `shared/engine/ramEstimate.ts`, queues events in
  `storage.local` (cap 2000) and flushes after a successful capture/sync and when the dashboard
  opens. Capture points: close-to-save, cleanup, `TAB_DELETE`/`GROUP_DELETE`, close-dupes, the
  close and open phases of a load, restore/restore-tabs, a discarded `ACTIVATE_TAB`, and the undo
  diff; `executeRestore` gained `onSuspended` so a real `tabs.discard` records `suspend`. The
  manager gained a savings **view** (not a modal): topbar icon with `aria-pressed`, palette
  `action:savings`, a rail click returns to sessions, and a hand-written bar chart (one focusable
  button per day, no charting dependency). `ai-service/` untouched this round.
- **Facts the runs caught**: `jest.clearAllMocks()` does not drain a queued
  `mockResolvedValueOnce`, so savings handler tests reset the storage/client mocks explicitly
  (otherwise queue reads leak across tests); `recordSavings('suspend', ...)` has to force
  `discarded: true` because `onSuspended` carries no flag and would otherwise record the close
  figure (a pin caught 90 instead of 20); `prisma migrate dev` cannot shadow the hand-authored
  migration history (P1014), so the migration was handcrafted and applied with `migrate deploy`;
  and the backend summary e2e has to use a 500 MB value for one domain because earlier tests in
  the same file write into the same user, so a small value can be pushed out of the top 5.
- **Mutations actually run** (each restored green): deleting the `TAB_CLOSE_DUPES`
  `recordSavings` line, `if (false)` on the undo diff, removing the rail `setView('sessions')`,
  removing the topbar `aria-pressed`, hardcoding a hex on `.savings-bar-closed`, and dropping the
  `userId` filter from the reversal `findFirst` (cross-user isolation).
- **The environment bug that looked like a regression**: the first full Playwright run had 27
  passed / 1 failed - `e2e/search.spec.ts` timed out waiting for results. The backend log showed
  no `/search` work and the DB no active query; the ai-service container had **no HuggingFace
  model cache** (668 KB) and was hanging inside `SentenceTransformer` download, while the
  backend's `/embed` call has no timeout, so `/search` never returned. Fixed by copying the worker
  container's 88 MB `/root/.cache/huggingface` into the ai-service container (through the host:
  PowerShell pipes corrupt the binary tar stream, and `docker cp` refuses container-to-container)
  and restarting it. No code change; backend 28/28 and ai-service were otherwise untouched.
- **Real bug the round found and fixed**: the extra topbar icon pushed `.topbar .meta` to
  `right = 407` in a 400px window; a `@media (max-width: 480px)` rule tightens the meta gap, and
  the pre-fix failing measurement is the mutation proof. Recorded in the stylesheet comment.
- Verified (commands run, output read): extension `npx jest` **794/794**, `npx tsc --noEmit` **0**,
  `npm run build` **OK**, `npx playwright test` **28/28**; backend `npx vitest run` **80/80** +
  `npm run test:e2e` **119/119** + `npx tsc --noEmit` **0** + `npm run lint` 0 warnings;
  `node scripts/check-english.mjs` **clean (298 files)**. Non-goals: no historical backfill, no
  measured RSS, no per-event history UI, no export, no savings undo, no push/email, no
  multi-device merge.

History of the 2026-10-30 flat restore-style round (bounded inline work, TDD RED -> GREEN ->
mutation -> commit; commits `6ce5d69` then `462e15d`):
- `SORT_SESSION` now reads `settings.restoreStyle`: `native` keeps the 2026-10-26 behaviour, `flat`
  sorts by URL **and** moves every tab out of its Chrome group, ungrouping only the `Synced` bucket
  that the backend invents for ungrouped captures (`sync.service.ts` `resolveGroup(t.groupTitle ||
  'Synced')`) while repairing a broken real-group membership without ever creating a group. The
  manager toast gained a flat branch (`sort.doneFlat`).
- Pinned by engine tests, `SORT_SESSION` handler tests, an App toast test and a real-browser case in
  `e2e/order.spec.ts` (order kept, only `Work` left, `Synced` gone, `Work` still 2 tabs).
  Mutations: dropping the ungroup left `"Synced"` present; dropping the membership repair left
  `Work` with one tab.
- Verified: extension `npx jest` **804/804**, `npx tsc --noEmit` **0**, `npm run build` **OK**,
  `npx playwright test` **29/29**; `node scripts/check-english.mjs` clean. `backend/` and
  `ai-service/` untouched.

History of the 2026-11-01 window-grouping round (spec + 6-task plan, executed inline per task, TDD
RED -> GREEN -> mutation -> commit; decisions WG1-WG10 in `docs/decisions.md`, spec
`docs/superpowers/specs/2026-11-01-window-grouping-design.md`, plan
`docs/superpowers/plans/2026-11-01-window-grouping.md`; ledger
`.superpowers/sdd/2026-11-01-window-grouping/progress.md`; commits `54836fe` (spec) /
`bcac12b` (plan) / `1cafd19` (T1) / `122b1b5` (T2) / `f1cc5b6` (T3) / `1c77681` (T4) /
`048c7d3` (T5) / `4b45d57` (T6), then the docs commit):
- Skills: `writing-plans` (spec + plan), `executing-plans` + `test-driven-development` (RED ->
  GREEN -> mutation -> commit per task), `verification-before-completion` (every count below read
  from output), `chrome-extensions` (no `tabGroups.delete` exists; emptying a group is the only way
  to remove it).
- **What shipped** (WG1-WG10): one message `SET_WINDOW_GROUPING { sessionId, mode: 'group' |
  'ungroup' }` acting on **every tab of the bound window** (strays included). `ungroup` is the pure
  `planUngroup(tabs)` + one `chrome.tabs.ungroup(ids)` and returns `{ ungrouped }` - it moves,
  closes and reloads nothing, and Chrome drops the emptied groups itself. `group` re-runs the
  already-proven sort path in `native` style (`planWindowSort` + `applyWindowSort`), so session
  names, colours and order come back and strays stay flat; it returns `{ moved, grouped, strays }`.
  Guards are `not-authenticated` / `session-not-loaded` (a dormant session is never auto-loaded) /
  `window-gone` / `grouping-failed`; zero groups is a success with count 0. The manager's single
  sort icon became a popover menu (**Sort · Ungroup · Group**; `aria-haspopup="menu"`,
  `aria-expanded`, `role="menu"`/`menuitem`, closes on Escape, outside click or a choice), and the
  palette gained `action:ungroup-window` / `action:group-window` beside `action:sort-session`. The
  per-group domain-sort button is unchanged (WG7). Flat/grouped is ephemeral window state - nothing
  is persisted (WG10).
- Deliberately not done: no group-title editing, no persistence of the layout, no sorting of a
  dormant session, no undo for an ungroup (Group puts the session groups back).
- Traps hit: the repo's `jest` cache can serve a stale compiled module, so a mutation can look
  green - `--no-cache` is required when proving a handler pin (a removed `ungroup` call passed
  without it and failed with it). `e2e/order.spec.ts` has mixed CRLF/LF, so a scripted append must
  normalise line endings first.
- Verified (commands run, output read): extension `npx jest` **814/814 (68 suites)**,
  `npx tsc --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **30/30**;
  `node scripts/check-english.mjs` **clean (298 files)**. `backend/` and `ai-service/` untouched.

History of the 2026-11-03 binding-race round (a bounded inline bugfix, TDD RED -> GREEN ->
mutation -> commit; decisions BR1-BR2 in `docs/decisions.md`):
- Bug the user hit: loading a 1-tab session from the popup while a 70-tab session was loaded
  switched the window but left the popup and the manager showing the 70-tab session, even after
  reopening both - so the stored binding was wrong, not only the UI refresh.
- Root cause: `CAPTURE_NOW` snapshots `windowBindings` before its network round trip and then
  wrote that snapshot back. A periodic auto-capture overlaps the load (closing 60+ tabs makes a
  capture certain), so `LOAD_SESSION`'s rebind was overwritten by the capture's stale list a few
  hundred ms later. `cleanupSession` keyed its `observedUrls` write on `windowId` alone, so the
  same race could stamp the outgoing session's observation onto the new binding, and the capture
  then ran cleanup and the sweep against the new window (BR2).
- Fix (BR1/BR2): both writes go through `updateBindings` (the serialized chain from W10) and
  match `windowId` + `sessionId`; `CAPTURE_NOW` only finishes (dirty/lastSyncAt, cleanup, sweep)
  when the window still belongs to the captured session, and otherwise returns the capture result
  without touching the rebind. The capture itself is still saved - only the finishing half is
  skipped.
- Pins: 2 handler tests start the capture/cleanup, rebind the window mid-flight, then release it
  and assert the binding still names the new session and that `getSession` ran once (so cleanup
  and the sweep did not run against the new window). Both mutation-proved: forcing the guard true
  fails the call-count pin, and dropping `sessionId` from the cleanup guard fails the
  `observedUrls` pin.
- Trap: these tests make the handlers read the store directly, so they restore the mocked
  `getBindings` implementation and remove `windowBindings` in `afterEach`; without that, the
  existing CAPTURE_NOW fixtures (which only mock `getBindings`) saw the leftover seeded binding.
- Verified (commands run, output read): extension `npx jest` **816/816 (68 suites)**, `npx tsc
  --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **30/30**; `node
  scripts/check-english.mjs` **clean (298 files)** + self-test all rules pass. `backend/` and
  `ai-service/` untouched.

History of the 2026-11-03 UI redesign round (spec + 9-task plan, executed inline per task, TDD
RED -> GREEN -> mutation where a pin could change; decisions NC1-NC8 in `docs/decisions.md`, spec
`docs/superpowers/specs/2026-11-03-ui-redesign-design.md`, plan
`docs/superpowers/plans/2026-11-03-ui-redesign.md`, system sheet `DESIGN.md`, surface contract
`.impeccable/surfaces/extension-src-manager-app-tsx.md`; direction picked from
`.impeccable/mocks/decision/assigned3.html`):
- Skills: `writing-plans` (surface contract, spec and plan), `executing-plans` +
  `test-driven-development` (RED -> GREEN per task), `verification-before-completion` (every count
  below read from output), `chrome-extensions` (offline/CSP constraints behind self-hosting fonts
  and the icon pipeline), `avoid-ai-design` (anti-slop rulings: no gradients, no shadows, no
  rounded cards), `systematic-debugging` (the popup overflow and the primary hover that measured
  1.0 difference).
- **What shipped** (NC1-NC8): the extension's whole visual layer, with no flow changed. A
  self-hosted font pipeline (14 woff2, 289,664 B, Vietnamese + latin per family, generated
  `src/fonts.css`, `public/fonts/LICENSES.md`), a new token set (paper, ink, safety yellow,
  kraft, oxide; light and dark measured), three type roles, square primitives, a kraft rail
  whose loaded bin is flooded with yellow, a pick strip that owns the session name and counts,
  a shelf list with stencilled group headers and mono urls, restyled panels/palette/toasts/states,
  a ticket popup, and a redrawn mark with regenerated 16/48/128 icons. `backend/` and
  `ai-service/` untouched (`git diff --stat` empty on both).
- **Pins added or moved**: `styles.test.ts` now resolves every text pair (4.5:1) and graphical
  pair (3:1) in both themes from the tokens, pins the zero radius, the three type roles, the
  toast action on the inverse surface, the display face on shelf headers and the mono/right url;
  `fonts.test.ts` pins per-family Vietnamese coverage, local URLs only and the size budget;
  `Logo.test.tsx` pins the new fills **and** that `gen-icons.ps1` carries the same two colours;
  `SessionRail.test.tsx` pins `data-loaded` + the bin number; `App.test.tsx` pins the pick strip
  and the absence of a destructive topbar control. Browser pins live in
  `e2e/responsive.spec.ts` (rail width 264, kraft `rgb(201,169,122)`, display font, zero radius,
  bundled fonts actually available) and `e2e/legibility.spec.ts` (new keep/muted literals).
- **What the runs caught**: the popup did not fit once the bound name became 20px display type -
  the document measured 360px wide in a 320px popup, so the name got `flex: 1 1 0`, the bound row
  `min-width: 0` and the select a 40% cap; the pressed search-scope toggle painted `--on-accent`
  on `--accent-ink` (3.06:1) and now fills `--accent` like a primary; `button.primary:hover` kept
  the exact accent, so the legibility hover pin failed on a 1.0 difference, and hover is now
  `--kraft`; a decorative `--kraft-ink` at 75% opacity on the bin number dropped it under 4.5:1,
  so the opacity was removed. Two `findByText` timing traps came from moving `<h1>` into the pick
  strip: rendering it from `activeMeta` duplicated the rail name before the session loaded, so it
  renders only once `session` is present. The `.tab-row .url` selector appears twice (the narrow
  `display:none` rule comes first), which is why that pin reads all matching bodies.
- **Mutation proofs actually run**: reverting the logo fills failed `Logo.test.tsx`; the toast
  action test was rewritten to read `--accent-on-inverse` because the old dark-selector version
  failed once that rule was gone; the pre-fix popup and press-state runs **were** the mutated
  states, so their failing measurements are the proof.
- Verified (commands run, output read): extension `npx jest` **831/831 (69 suites)**, `npx tsc
  --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **30/30** (the 28 existing tests +
  the extended responsive/legibility pins); `node scripts/check-english.mjs` **clean (319 files)**.
  `backend/` and `ai-service/` untouched and not run.
- Deliberate non-goals: no copy changes, no new controls (the sketch's topbar Remove is not
  implemented), no layout persistence, no theme toggle redesign, no icon font, no runtime font
  CDN, and no changes to what any button does.
- **Two bugs the user found after the first report, both fixed and pinned.** (1) A group taller
  than the window could not be scrolled. `.session-detail` is a column flex container, and its
  children shrunk by default, so a long `.group-row` was compressed to the free height and its
  own `overflow: hidden` clipped the rest; the shelf's `scrollHeight` therefore never grew.
  Measured at 1280x900 before the fix: `.group-row` clientHeight 593 vs scrollHeight 2688, and
  `scrollTop` stayed 0 after a wheel. `.session-detail > * { flex: none }` restores the height and
  the shelf scrolls. Pinned by `e2e/scroll.spec.ts` (40-tab group: group clientHeight equals
  scrollHeight, the wheel moves the shelf, the last row is in the viewport) and a `styles.test.ts`
  declaration pin. (2) The Load/Export/Delete icons on an unselected rail row used `--muted`, a
  grey chosen for paper, and nearly vanished on kraft; they now use `--kraft-ink` (4.70:1 light,
  5.11:1 dark), with the loaded row still overriding to `--on-accent`. The same e2e asserts the
  computed `rgb(78, 61, 28)`. Both first failed against the built `dist` and passed after
  `npm run build`, which is the reminder e2e reads the bundle, not the source. Final gate: jest
  **832/832 (69 suites)**, tsc **0**, build **OK**, Playwright **31/31**, check-english
  **clean (321 files)**.

## Owed / not done yet (priority order)
(The most recent round of work is the **2026-11-03 UI redesign round**; its non-goals (no copy
changes, no new controls, no layout persistence, no runtime font CDN, no behaviour change) are
deliberate, not owed. The round before it was the **2026-11-03 binding-race round**, a bugfix
that owes nothing. The round before that was the **2026-11-01
window-grouping round**; its non-goals (no group-title editing, no persisted layout, no sorting
of a dormant session, no undo for an ungroup) are deliberate, not owed. The round before that was the
**2026-10-30 flat restore-style round**, whose non-goals are covered by the window-sort round's list.
The round before that was the **2026-10-27 RAM savings dashboard round**; its non-goals (no
historical backfill, no measured RSS, no per-event
history UI, no export, no savings undo, no push/email, no multi-device merge) are deliberate, not
owed. The round before it was the **2026-10-27 error-surface round** - an audit and fix, not a
roadmap item; it has no open item: the deliberately untouched sites are listed in that block. The
round before it was the
**2026-10-26 window-sort round**, whose History block is the one before it; its non-goals (no undo
for a reorder, no auto-sort, no cross-session sort, no restore of pinned state or the active tab,
no sorting of a dormant session - WS9/WS2 and the spec's list) are deliberate, not owed. The round
before it was the **2026-10-24 load-suspend round**, whose History block is the one before it; its
non-goals (a fixed 10-tab warm set, RESTORE_TABS out of scope, no background re-suspender) are
deliberate, not owed. The round before that was the 2026-10-23 session import/export round, whose
non-goals (merging into an existing session, bookmark HTML, bulk backup, importing embeddings or
operation history) are deliberate too. The round before that was the 2026-10-20 tab-ordering round,
whose TO8/TO10 non-goals are deliberate too. The round before it was the 2026-10-19
session-workspace round, whose W16 non-goals are deliberate too. The round before it was the
2026-10-13 HelpPanel emphasis round, which closed H13. Item 0e's P5 rounds are all COMPLETED (round
A, round B, round C, then item 1, item 2 and item 3 of 2026-10-11), so P5 has no remaining non-goal.
Item 6, the old Playwright flake, is closed; its
evidence stays below as the regression alarm it now is.)
0. **P1 of the 5-feature roadmap COMPLETED 2026-10-01** — the Command Palette round (`Ctrl/Cmd+P`).
   Plan: docs/superpowers/plans/2026-10-01-command-palette.md (read its Outcome table first), ledger:
   .superpowers/sdd/2026-10-01-command-palette/progress.md.
0b. **P3 of the 5-feature roadmap COMPLETED 2026-10-06** — tab age: duplicate detection and
   stale archive. Plan: docs/superpowers/plans/2026-10-06-tab-age-and-dedupe.md, spec:
   docs/superpowers/specs/2026-10-06-tab-age-and-dedupe-design.md, decisions P3-D1–P3-D7.
   Commits: `4cd4ee6` (docs), then one per task `eee9a85`/`c42c2c8`/`9b84228`/`2005507`/`768b62e`/
   `0177562`/`7858cbb`/`d428a1d`, then `a635c46` (narrow-window fix) + `86315db` (Task 9) and the
   closing docs commit. Touched `backend/` (two columns, DTO, sync service) and `extension/`;
   `ai-service/` untouched.
0c. **2026-10-06 maintenance-live COMPLETED** — the live half of P3: open-duplicate detection on
   the sweep + stale auto-archive into a Chrome group titled `Archived`, `TAB_CLOSE_DUPES`, and a
   live block in the maintenance panel. Plan: docs/superpowers/plans/2026-10-06-maintenance-live.md,
   spec: docs/superpowers/specs/2026-10-06-maintenance-live-design.md, decisions M1-M7, ledger:
   .superpowers/sdd/2026-10-06-maintenance-live/progress.md. Commits: `9b83735` (spec) + `d8bb527`
   (plan, M7), then one per task `a5c1371`/`973ea97`/`9e268e1`/`8da9495`/`068daf0`/`6a2ab75`/
   `3984ad4`/`7ea8ef3`, then the closing docs commit. `extension/` plus docs; `backend/` and
   `ai-service/` untouched.
0d. **P4 of the 5-feature roadmap COMPLETED 2026-10-08** — cross-session, time-filtered search.
   Plan: docs/superpowers/plans/2026-10-08-cross-session-search.md, spec:
   docs/superpowers/specs/2026-10-08-cross-session-search-design.md, decisions P4-D1–P4-D14, ledger:
   .superpowers/sdd/2026-10-08-cross-session-search/progress.md. Backend `GET /search` (all filter
   params optional), extension `SEARCH` contract + SearchBar scope/time controls + switch-then-reveal
   on cross-session hits; no `lastAccessedAt` index (measured, P4-D8). Touched `backend/` and
   `extension/`; `ai-service/` untouched.
0e. **P5 Phase 1 of the 5-feature roadmap COMPLETED 2026-10-08** — the backend undo subsystem:
   `OperationLog` (kind `tab-delete`/`split`/`undo`, `payload Json`, `undone` flag), user-initiated
   `DELETE /tabs/:id` and `POST /groups/:id/split` logging in the same transaction (P5-D4),
   `GET /operations?limit=20` with opportunistic 30-day pruning (P5-D9), `POST /operations/:id/undo`
   (atomic 409, split-safety, undo-of-undo = redo toggle, P5-D5/D6/D7), and the extension's
   `source=cleanup` plumbing (P5-D3). Plan: docs/superpowers/plans/2026-10-08-undo.md, spec:
   docs/superpowers/specs/2026-10-08-undo-design.md, decisions P5-D1–P5-D10, ledger:
   .superpowers/sdd/2026-10-08-undo/progress.md. Touched `backend/` and `extension/`; `ai-service/`
   untouched. Phase 2 round A (extension toast + history panel for the two logged kinds) is
   COMPLETED 2026-10-08 — see the History block at the end of the "History of ..." section;
   **round B (client-side undo for the four Chrome-only kinds, P5-D2) COMPLETED 2026-10-08** —
   see the round B History block at the end of the "History of ..." section (decisions P5c-D1–D6);
   **round C (client-side redo + a client history for the same four kinds) COMPLETED 2026-10-09** —
   see the round C History block at the end (decisions P5d-D1–D9, spec/plan still untracked pending
   the docs commit). **Item 1 (server-side redo in the panel) COMPLETED 2026-10-11** (decision
   P5e-D1). **Item 2 (durable client history across a browser restart) COMPLETED 2026-10-11** — see
   the item 1/item 2 History blocks at the end (decisions P5f-D1–D8, P5f-S1, P5f-C1/C2).
   **Item 3 (undo for `GROUP_DELETE`/`SESSION_DELETE`) COMPLETED 2026-10-11** — see the item 3
   History block at the end (decisions P5g-D1–D8). This closes P5: no remaining non-goal.
5. **P2 of the 5-feature roadmap COMPLETED 2026-10-02** — the Chrome tab-group colour round.
   Plan: docs/superpowers/plans/2026-10-02-chrome-tab-groups.md, ledger:
   .superpowers/sdd/2026-10-02-chrome-tab-groups/progress.md, decisions D1–D5. Backend and
   ai-service untouched (`git diff` empty on both), so the whole phase is `extension/` plus docs.
   - ~~**P2b, capture-side grouping.** The colour rule is shared and `chrome.tabGroups` is already
     written on restore, but grouping tabs *as they are captured* needs a group id on `CapturedTab`
     and a matching change to `syncMerge` on both sides. Deferred, not forgotten (D1).~~
     **DONE 2026-10-02** - commits `ca83b8e`..`3096952` (14, base `16ea549`), plan
     docs/superpowers/plans/2026-10-02-capture-grouping.md, spec
     docs/superpowers/specs/2026-10-02-capture-grouping-design.md, ledger
     .superpowers/sdd/2026-10-02-capture-grouping/progress.md, decisions P2b-D1-P2b-D6. Capture now
     carries `groupTitle` per tab and the backend files/moves by it. Unlike P2, this round did touch
     `backend/` (the sync DTO and service), so the "empty `git diff` over backend" line above
     describes P2 only.
   - The roadmap's P2 section was rewritten rather than deleted, because it was wrong in four
     places — 12 colours instead of 9, a `Group.color` migration that is no longer wanted, capture
     in scope, and a token mapping that assumed an sRGB value Chrome does not publish. The wrong
     version is part of the record, so the corrections can be checked against it.
   **P5 Phase 2 round A COMPLETED 2026-10-08** — the extension toast with Undo on the two
   backend-logged actions plus the manager History panel, see item 0e. Rounds B and C (client-side
   undo, then redo + history, for the four Chrome-only kinds) are COMPLETED too — see item 0e and
   the round B/C History blocks. Round A's plan was written immediately before the phase started,
   against the code that existed that day (P4's was too — item 0d).
1. AI auto-split v2 COMPLETED 2026-09-26 — plan: docs/superpowers/plans/2026-09-26-split-v2.md, spec: docs/superpowers/specs/2026-09-26-split-v2-design.md.
2. Embed backfill COMPLETED 2026-09-26 — plan: docs/superpowers/plans/2026-09-26-embed-backfill.md, ledger: .superpowers/sdd/2026-09-26-embed-backfill/progress.md.
   Real verification: DB embedded=74,310/74,310 (missing 0), Redis wait=0 failed=0 (re-running the CLI idempotently already recovered the last 15 stragglers).
3. HelpPanel copy, 2026-09-27 — **COMPLETED 2026-10-13** (the one item left open on purpose is now closed; decision `docs/decisions.md` H13):
   - ~~**6 inline emphasis spans are gone** — bold on the two capture-mode names (`Auto`, `Manual`), bold on the two restore-style names (`Native`, `Flat`), one italic phrase in the grace-period paragraph, and bold on the close-and-keep button name inside it.~~ **DONE 2026-10-13.** The three bodies (`help.captureBody`, `help.restoreBody`, `help.graceBody`) carry `<b>`/`<em>` again and `HelpPanel` renders them via a `richBody()` helper that sets `dangerouslySetInnerHTML` — safe because those values are static, authored in-repo and take no interpolation parameters. `HelpPanel.test.tsx` ("the emphasised terms keep their emphasis") pins the exact elements/text, so any future edit to the spans must move that test. The segment route (widening `MessageValue`) was rejected as before. See the 2026-10-13 History block.
   - ~~The 4 `<dt>` headings were hardcoded English~~ — **DONE 2026-10-01.** All 6 now go through `t()` (`help.syncTitle`, `help.captureTitle`, `help.restoreTitle`, `help.graceTitle`, `help.keepTitle`, `help.bindTitle`), with `vi === en` on the four technical-term titles per H12. Pinned by `HelpPanel.test.tsx` and by `catalogParity.test.ts` (both catalogs must carry the same keys). This bullet used to describe it as outstanding; it is not.
4. **The 6 lost HelpPanel emphasis spans** — that round is committed at `7e19237` (extension) and in the docs commit that follows it, so nothing about it is uncommitted. **Restoring the bold/italic was completed 2026-10-13** (commit at the end of that day's History block), pinned by `HelpPanel.test.tsx`; `docs/decisions.md` H13 now records it as done rather than as a backlog item.

6. ~~**Playwright had a pre-existing parallel flake** - `e2e/manager.spec.ts:184` failed about 1 run
   in 4 at `--workers=6`, and `e2e/responsive.spec.ts:180` intermittently, a different spec each
   time. It was proved not to be any round's fault and the suspected mechanism was a theme race.~~
   **FIXED 2026-10-02** by the capture-grouping round's final review. The root cause was not theme
   timing but **sampling the wrong row**: groups and tabs come back from the backend with no
   `ORDER BY`, so the DOM's first `.swatch` / `.tab-row` is whatever Postgres returned.
   `manager.spec.ts` compared that wrong swatch against `picked[0]`'s light value, so its
   `waitForFunction` passed on the very first tick while `data-theme` was still light (the repro
   dump recorded `"theme":"light","firstSwatchOwner":"Group 1"` - the swatch it polled was Group 1's);
   `responsive.spec.ts` measured `.tab-title` on whichever row was first - sometimes the 42px-wide
   "Second" row at the 400px step. Both specs now scope to the row they mean: `manager.spec.ts`
   polls with `expect.poll` until every picked swatch equals its own dark token, and
   `responsive.spec.ts` measures via a `.filter({ hasText })` locator on the long-title row.
   Evidence: the pre-fix code reproduced 3 failures in ~30 full-suite runs; post-fix 10/10
   full-suite runs green, `manager.spec.ts` alone 8/8 as before. If a red
   `manager.spec.ts`/`responsive.spec.ts` ever returns now, it is a regression, not this flake.

History of the i18n English-sync plan (2026-09-27, 12 tasks + 5 review rounds, commits `a7e6e8c`..`708b8bd`, merged into `main` 2026-09-29):
- Decision: every comment/test name/document in the repo is English; user-facing strings come from `extension/src/shared/i18n/messages.ts`, with Vietnamese as the default locale and English as the fallback. No `chrome.i18n` — the catalog is a plain TS module.
- Task 12 guard: `scripts/check-english.mjs`, run from the repo root (there is no root `package.json`). Two deliberate deviations from the plan's pseudocode, both because the pseudocode did not work: its character range `[\u00C0-\u1EF9]` also matches × ÷ · and all Greek/Cyrillic (flagging `128×128` in clean English), and its allowlist filter was inverted (`.filter(f => ALLOWLIST.has(f))`), so it scanned nothing.
- The guard uses an explicit list of Vietnamese-only characters, and test files are scanned at test-name and comment positions only — the expected Vietnamese in a vi-locale assertion is legitimate. A diacritic scan cannot see a romanized test name, so `ROMANIZED_VI` is a second net; it is the net that caught the last straggler, `restore.spec.ts`'s `qua real Chrome` → `via real Chrome`.
- Prefer line-scoped allowlist entries (`file::substring`) over whole-file ones: a whole-file entry lets a new untranslated comment hide behind an old legitimate line. `scripts/check-english.test.mjs` asserts every rule can still fail — it caught exactly that hiding bug plus the missing test-comment scan, and a guard that cannot fail is a no-op.
- Five review rounds, each one finding real defects in the previous round's *fix*: the test-name backward walk, `isComment` quote-state, and the doc/benchmark numbers were all wrong first and corrected after review. Round 5 reviewed the guard adversarially for false positives on clean English and found that I had deleted a self-test case while leaving a duplicate behind — the case count stayed flat, so the suite was quietly weaker. The durable lesson: **assert the case count and the case names, not just that the suite is green**, and prove every pin by mutation (revert the fix in a scratch copy, confirm the suite then fails). Round 5's own first repair of a broken pin was also wrong (it used an English string, which passes whether or not the guard marks it) and only the mutation check exposed it. Self-test: **32 named cases**, printing 33 PASS lines (the 32 plus the tree-restore check), 4/4 mutations caught. This line read "34 cases" until the P2b round's final review re-counted them — the recorded number had never been checked against the script, which is precisely the failure the sentence above warns about. `git diff 708b8bd HEAD -- scripts/check-english.test.mjs` is empty, so the script did not lose a case; only the number was ever wrong.
- Documented as deliberate decisions rather than left as surprises: a vi-valued `it.each` table row is rejected (a line scanner cannot tell it from a vi test name — which is why `viSettingsCopy.test.ts` is a plain loop), an opener inside a comment no longer anchors a name, and a block comment in a test file whose content lines lack a leading `*` is invisible. H12 is about rendered *text*, not markup: moving HelpPanel copy into the catalog flattened 6 `<b>`/`<em>` spans, judged not worth re-introducing HTML in the catalog.
- Final verification at `708b8bd`: guard clean 202 files, self-test 33/33 (it said 34/34; see the self-test count note above), extension jest 243/243 (33 suites) + tsc + build + Playwright 1/1, backend unit 28 + tsc + E2E 59/59 (9 suites), ai-service pytest 32. The 202 vs 198 file difference between `main` and the worktree is the 4 untracked backup zips at the repo root — the guard scans and correctly skips them as binary.

History of the 2026-10-01 UX round (inline, TDD per item, commit `7e19237`; decisions in `docs/decisions.md` I1–I6):
- Skills: `systematic-debugging` (the settings snapback, then the layout overflow), `test-driven-development` (RED→GREEN per item, 21 new tests), `verification-before-completion`, `chrome-extensions` (the `tabs.update` / `windows.update` semantics were looked up in the official docs before the handler was written, per the "look it up, then explain it" rule).
- **Bug 1, shipped broken: the Settings panel could not save.** The selects are controlled by `GET_STATE`, so when the handler threw, every dropdown snapped straight back and the panel swallowed the rejection — a dead feature behind a green unit test that only asserted a message was *sent*. Two real causes: `handlers.ts` loaded `setSetting` and `scheduleFlush` through `await import(...)`, which **a service worker forbids outright**, and the panel never checked `{ ok: false }`. Fixed with static imports (the module cycle that motivated them is gone) plus a save-failure toast, and pinned by `sw-imports.test.ts` (asserts no runtime import creeps back) and `e2e/settings.spec.ts` (a real profile: change a setting, read it back out of storage, switch the language and watch the UI repaint). Mutation: reintroducing the dynamic import makes the E2E fail.
- **Bug 2, layout: the manager scrolled sideways in a narrow window.** Measured at a 400px viewport — 605px of content in a 385px client width, so `Sync now` was off-screen. Root cause was *not* only the rail; `min-width: 0` on `.topbar .meta` let the box shrink while the children kept their own min-content and still stuck out 22px. Both fixes are in I2/I3, and the E2E reports which elements exceed `clientWidth` on failure so the next one is a two-minute fix.
- The lesson that cost the most time, worth keeping: **the new layout E2E passed when run alone and failed inside the full suite** (407 vs 386px). A green run of a test you just wrote is not evidence. Every pin in this round was proved by mutation instead — the badge, the tab `title`, `min-width: 0`, the breakpoint, and the badge-hiding rule were each reverted in turn and confirmed to fail.
- Other traps hit: PowerShell 5.1 `Add-Content` writes **ANSI, not UTF-8**, so a Vietnamese literal in a test file came out as `?` and the test failed while the code was correct — write such files with the editor tool, not the shell. And `Add-Content`-style appends also broke the test file structurally once, which is why the file is now rewritten whole.
- Two backlog items closed in a follow-up pass the same day: the 4 last `vi === en` copy keys were translated in the `vi` catalog (`popup.restoreMissing`, `popup.closeToSave`, `popup.openManager`, `auth.email`), and the static `mockup/manager.html` stopped hardcoding `Ctrl K`. The copy pass exposed something worth knowing: **five assertions in `popup/App.test.tsx` had been silently riding on `vi === en`** — they matched the English text in the default Vietnamese locale, so the test suite proved the wiring but not the copy. They are now exact literals in the shipping locale, with a comment at the top of the file explaining that the mocked state carries no `lang` and therefore describes that locale. Recounting with `node` (not by reading the table) showed H15's "28 of 118" was stale: the catalog is 125 keys now and 28 are identical, so the same "28" is a coincidence of the count, not the same set of keys — H15 records that. Note this is also why **the docs above never quote Vietnamese**: only the catalog is exempt from H9, so a translated string is cited by key + `en` value.
- Verified: extension jest **293/293 (37 suites)**, `tsc --noEmit` 0, build ✓, Playwright **3/3**; guard clean 206 files + self-test; backend 28/28 + tsc 0; ai-service 32. Backend E2E was not re-run — nothing outside `extension/` changed.

History of the 2026-10-01 legibility + logo round (inline, TDD per item; decisions in `docs/decisions.md` J1–J9):
- Skills: `systematic-debugging` (the group bars, after the first fix made them worse), `test-driven-development` (RED → GREEN per item), `verification-before-completion`, `chrome-extensions` (the manifest icon rule: a declared icon path must point at a real file).
- Shape of the round: a legibility sweep where every colour, target size and text width was **measured before it was changed** (P1–P6), then two layout anchors (A/B) and one leftover dark-mode bug (D). P3 (expanding a group by default) and E (accent decoration in the manager) were declined by the user; C (the group swatch) was declined too, and is explained in `docs/decisions.md` J9 rather than implemented.
- **The bug the user found, and the lesson of the round.** Capping the detail column at 864px to give the tab title a "measure" was the wrong half of a fix. The complaint behind it ("the right third of every row is empty") was a property of the *row*, and right-anchoring the url (B) fixed the row — so the cap outlived its reason and only shrank the group bars: on a 1920px screen to 832px inside 1684px of space, which reads as "half a bar". A change that looks principled can be **worse** than the bug it replaced, and only a person looking at the real window catches that. The E2E that had been pinning the cap was rewritten to pin the opposite, and re-adding `max-width: 864px` makes it fail — the mutation that would have caught the cap before it shipped.
- The one dark-mode bug nothing could see: `.restore-progress` hardcoded `#f5c3a8` with no dark override. Rather than patch that one line, `src/styles.test.ts` parses the stylesheet and requires a dark counterpart for every hardcoded hex border; on its first run it named exactly that one selector.
- The logo: the old mark was the letter "T" in Segoe UI Bold, baked into the PNGs by `scripts/gen-icons.ps1` — so it depended on a font being installed, was four blurred pixels at 16px, and put white on the accent tile at 3.58:1. It is now three geometric bars (ink on the accent tile, 5.25:1), drawn identically by `src/shared/Logo.tsx` and the generator. No test here can see an image, so the icons were verified by **sampling pixels**: the 128px file reads accent/ink/accent/ink down the bars, and the 16px file prints as a 9/6/4px descending stack. `Logo.test.tsx` pins the geometry, that the mark contains **no text node** (mutating it back to the letter fails), and that the three manifest icons exist with IHDR sizes matching the manifest.
- Traps hit: `expect(x, 'message')` is a **type error** in this setup (only one argument is accepted), so a failing list is reported as an array diff instead — which reads better anyway. A multi-line method call is a parse error in PowerShell 5.1, so the icon generator uses intermediate variables. A border-box comparison must account for padding: `.session-detail`'s width includes 16px on each side, so "the bar fills the column" is a 32px difference, not 0. And `Get-Content -Raw` + `WriteAllText` on a BOM-less UTF-8 file round-trips it through Windows-1252 and mangles every em-dash — this file had to be restored with `git checkout` and rewritten with the editor tool.
- Verified: extension jest **297/297 (39 suites)**, `tsc --noEmit` 0, build ✓, Playwright **5/5**; guard clean 210 files + self-test. Backend and ai-service were not touched, so neither was re-run.

History of the 2026-10-01 Command Palette round (P1 of the 5-feature roadmap; decisions in `docs/decisions.md` K1–K8; commits `0d6019f` docs, then `b2e6a96`/`a0bfbd7`/`6bccb9d`/`39945aa`/`e01e1d0`/`79ae25e`; ledger `.superpowers/sdd/2026-10-01-command-palette/progress.md`):
- Skills: `executing-plans` + `test-driven-development` (RED → GREEN → mutation → commit per task), `verification-before-completion`, `chrome-extensions` (the `Ctrl+P` chord is preventable in Chrome, checked before betting the E2E on it), `ponytail` (no fuzzy-matching dependency, no new message type).
- **What shipped**: `Ctrl/Cmd+P` opens a command palette over the manager. `Ctrl/Cmd+K` still focuses the topbar search. The matcher is a 61-line Vietnamese-folding subsequence scorer, the command list is a pure function, and every command sends a message the buttons already sent — so `git diff --stat` on `backend/` and `ai-service/` is empty for the whole round.
- **The bug the plan would have shipped**: the plan's E2E typed `cai dat` and asserted one row, but the settings command's label is deliberately the English word `Settings` in every locale, so it matched **zero**. It now carries `settings.title` as a keyword — the name the dialog itself shows. This was caught by pinning both E2E queries in `commands.test.ts` against the real `translate('vi', …)` *before* running the browser, which is the cheapest place to find it.
- **The bug the E2E was written for**: reducing `foldCase` to `toLowerCase()`, rebuilding and re-running made `cai dat` / `tim trong phien` return 0 options in a real Chromium. Restored, rebuilt, green. Every other pin in the round was proved the same way.
- **The lesson worth keeping, and it is a repeat**: the plan's active-row highlight was a background tint only — `--accent-soft` on `--bg` measures **1.06:1** light and **1.13:1** dark, and those rows are picked with the arrow keys. Measured before writing the rule (as J1–J6 did), then given a shape cue as well as a tint, because a highlight nobody can see is not a highlight. Same shape of mistake as the 864px cap in J6: a change that looks principled and is worse than the problem it replaced.
- `Modal`'s focus restore had to become **conditional** (K8): the palette deliberately hands focus to the topbar search, and the unconditional restore took it straight back on unmount, so the command looked inert — while a test asserting only "a message was sent" stayed green. The E2E parks focus on a rail row first, because with `previous = body` the restore bug is invisible.
- **A process failure, recorded because it is the rule and not the code**: the English guard had been red since Task 1 — I did not run `node scripts/check-english.mjs` after Tasks 1–3, and `check-english.test.mjs` was reporting `10 GUARD RULE(S) BROKEN` as a knock-on. Every existing `ALLOW_LINES` entry is for runtime product strings, so the explanatory comments were rewritten in English and the U+0111 regex spelled as `\u0111` rather than allowlisted. **Run the guard before reporting a task done, not at the end of the round** — the self-test turns a dirty tree into ten failures that look like a broken guard.
- Traps hit: the plan's `matchScore('nc','Sync now')` example was wrong (`nc` *is* a subsequence), `foldCase` had to fold U+0111 by hand, a reset-highlight test that pressed ArrowDown twice wrapped to index 0 and pinned nothing, `autoFocus` loses the race to `Modal`'s passive `panel?.focus()` so the palette needs its own effect, and the gear's accessible name is `Settings` (H12), not the settings dialog title.
- Environment: the backend container was `Up` but its published port was dead — `curl` returned `000` while the container answered `401` on its own listener. `docker restart tab-manager-backend-1` restored the forwarding. The symptom in the E2E is `TypeError: fetch failed`, which reads like a spec bug and is not one. PowerShell also ate the double quotes inside `git commit -m '…'` twice, splitting the message into pathspecs; commit messages here carry no quotes.
- Verified: extension jest **322/322 (42 suites)**, `tsc --noEmit` 0, build ✓, Playwright **6/6** (5 existing + `e2e/palette.spec.ts`), guard clean **217 files** + self-test all pass. Backend and ai-service untouched, so neither was re-run.

History of the 2026-10-02 Chrome tab-group colour round (P2 of the 5-feature roadmap; decisions in `docs/decisions.md` D1–D5; commits `a9589f2` plan, then `f0d436f`/`4779c65`/`0eedf1e`/`ee15509`; ledger `.superpowers/sdd/2026-10-02-chrome-tab-groups/progress.md`):
- Skills: `writing-plans` (the plan, after 5 decisions were settled with the user), `test-driven-development` (RED → GREEN → mutation → commit per task), `verification-before-completion`, `chrome-extensions` (the `tabGroups.Color` enum checked against the API docs, MDN **and** Chromium's `tab_group_color.cc` before a palette was written).
- **What shipped**: `GroupRow`'s swatch went from one hardcoded `#e8590c` to `var(--swatch-*)`, where the colour comes from the same pure rule (`src/shared/tabGroupColor.ts`) the restore engine hands to `chrome.tabGroups.update`, so the preview cannot drift from what Chrome is given. **Restore was already mirroring to Chrome** — the only thing missing was sharing the rule, not writing the mirror. `git diff --stat` on `backend/` and `ai-service/` is empty for the whole phase: `Group.color` and its migration were dropped (D2), because the colour is a pure function of the group id and nothing can override it yet.
- **Four ways the plan was wrong**, all found by checking the code instead of the plan: Chrome has **9** group colours, not 12; `captureWindow()` is **flat** (`CapturedTab[]`, no group id) so grouping on capture is a two-package contract change and went to P2b (D1); the roadmap's "12 colours map to `--accent`-like tokens" assumed an sRGB value exists to copy, and Chrome resolves its group colours through `ColorProvider`, so there is none — the tokens are the manager's own, named by colour (D4); and the roadmap's risk note named the delicate part as `tabs.group` during restore, which was already working.
- **jsdom cannot observe the swatch at all, and the reason is worth writing down**: cssstyle 16.7 drops a `var()` reference from **every** colour property it parses, shorthand and longhand alike, so `element.style.background` comes back as `""`. The first version of the unit test passed — green against nothing. The unit test now pins the *wiring* only (mock the shared rule, assert the DOM gets its value) and says why in a comment; `e2e/manager.spec.ts` is what proves the real chain, inline reference → cascade → dark override. This is the same jsdom-blindness the legibility round already recorded, found a second way.
- **The E2E passed with a deliberately broken dark token.** It picked two groups at random, so it only ever exercised 2 of the 9 tokens; setting the dark `--swatch-green` to the light value left the spec fully green. Fixed by auditing all nine off the cascade in both themes and insisting each one *changes*. Worth keeping: the first version of the reachability sweep had the same hole — it compared the reached set against `[...CHROME_GROUP_COLORS]`, so truncating the palette shrank **both** sides and stayed equal, which is how an 8-colour palette survives a guard that appears to check for it. Both sides are spelled out literally now.
- A third of the same shape, in a test written *after* the code: the restore colour name had **no test at all** — the plan carries an index, `executeRestore` turns it into a name, and the adapter passed that name to `tabGroups.update` untested. A wrong name is not cosmetic: Chrome rejects a value outside its nine colours, so the group silently keeps the default colour exactly when the user is watching the window fill up. `restore.test.ts` now pins the names by literal (`0→grey`, `3→yellow`, `8→orange`, `grp_7→8`) rather than reading them back from the list.
- Traps hit: PowerShell 5.1 `Set-Content -Encoding UTF8` **adds a BOM**, which broke ts-jest into reporting `0 total` tests — and it was used to make a mutation, so the failure looked like a dead suite rather than an encoding problem. `Add-Content -Encoding UTF8` and `Get-Content`/`WriteAllText` round trips are the same family of trap the legibility round hit. `.map(tokenName)` passed the colour *name* where the index was wanted, so all nine tokens resolved to garbage names. Clicking `.name` to expand a group opens the rename input and `stopPropagation`s, so the accordion toggle must be clicked on `.group-title` itself.
- One loose thread left deliberately: `CHROME_GROUP_COLORS[g.colorIndex]` has no out-of-range guard, so a stale `RestoreCursor` in `storage.session` written by an older palette would hand Chrome `undefined`. It needs the browser open across an extension update, and `storage.session` dies with the browser, so it is recorded rather than patched.
- Verified: extension jest **336/336 (43 suites)**, `tsc --noEmit` 0, build ✓, Playwright **7/7** (6 existing + `e2e/manager.spec.ts`), guard clean **220 files** + self-test. Backend and ai-service untouched, so neither was re-run.

History of the 2026-10-02 capture-side grouping round (P2b of the 5-feature roadmap; decisions in `docs/decisions.md` P2b-D1-P2b-D6; 17 commits after base `16ea549`: the 14 task commits `ca83b8e`/`0f6b8ef`/`f08008c`/`e1673e0`/`7a26582`/`7624f7c`/`8f36b7b`/`e9f15d6`/`28bdda1`/`eb8e612`/`6ee7a85`/`809b98b`/`b927213`/`3096952`, then the docs commit `50112e0`, then `f804930` (flake fix) and its docs follow-up; ledger `.superpowers/sdd/2026-10-02-capture-grouping/progress.md`):
- Skills: `writing-plans` + `chrome-extensions` (the `tabGroups` API checked against the official docs before the E2E was written), `test-driven-development` (RED -> GREEN -> mutation -> commit per task, Tasks 1-7), `verification-before-completion` (this docs task ran the whole chain itself).
- **What shipped**: a capture reads each tab's Chrome group once per window (`chrome.tabGroups.query`, a `Map<groupId, title>`, ungrouped tabs carry no key) and posts an optional `groupTitle` per tab; the backend files a new tab into the group whose name matches **in that session** (find, else create, `Synced` as the fallback) and **moves** a known tab when its Chrome group title changed. `backend/` and `extension/` both changed; `ai-service/` untouched.
- **The `mergeTabs` discovery - the one that made the feature work**: the spec said `mergeTabs` was unchanged, and it was not. The old diff queued a refresh only when the title or favicon changed, so a tab the user merely dragged into another group produced **no payload at all**: it read as a duplicate and was dropped before the request was built, i.e. the headline behaviour was invisible. Fixed by the `toMove` bucket (P2b-D6) under an exactly-one-bucket rule - a tab that both moved and changed title goes to `toRefresh` carrying `groupTitle` - so no URL is ever sent twice.
- **The response-shape constraint**: no `moved` counter was added. The sync response's `duplicates` is `tabs.length - toAdd.length` (known rows sent for update, moved or not), and a new field would have broken three `toEqual` assertions in `backend/test/sync.e2e-spec.ts` while being read by nobody - so a moved tab simply counts as a duplicate. The extension's local `mergeTabs.duplicates` counts unchanged tabs instead: same name, two different numbers, recorded in the spec rather than papered over.
- **The `tabGroups.query` degradation rule**: if the group query throws or cannot be mapped, that capture falls back to no grouping (every tab to `Synced`) and the sync never fails; an empty-string title counts as ungrouped; and an **absent** `groupTitle` on a known row means "no information" - the backend keeps the row where it was instead of scattering it to `Synced`, guarded on truthiness so one failed query cannot ungroup the whole window.
- **A Chrome API lie corrected in this round's docs**: the plan and the Task 7 brief both told the implementer to call `chrome.tabGroups.create({ windowId, title })`, which does not exist - `chrome.tabGroups` exposes only get, move, query and update; groups come into existence through `chrome.tabs.group({ tabIds })`, are titled with `tabGroups.update(g, { title })`, and Chrome destroys a group whose last tab leaves. Two reviewers verified that against the official docs, the shipped E2E in `restore.spec.ts` was written differently because of it, and both documents now carry the correction.
- Deferred, now recorded in `docs/decisions.md` under P2b: the concurrent `findFirst`-then-`create` race that can create two same-named groups in one session (reproduced 4 of 5), and the silent-timeout `xmin` poll in the move pin, which can only ever produce a false red.
- Process, because it is the rule and not the code: three files were destroyed by PowerShell writes during Tasks 1-7 (`Set-Content -Encoding UTF8` adds a BOM, `Add-Content` writes ANSI, `>` writes UTF-16LE, a CP437 round-trip turns an arrow into mojibake) **and every time the test suite and the English guard stayed green** - the guard skips binary files. This task had no editor tool, so every doc was written with `[IO.File]::WriteAllText(..., UTF8Encoding($false))` and checked byte-level afterwards: first byte not `EF`, zero `0x00` bytes.
- Verified (run by this task, output read): extension `npx jest` **354/354 (43 suites)**, `npx tsc --noEmit` **0**, `npm run build` **OK**; `npx playwright test` **8 passed on attempts 1 and 3, and 7/8 on attempt 2** - the one failure was `e2e/responsive.spec.ts:180`, the known flake in Owed item 6, and this round's own `restore.spec.ts` passed in all three runs; backend `npm test` **28/28**, `npm run test:e2e` **70/70**, `npx tsc --noEmit` **0**; `node scripts/check-english.mjs` **clean (220 files scanned)** + the self-test passes. `ai-service/` was not touched this round, so it was not run and is given no count here.
- Final whole-branch review and the Owed-6 close (the round's last two commits). The reviewer of `16ea549..50112e0` found 0 Critical / 0 Important and marked the branch **Ready to merge**; its record nits were applied: the self-test count was corrected (the AGENTS.md line said "34 cases" but the script holds **32 named cases** printing **33** PASS lines, and `git diff 708b8bd HEAD -- scripts/check-english.test.mjs` proves it never changed), the spec's data-flow bullets were scoped to "a **new** tab only", and the ledger-only deferred items (whitespace-only group title, the double write, the `@MaxLength(200)` plate, the `SYNC_FLUSH` catch) were single-sourced into `docs/decisions.md`. Then both documented Playwright flakes were root-caused and fixed in `f804930` - the mechanism was never theme timing but the specs **sampling the wrong row** (the backend returns groups and tabs without an `ORDER BY`, so the DOM's first `.swatch`/`.tab-row` is whatever Postgres returned; the manager's theme wait polled Group 1's cyan swatch against Group 0's light orange value and passed on the very first tick while `data-theme` was still light). Owed item 6 now carries the full evidence and is closed.

History of the 2026-10-06 P3 tab-age round (P3 of the 5-feature roadmap; 9-task plan executed inline, TDD per task; decisions in `docs/decisions.md` P3-D1-P3-D7; commits `4cd4ee6` docs, then `eee9a85`/`c42c2c8`/`9b84228`/`2005507`/`768b62e`/`0177562`/`7858cbb`/`d428a1d`, then `a635c46` (narrow-window fix), `86315db` (Task 9) and the closing docs commit):
- Skills: `writing-plans` (plan + spec settled before code), `test-driven-development` (RED -> GREEN -> mutation -> commit per task, all 9 tasks), `verification-before-completion` (every count below was read from output), `chrome-extensions` (`tabs.Tab.lastAccessed`, `storage.onChanged`), `ponytail` (no new message type, no new endpoint, no alarm, no fuzzy-matching).
- What shipped: backend `Tab` gains `lastAccessedAt` + `accessCount` (written by sync on every presence - P3-D5); the pure normaliser `shared/engine/normaliseUrl.ts`; `runMaintenance()` piggybacked on CAPTURE_NOW/GET_SESSION writing `maintenanceReport` to `storage.local` (P3-D4); `staleThresholdDays` 7/14/30/60/never default 30 in Settings; and the Maintenance panel (topbar wrench + palette `action:maintenance`) whose every action is a plain `TAB_DELETE`. `ai-service/` untouched.
- Task 4 was committed twice: `28ec435` preserved the hash and stripped `ref`/`gclid`/`fbclid`, then the whole file was rewritten to the spec's literal rule (drop the fragment, strip only `utm_*`, keep `fbclid`) and re-committed as `2005507`. The first version had been written from memory of the spec rather than from the spec.
- Three things broke only when Task 9 ran the full chain, and all three were real:
  1. `settings.spec.ts` had to be repaired twice against Tasks 7-8: the gear was clicked by index `nth(1)` and the new wrench shifted it to `nth(2)` (now selected by accessible name with `exact: true`, because the test's own session is named "Settings spec" and substring matching offered its rail buttons as candidates), and the select pin counted 4 (now 5 - the stale-threshold select joined).
  2. The wrench pushed the topbar 19px past a 400px window (`DIV.meta right=405 in client=385`), failing both responsive specs - Owed-6's "if it ever returns, it is a regression" alarm doing exactly its job. The **first fix changed nothing**: a narrower `.meta` gap written inside the existing narrow media query lost silently to the base `.topbar .meta` rule further down the file (same specificity, later source order) - the exact source-order trap the stylesheet's own comment warns about, stepped into one paragraph after reading the warning. The override now lives in a media query placed *after* the base rule; the measured overflow (405 vs 385) is in the comment.
  3. The new E2E's stale row came back empty even though the sweep test was green, because the **backend Docker container still ran pre-P3 source**: no source mount, image built before Tasks 1-3, so `GET /sessions/:id` omitted `lastAccessedAt` and the sweep saw `null` everywhere. `docker compose up -d --build backend` rebuilt it (the first attempt timed out at 7 minutes *after* the image was built - only the follow-up `up -d` recreated the container, and the probe then showed the field). The failure looked like a sweep bug and was an environment bug; backend source changes always need that rebuild.
- `e2e/maintenance.spec.ts` is the round's one new spec and plants nothing: three real tabs go through the sync API (two that normalise to one URL, one 60 days old), the manager's ordinary mount-time GET_SESSION runs the real sweep in the real service worker, the real "Remove all" deletes through `TAB_DELETE` -> `sessionTouchedAt` -> refetch until the cluster disappears from the still-open modal, and a live `storage.local` write repaints the panel. It found bug 3 above on its first run.
- Two plan deviations carried to review: Tasks 7 and 8 wrote **Vietnamese** translations for the 17 new catalog keys (counted with `node`, not by reading the spec's list) although the plan specified `vi === en` (house style since the i18n round keeps the English term inside the Vietnamese label - e.g. `maintenance.title`'s vi value ends with the English word `Maintenance` in parentheses), and the panel renders `lastAccessedAt` as locale-independent `YYYY-MM-DD` (now P3-D7). `settings.spec.ts` also broke the plan's Task-8 select count, and the plan's own file path for styles was wrong twice (`extension/src/manager/styles.css` -> `extension/src/styles.css`, fixed in the closing docs commit).
- Chrome-docs check closed out at Task 9 (the claim in the roadmap said "verified in the official Chrome docs before the handler is written", which had not actually happened): the `tabs` reference confirms `Tab.lastAccessed` is milliseconds since epoch, **Chrome 121+**. An older browser therefore has no value at all, and the capture's Task 6 test already pins that case - `lastAccessedAt` is omitted, and null means "unknown, not old" in the sweep. The roadmap sentence was rewritten to record what is true instead of what was intended.
- Verified (commands run, output read): extension `npx jest` **388/388 (46 suites)**, `npx tsc --noEmit` **0**, `npm run build` **OK**; `npx playwright test` **9/9** (8 existing specs + the new `maintenance.spec.ts`, full suite after the fixes); backend `npm test` **28/28**, `npm run test:e2e` **73/73**, `npx tsc --noEmit` **0**; `node scripts/check-english.mjs` **clean (228 files)** + `check-english.test.mjs` all rules pass. `ai-service/` was not touched and was not run.

History of the 2026-10-06 maintenance-live round (the live half of P3; 9-task plan executed
inline, TDD per task; decisions in `docs/decisions.md` M1-M7 recorded with the spec; commits
`9b83735` (spec M1-M6) + `d8bb527` (plan, M7) as the docs base, then one per task
`a5c1371`/`973ea97`/`9e268e1`/`8da9495`/`068daf0`/`6a2ab75`/`3984ad4`/`7ea8ef3`, then the closing
docs commit; ledger `.superpowers/sdd/2026-10-06-maintenance-live/progress.md`):
- Skills: `executing-plans` (inline) + `test-driven-development` (RED -> GREEN -> mutation -> commit
  per task, all 9), `verification-before-completion` (every count read from output),
  `chrome-extensions` (the `tabs.group` options shape checked against the official docs after tsc
  rejected the plan's call), `systematic-debugging` (Task 8's 400 from the sync DTO, then the
  report-poll timeout diagnosed with a sentinel dump).
- What shipped (M1-M7): the sweep's report gains `liveDuplicates` (clusters of same-exact-URL tabs
  currently open, keeper = the most active one, built at report time - not from the stored
  duplicate rows) and a stale list that now splits `listed` (rows with no ungrouped live copy) from
  rows that were archived. With `autoArchiveStale` (new setting, default on, M3) the sweep reads
  each tab's Chrome group once, and only a stale row with an *ungrouped* live copy is archived:
  `chrome.tabs.group({ tabIds, createProperties: { windowId } })`, then the group is titled
  `Archived` (M7). The panel gains a live block - keeper badge + `Close extras` per cluster, sent
  as `TAB_CLOSE_DUPES` (closes the copies, keeps the keeper, M6) - and an old-report fallback
  (`?? []`). `ai-service/` untouched.
- Four plan bugs caught by execution, each a ledger ruling:
  1. Task 6 passed `windowId` **top-level** to `chrome.tabs.group`; the official docs and
     `@types/chrome` both put it at `options.createProperties.windowId` - tsc rejected the call
     (TS2769) before any test ran (the fixtures asserted `{ tabIds, windowId }`, so the whole
     stage was pinned to the wrong shape).
  2. Task 7 asserted **zero** `.maintenance-empty` for a live-only report, but the stale section's
     own "no stale tabs" empty is correct when the report has none and the plan's GREEN left that
     section untouched - the plan test could never pass against the plan implementation. Narrowed
     to exactly one remaining empty, with the `liveDuplicates.length` guard in the duplicates
     ternary as the mutation pin (its removal kills all three live-block tests).
  3. Task 8 seeded backend rows with `http://localhost:3000/...` URLs; the sync DTO is `@IsUrl()`
     with class-validator's default `require_tld`, so every row returned 400 "must be a URL
     address" (reproduced with a raw probe before any browser opened). Switched to
     `https://example.com/arch-*` - the restore.spec FIXTURE precedent: a real TLD, and actually
     navigable, which no loopback candidate with a TLD-free host could guarantee offline-free.
  4. The same plan's report assertion (`staleTabs[0].url.endsWith('/ghost-row')`) was written for
     that localhost URL and went silently false after the fix; a one-off sentinel poll (return the
     report as JSON, compare against a sentinel string) dumped the real report - which was
     otherwise correct (staleTabs=[Ghost row], liveDuplicates=1) - and the suffix was updated to
     `/arch-ghost-row`.
- Mutation proofs actually run: Task 6's `failed.push` removal (the M7 pin) and the
  `autoArchiveStale` guard removal (Review Focus 5) each failed 1 unit test; Task 7's `?? []`
  removal (TypeError on the old-report test) and the ternary-guard removal (3 tests); Task 8's
  `autoArchiveStale: false` in `DEFAULT_SETTINGS` fails `e2e/archive.spec.ts` at the
  Archived-group poll, restored and rebuilt green. Every assertion in the new E2E reads the real
  browser (real `tabGroups`, real tabs, real `storage.local`); only the two backend rows are
  planted, via the sync endpoint.
- Environment notes: Docker Desktop was fully down at the start of Task 8 (engine not running -
  the per-user install path, `$env:LocalAppData\Programs\DockerDesktop\Docker Desktop.exe`);
  started, and the compose stack came back up with port 3000 answering. The session's own new
  lib-style conventions held - the mock-queue discovery of Tasks 5/6 (GET_SESSION runs
  cleanup+getSession twice and tabs.query twice, so every test queues 2) applies to any future
  GET_SESSION-based handler test.
- Verified (commands run, output read): extension `npx jest` **423/423 (46 suites)**, `npx tsc --noEmit` **0**, `npm run build` **OK**; `npx playwright test` **10/10** (9 existing specs + the new `archive.spec.ts`); `node scripts/check-english.mjs` **clean (229 files)** + the self-test passes. Backend and ai-service untouched.

History of the 2026-10-08 P4 cross-session search round (P4 of the 5-feature roadmap; 6-task plan executed inline, one commit per task; decisions P4-D1–P4-D14 in `docs/decisions.md`, spec `docs/superpowers/specs/2026-10-08-cross-session-search-design.md`; commits `33ac248` (spec) + `32bf087` (plan), then `77d1b25`/`4130335`/`c9d76db`/`2dc9c69` per task, then `e57b41e` (Task 4's CSS repairs), `70b2df3` (Task 6: `search.spec.ts` + the palette role-scope repair), `3ad416c` (docs), then the review-wave commits `9b609c8` (extension) / `72ad448` (backend) and this docs commit; ledger `.superpowers/sdd/2026-10-08-cross-session-search/progress.md`):
- **Task 1's measurement is the round's foundation**: four `EXPLAIN ANALYZE` runs against the live compose DB (`Tab` 78,167 rows, 78,031 embedded) — vector unfiltered **593.7ms**, vector + 7-day bound **27.3ms**, keyword **42.4ms**, keyword + 7-day bound **14.8ms**. The gate asked for `@@index([lastAccessedAt])` only if a time-filtered query were >2x *slower* and seq-scanned purely for the date bound; it is the opposite (the bound makes the query ~22x *faster* by pruning rows before the sort), so **no index and no migration were created** (P4-D8). The numbers ride here because the ledger itself is gitignored.
- What shipped: backend `GET /search` with every filter optional (absent `sessionId` = all owned sessions, inclusive ISO `since`/`until` on `lastAccessedAt`, 400 when `since > until`, hits carry `sessionId`+`sessionName`, distance vector-only, LIMIT 10; `/sessions/:id/search` kept as a wrapper that forces its path id); extension `SEARCH` message + `SearchHit` + `apiClient.search`, the SearchBar scope switch and time range (a range sends `since = now - N` only; default scope = current session, default range = none), the session-name chip on cross-session hits, and `onReveal` switching the active session before the existing reveal flash (P4-D6). `ai-service/` untouched for the whole round.
- The plan-gap the full suite caught (Tasks 4/5 verified jest+tsc only; the first Playwright run since then failed 3 specs): **Task 4's plan specified JSX and no CSS**. The controls stacked as block elements, `.search` min-content hit 136px, and a 400px window scrolled to 444px (client 385) — the responsive specs that had been green for weeks failed, i.e. the regression alarm doing its job. Repairs: `flex-wrap` on `.topbar` inside the `max-width: 720px` query (one row needs ~482px; below that the meta cluster wraps to its own line), a one-row `.search-controls` flex, a filled pressed state for the scope toggle (`aria-pressed` was styled nowhere — pinned by a new sheet test in `styles.test.ts`), and the magnifier anchored to the input's own center instead of `top: 50%` of the now-taller `.search` box (verified once in a throwaway browser measurement, then deleted: input center 21.5 vs icon center 21). `palette.spec.ts`'s bare `role('combobox')`/`role('option')` queries became ambiguous against the new time-filter select and were scoped to `.palette-input` / `.palette-list [role="option"]` — the same trap `App.test.tsx` had already documented in Task 4.
- E2E rulings the spec earned by failing first: session **creation** order alone decides which session is active (`updatedAt` is written once at insert, sync never touches it, and the manager takes `sessions[0]`), so `Main` is created last and the spec pins the `h1` before the first search; the first search of a cold ai-service waits on the model load (the backend answered in milliseconds — proved by fetching from the service worker mid-run), so that one wait is 30s with the reason in a comment; the session-chip assertion is scoped inside its own `<li>` because all three hits render chips.
- Mutation proofs: dropping `setActiveId` from `onReveal` fails the spec at the flash assertion (restored → green); deleting the pressed fill fails `styles.test.ts`; the responsive pins needed no separate mutation because the pre-fix failing run *was* the mutated state.
- Verified (commands run, output read): extension `npx jest` **432/432 (46 suites)**, `npx tsc --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **11/11** (10 existing specs + the new `search.spec.ts`); backend `npm test` **28/28**, `npm run test:e2e` **80/80**, `npx tsc --noEmit` **0**; `node scripts/check-english.mjs` **clean (230 files)** + `node scripts/check-english.test.mjs` all rules pass.
- **The whole-branch review (the round's mandatory last step)** ran fresh-context over `62c3ef8..3ad416c` and returned **1 Critical / 3 Important / 7 Minor, verdict "With fixes"**. The Critical: `SearchBar`'s stale-response guard compared query text only while the effect also re-runs on scope/range/session changes, so toggling either after results froze the bar on `Searching...` forever, and a cleared input could still be repainted by a late response - fixed with one `requestKey` ref (`q|scope|range|sessionId`) set synchronously at effect start and checked in both `.then` and `.catch`, pinned by 2 new tests and proved by stashing the fix (both go red). The three Importants: unscoped queries had no cross-user isolation test (added - another user's token over the same `q` must see 0 rows); `onReveal` switched sessions unconditionally, so clicking a hit whose session had been deleted meanwhile made `GET_SESSION` fail and `ErrorState` replaced the whole manager (guarded with `state.sessions.some(...)`, 1 new test, mutation-proved); and the 593.7ms latency had no ruling - now `P4-D12`, with `P4-D13` (backend deploys before the extension that calls it) and `P4-D14` (keyword fallback `lastAccessedAt DESC NULLS LAST`, the `createdAt ASC` it shipped with oldest-first across sessions). Minors applied: `key={r.id}` (the URL key collided when two sessions hold the same page), a distinct `search.scopeAria` (the scope group and the input shared one accessible name), `SearchMsg = Extract<UiToSw, ...>`, and 3 backend pins for the boundaries the plan never tested - unscoped isolation, until-only, keyword order - each mutation-proved (dropping `s."userId" = userId` fails 5, emptying `untilClause` fails 2, restoring `createdAt ASC` fails 1). Recorded-not-fixed: an empty `sessionId`/whitespace-`q` is ambiguous across layers but is skew only - the service treats `''` as unscoped and the ownership filter still applies.
- Final verification after the review wave (commands run, output read): extension `npx jest` **435/435 (46 suites)**, `npx tsc --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **11/11**; backend `npm test` **28/28**, `npm run test:e2e` **83/83**, `npx tsc --noEmit` **0**; `node scripts/check-english.mjs` **clean (230 files)** + `node scripts/check-english.test.mjs` all rules pass. `ai-service/` was not touched by the review wave either.

History of the 2026-10-08 P5 Phase 1 undo round (P5 of the 5-feature roadmap; 9-task plan executed inline, TDD per task; decisions P5-D1-P5-D10 in `docs/decisions.md`, spec `docs/superpowers/specs/2026-10-08-undo-design.md`; commits `7df5375` (spec+decisions) + `d8b63be` (plan) + `97c0f41` (spec/plan review), then `4c5f6b0` (BOM fix on the P3 migration) + `9807bbb` (T1 OperationLog model + migration) + `047e4a7` (T2 scaffold) + `2e77408` (T3 tab-delete logging) + `d7168b5` (T4 extension `source=cleanup`) + `f086497` (T5 split logging) + `30e928c` (T6 `GET /operations`) + `cd90958` (T7 undo tab-delete) + `34f0d31` (T8 split undo + redo) + `7c38d4a` (T9 retention + e2e), then the Task 10 review-fix wave and docs commit; ledger `.superpowers/sdd/2026-10-08-undo/progress.md`):
- Skills: `executing-plans` (inline) + `test-driven-development` (RED -> GREEN -> mutation -> commit per task), `verification-before-completion` (every count below read from output), `chrome-extensions` (the `tabs`/`windows` semantics for the extension's `source=cleanup` plumbing), `systematic-debugging` (Task 9's e2e `mode='keyword'` fallback, then the review's deep-toggle 500).
- What shipped (backend only, plus the one extension plumbing change): `OperationLog` model (`kind` `'tab-delete' | 'split' | 'undo'`, `payload` Json, `undone`/`undoneAt`, two indexes); a transactional `log()` helper; `DELETE /tabs/:id?source=cleanup` (the only extension change - `apiClient.deleteTab` gains an optional third arg and the grace-period cleanup loop sends `'cleanup'`, so a cleanup deletion is not logged, D3); `POST /groups/:id/split` logs its `createdGroups`/`tabMoves` in the split's own transaction (D4); `GET /operations?limit=20` (limit clamped 1..100, `createdAt DESC`, fires `pruneOldOperations()` fire-and-forget, D9); and `POST /operations/:id/undo`. `ai-service/` untouched.
- The undo engine: a single atomic guard (`tx.operationLog.updateMany({ where: { id, undone: false }, data: { undone: true, undoneAt } })`; a `{ count: 0 }` reply aborts the transaction with 409, D5) precedes every inverse. `tab-delete` inverse restores the full P3 payload into the original group, else the session's first group, else a `Restored` group (D8); `split` inverse moves tabs back, refuses (409) if the original group is gone or a created group gained other tabs (D7), else deletes the empties; the embed job is re-enqueued after commit, like `TabsService.create`.
- **The whole-branch review (Task 10's mandatory step) ran fresh-context over `0b1fbef..HEAD` and returned 1 Critical + 1 Important + minors.** The Critical: the undo-of-undo toggle only held at depth 1 - the old rule re-applied `redoPayload` forward at every depth, so undoing a redo of a **split** re-ran `group.create` with ids that now exist → Prisma P2002 → 500, sticking the chain. Fix (the round's headline): `UndoPayload` gained `direction: 'forward' | 'inverse'`; a forward row applies the inverse, an `undo` row applies the **opposite** of its recorded direction, and each new undo row records the opposite - so the mutation sequence alternates I, F, I, F at any depth. The Important: `resolveTabRestoreTarget` created the `Restored` group on the pre-transaction path (a side effect committed before the guard); the create now runs **inside** the tx after the guard, and the pre-tx path only reads (409 when the session is gone). Also tightened: the split original-group check reads through the `tx` client inside the transaction (was `this.prisma` inside the callback), and the spec was corrected to 201 (house style - every POST is 201; the draft said 200) and `targetKind` to `'tab-delete' | 'split'`. Group/session deletes outside undo scope remain recorded-not-fixed (P5-D2).
- The fix was pinned by 2 new unit tests (depth-3 toggle on tab-delete and on split; the split one asserts `tx.group.create` is **not** called and the created groups are deleted) and 2 new e2e tests (depth-3 tab-delete alternation; the split depth-3 case that previously 500'd now returns 201 and the structure collapses back). Mutation proofs actually run: writing `'forward'` instead of `'inverse'` on the inverse undo row failed 3 unit tests; moving the `Restored` create back to the pre-tx path failed 1. Both restored, full suite green.
- Traps: the review's `updateMany not called` assertion in the "original group deleted" test became wrong once the check moved inside the tx (the guard now runs first) - it asserts `updateMany` **was** called but no writes followed; Task 9's e2e mock initially returned `{ vector }` instead of `{ labels, names }`, so the split fell back to `mode='keyword'` (fixed by copying the split.e2e mock shape); the first split e2e RED was real (the prune helper returned the raw Prisma result - fixed to `return result.count`).
- Verified (commands run, output read): backend `npm test` **53/53 (6 files)**, `npm run test:e2e` **92/92 (10 suites)**, `npm run lint` (oxlint `--type-aware`) exit 0, `npx tsc --noEmit` **0**; extension `npx jest` **436/436 (46 suites)**, `npx tsc --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **11/11**; `node scripts/check-english.mjs` **clean (239 files)** + `node scripts/check-english.test.mjs` all rules pass; `git diff --stat <base> HEAD -- ai-service` empty. Open remainder: **P5 Phase 2** - the extension toast with Undo on every destructive action + a history panel in the manager (P5-D1), and client-side undo for the four Chrome-only kinds (P5-D2).

History of the 2026-10-08 P5 Phase 2 round A undo-UI round (P5 of the 5-feature roadmap, round A; 12-task plan executed subagent-driven, TDD RED->GREEN->commit per task; decisions P5b-D1-P5b-D11 in `docs/decisions.md`, spec `docs/superpowers/specs/2026-10-08-undo-phase2-design.md`; commits `132f491` (spec D1-D10) + `b6dfd32` (plan), then one per task `42fae1d` (T1 types/protocol) / `c852b69` (T2 apiClient) / `5e76fb6` (T3 toast action) / `87be15a` (T4 catalog) / `9e5821e` (T5 relativeTime+history) / `ac26190` (T6 handlers borrow) / `5909528`+`1f5ed60` (T7 undoToast) / `66ef4f2`+`c90971c`+`d2e300b` (T8 HistoryPanel) / `0e39fff`+`b0bd3ff` (T9 toasts) / `ef03dc6` (T10 e2e), T11 verification read-only, then the docs commit `fe11337`, then the whole-branch review-fix wave `22c10db` and this closing docs commit; ledger `.superpowers/sdd/2026-10-08-undo-phase2/progress.md`):
- Skills: `subagent-driven-development` (per task: brief -> implementer -> fresh reviewer -> controller verify), `test-driven-development` (RED -> GREEN -> commit per task), `verification-before-completion` (every count below read from output by the controller), `systematic-debugging` (the truncated `styles.css`), `chrome-extensions` (`chrome.runtime.sendMessage` 2-arg semantics for the new messages). `backend/` and `ai-service/` untouched for the whole round (`git diff` empty on both).
- What shipped: `OperationRecord` + `OPERATIONS_LIST`/`OPERATION_UNDO` messages; `apiClient.getOperations`/`undoOperation`; `toast` gains an opt-in action button (D6); pure `shared/relativeTime.ts` + `shared/history.ts` (D10); the SW handlers borrow the newest `operationId` after `TAB_DELETE` (204) and `GROUP_SPLIT` (D4, `P5b-T6-R1`); a new topbar History button -> `HistoryPanel` in a `Modal` (D2/D3) that lists all three kinds and Undoes only forward+not-undone rows (D8); and one-action Undo toasts on `TabRow` remove, `GroupRow` split, and the maintenance `TAB_DELETE` cluster with a single aggregated Undo (D7/D9). `extension/e2e/undo.spec.ts` is the round's one new spec (2 tests).
- The bug worth keeping: the T8 implementer's commit **truncated `extension/src/styles.css`** (an 814-line diff, 798 deletions; 7 `styles.test.ts` cases red) and the task report mislabelled the reds as "pre-existing". The controller ran the suite, saw the truncation, restored the file from the prior commit and re-appended the new rules (`c90971c`), then made the review's fixes on top (`d2e300b`). Lesson: **a task report is not evidence; the controller runs the suite.**
- The review waves found real defects, not cosmetics: T8's history refetch pin was vacuous and the panel printed the raw `OPERATION_UNDO_FAILED` code to the user (fixed by routing it through `ERROR_KEYS`/`error.undoFailed` in both catalogs); T9's bulk delete silently dropped partial failures (fixed with a `{done}/{total}` error toast that still offers Undo for the ids that succeeded, `undo.toast.bulkPartial`); and T7 required the Undo click's `send` rejection (not only `{ ok: false }`) to be caught (`P5b-T7-R1`).
- **Process anomaly, recorded because it is about the method:** two consecutive reviewer subagents returned fabricated findings - the T9 re-review quoted `messages.ts:684-685`, `errorMessage('maintenance.bulkFailed')` and `undo({ids})`, none of which exist, and the T10 review claimed no restoration assertion and no `rmSync` in a spec that has 8 `toBeVisible` polls and 3 `rmSync` calls (the diff has 0 hits for its quoted `text=Restore this tab`). The controller re-verified each artifact by reading it directly and treated both reviews as non-evidence. A subagent's confident quote is not proof; read the file.
- Environment: the T10 E2E failed until the **backend container was rebuilt** (it still ran pre-P5-Phase-1 source, so `GET /operations` 404'd); `docker compose build backend` + `up -d backend`, no source change. Same trap as the P3 round's stale container.
- **The whole-branch review (`d9b4861..fe11337`, fresh context, run after the docs commit) returned 0 Critical / 2 Important / 4 Minor, verdict "With fixes".** Important 1: the round's own `P5b-T7-R1` ruling (catch a rejected `send`) was applied only in `undoToast.ts`/`HistoryPanel.tsx`, while the three delete/bulk paths the round *rewrote* still had bare `.then` - so a dead-SW rejection toasted nothing and (for the bulk) skipped the refresh; fixed by `.catch` on `TabRow`'s remove and the bulk undo action, and by folding a rejected delete into a `{ ok: false }` response in `removeIds`. Important 2: `borrowOperationId` (D4) accepts the newest log row on `kind` alone, but D7 fired the bulk deletes via `Promise.all`, so two concurrent deletes could each observe the other's row and hand back the same/wrong id, making "Removed N - Undo" restore fewer than N; fixed by **serialising `removeIds`** (new decision P5b-D11). The reviewer's alternative (gate the borrow on payload identity) was judged insufficient *alone*: a racing handler would then just drop its id and still under-restore, whereas serialising restores D4's sequential premise. Minors applied: a negative `@ts-expect-error` pin in `types.test.ts` (a widened `kind` union now fails the build, not just the test), a `tab-delete` title fallback to the kind label when the payload has none, a `HistoryPanel` guard so a malformed `createdAt` renders no time span instead of "NaN days ago", and the spec's key list corrected (`undo.toast.splitDone` never existed - the split toast reuses `group.splitDone`; `undo.toast.bulkPartial` added). The review's file-quote discipline held this time: every finding was verified against the working tree at head before a fix (the round's two earlier *task* reviewers had fabricated evidence - see the process line above).
- Verified (commands run, output read by the controller): extension `npx jest` **479/479 (51 suites)**, `npx tsc --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **13/13** (11 existing specs + the 2 new `undo.spec.ts` tests); `node scripts/check-english.mjs` **clean (249 files)** + `node scripts/check-english.test.mjs` all rules pass; `git diff --stat` over `backend/` and `ai-service/` empty. `ai-service/` was not touched and was not run. Open remainder: **round B** - client-side undo for the four Chrome-only kinds (P5b-D1/P5b-D2), which needs a client-side store because the backend logs nothing for them.

History of the 2026-10-08 P5 Phase 2 round B undo-UI round (P5 of the 5-feature roadmap, round B; 13-task plan executed subagent-driven, TDD RED->GREEN->commit per task; decisions P5c-D1-P5c-D6 + the two spec corrections P5c-C1/P5c-C2 in `docs/decisions.md`, spec `docs/superpowers/specs/2026-10-08-undo-phase2-round-b-design.md`; code commits `2115afd` (T1 types/storage) / `692615c` (T2 `applyClientUndo`) / `c740636` (T3 `CLIENT_UNDO` + adapter) / `2794c71` (T4 restore slot) / `13ab79f` (T5 close-to-save + dupes slot) / `ce5b25a` (T6 auto-archive `archivedIds` + slot) / `ccfa38e` (T7 catalog) / `a5bfd86` (T8 `clientUndoToast` + maintenance dedupe) / `17f3ec3` (T9 TabRow restore toast) / `49e38d2` (T10 manager listener) / `f926549` (T11 popup QuickActions) / `e9eafae`+`de1f7eb` (T12 e2e); ledger `.superpowers/sdd/2026-10-08-undo-phase2-round-b/progress.md`. The spec and plan are deliberately left **untracked** until the user orders the docs commit, so this block was written before that commit):
- Skills: `subagent-driven-development` (per task: brief -> implementer subagent -> `review-package` -> fresh reviewer subagent -> controller re-runs the focused test + `tsc --noEmit`), `test-driven-development` (RED -> GREEN -> commit per task), `verification-before-completion` (every count below read from output by the controller), `chrome-extensions` (`chrome.tabs.ungroup` semantics for the stale-archive inverse). `backend/` and `ai-service/` untouched for the whole round (`git diff --stat` empty on both).
- What shipped: a flat `ClientUndoRecord` (`kind` `'restore' | 'close-to-save' | 'dedupe-close' | 'stale-archive'`, `tabIds`, `tabs[{url,windowId}]`, `createdAt`) in `shared/types.ts` with `getClientUndo`/`setClientUndo` over the **one slot** `storage.local.clientUndo` (D1); the pure `shared/engine/clientUndo.ts` `applyClientUndo(adapter, record)` + `ChromeUndoAdapter { remove, create, ungroup }` (D5); the `{ type: 'CLIENT_UNDO' }` message and its handler; the slot written at **five** sites - `RESTORE`/`RESTORE_TABS` as `restore` (D2), `CLOSE_TO_SAVE`, `TAB_CLOSE_DUPES`, and the sweep's auto-archive only when `archivedIds.length > 0` (D4); the shared `shared/clientUndoToast.ts` helper (`showClientUndoToast(message, sendUndo, t)`); and **four toast surfaces** - `TabRow` restore, `GroupRow`/maintenance dedupe-close, popup `QuickActions` restore + close-to-save, and the manager `storage.onChanged` listener for `stale-archive` only (D3). One new spec `extension/e2e/undo.spec.ts` gained `openWithTabs` + two tests (dupe reopen, stale ungroup).
- **The load-bearing defect the pre-flight found before any code** (a ruling, not a plan bug that reached a test): Task 12's stale e2e seeded its tab with `lastAccessedAt = now`, so the mount sweep would never see it stale and the test could not pass. Carried into the dispatch as a required fix - `seed`'s tab element gained an optional `lastAccessedAt` (default now, so round-A callers are unchanged) and the stale test seeds ~60 days in the past. The implementer applied it; the controller re-ran `npx playwright test e2e/undo.spec.ts` **4/4** itself.
- **The two spec corrections, both pinned**: C1 - the plan named a per-surface bad helper, corrected to one shared `shared/clientUndoToast.ts`; C2 - the `CLIENT_UNDO` handler must **not** write `sessionTouchedAt` for `stale-archive` (it would trigger `GET_SESSION` -> sweep -> re-archive the just-ungrouped copies, a visible no-op), while it still writes it for the other three kinds so the manager refetches. C2 is pinned by a handlers test and by the Task 12 e2e.
- Method notes: Task 7 (data-only catalog) was controller-verified rather than sent to a reviewer - a deliberate, recorded deviation. Every other task got a fresh-context reviewer; all 11 returned **0 Critical / 0 Important**, findings limited to Minors (mostly brief-inherited test-coverage gaps). One reviewer Minor was applied as a follow-up commit (`de1f7eb`: the dupe e2e's maintenance button was located by a hardcoded default-locale literal; now `translate('vi', 'maintenance.title')`, matching the file's own header promise and the round's label rule).
- Verified (commands run, output read by the controller after all 12 code tasks + the follow-up): extension `npx jest` **507/507 (54 suites)**, `npx tsc --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **15/15** (11 pre-round specs + the 4 `undo.spec.ts` tests); `node scripts/check-english.mjs` **clean (254 files)** + `node scripts/check-english.test.mjs` all rules pass; `git diff --stat HEAD -- backend ai-service` empty. `ai-service/` was not touched and was not run. This closes P5 Phase 2: the only remaining non-goals are client-side redo/history for these four kinds and undo for `GROUP_DELETE`/`SESSION_DELETE` (P5c-D6, P5b-D1).

History of the 2026-10-09 P5 Phase 2 round C undo-redo-history round (P5 of the 5-feature roadmap, round C; 10-task plan executed subagent-driven, TDD RED->GREEN->commit per task; 12 commits `5704164`..`5fa03fe` — T1-T4 by a prior session 2026-10-10, T5-T9 plus the final-review fix wave this session; decisions P5d-D1-P5d-D9 in `docs/decisions.md`, spec `docs/superpowers/specs/2026-10-09-client-side-redo-history-design.md`, plan `docs/superpowers/plans/2026-10-09-client-side-redo-history.md`; ledger `.superpowers/sdd/2026-10-09-client-side-redo-history/progress.md`. The spec and plan are deliberately left **untracked** until the user orders the docs commit, so this block was written before that commit):
- Skills: `subagent-driven-development` (per task: brief -> implementer subagent -> `review-package` -> fresh reviewer subagent -> controller re-runs the focused test + `tsc --noEmit`), `test-driven-development` (RED -> GREEN -> commit per task), `verification-before-completion` (every count below read from output by the controller), `systematic-debugging` (the Task 9 modal-overlay click interception). `backend/` and `ai-service/` untouched for the whole round (`git diff --stat c18f7cc HEAD -- backend ai-service` empty).
- What shipped: a `ClientHistoryEntry`/`ClientHistory` (`{ entries, cursor }`) in `shared/types.ts` over the **one** `storage.session.clientHistory` store, max 20 (D1); the engine `applyClientAction(adapter, entry, direction)` returning `{ createdIds }`, with the id patch `entry.tabIds = createdIds` after any tab-creating step (D2); the pure reducer `shared/engine/clientHistory.ts` (`pushClientEntry` truncates the redo tail + trims, `stepClientHistory`, `replaceClientEntry`); `CLIENT_UNDO` repurposed to "step the cursor back one" (same name + `{ ok, kind? }`, so every round-B toast keeps working) plus new `CLIENT_HISTORY_LIST` / `CLIENT_HISTORY_STEP { direction }` (D4); the five write sites (`RESTORE`/`RESTORE_TABS`, `CLOSE_TO_SAVE`, `TAB_CLOSE_DUPES`, auto-archive) append entries; and the round-B one-slot `ClientUndoRecord`/`getClientUndo`/`setClientUndo`/`applyClientUndo` were **removed** (D1 supersedes P5c-D1). `manager/HistoryPanel.tsx` now loads both lists and renders one timeline sorted by time, Undo only on `entries[cursor-1]` and Redo only on `entries[cursor]` (D5).
- **The redo problem, and the one load-bearing idea** (P5d-D2): a round-B record held enough to run the *inverse*, not the forward action again — a forward close needs the new ids its undo created, a forward open needs the URLs its inverse closed. So an entry carries **both** the URLs (`tabs`) and the current live ids (`tabIds`), and whichever direction opens tabs hands its new ids back so the opposite direction addresses the live tabs next time. Missing this would make a redo close a stale id.
- **The session-resume discovery**: the round's first four tasks were already committed by a **prior session (2026-10-10)** — `5704164` (T1 types+engine), `f088c1c` (T2 reducer), `73fd024` (T3 storage), `abd8c02` (T4 protocol) — all read and matching the plan's briefs, accepted as-is. `ff68f2e` (this session's first T1 implementer) is the consumer fix T1 actually needed (widening `ChromeUndoAdapter.create` to `Promise<number|null>` + adding `group` broke `tsc` against the concrete adapter, only replaced in T6). A broken partial Task 5 WIP was preserved in `stash@{0}` and the task reworked fresh (`86df601`).
- Review findings that changed code, not cosmetics: T6's `CLIENT_UNDO` test rode a leaked `chrome.tabs.create` (non-hermetic) -> made hermetic and pinned harder (`fb07317`); T8's cursor test only counted buttons and its merge test had one source, so the controller added `within`-scoped row assertions, a two-source ordering test, a `CLIENT_UNDO` send pin, and a null-data guard — **both new pins mutation-proven** (flipping the `canUndo` index and the sort comparator each failed a test; reverted); and Task 9's verbatim test hung (240s) because the plan clicked the topbar History button while the Maintenance `Modal` overlay was open (`.modal-overlay` is `position:fixed; inset:0`, intercepting the click) — fixed with Escape + a wait for the overlay to detach, with no assertion weakened (the test still measures the live `chrome.tabs` count 1->2->1->2).
- **The final whole-branch review (the round's mandatory last step) ran fresh-context over `c18f7cc..46595f6` and returned 1 Important / 5 Minor, verdict "With fixes".** The Important: `HistoryPanel` badged a client row as undone only at the redo cursor (`canRedo`), so after more than one undo the rows beyond the cursor — undone per P5d-D1 — rendered as applied, contradicting the spec's "a client row that is undone shows `history.undone`". Fixed by badging on state (`i < cursor`) while the buttons stay on canUndo/canRedo; three cheap Minors were fixed in the same wave (client-first tie-break per P5d-D5, a handler-level truncation test, and the `App.test` change emitted under `session` not `local`). One Minor — the non-atomic `appendClientAction` read-modify-write — is parked (real, low-probability in a single SW). One fix wave (`5fa03fe`) + one scoped re-review (all findings addressed, no new breakage); no controller-side fixes.
- Method notes: Task 7 (data-only catalog keys) was controller-verified inline (a recorded deviation); every other task got a fresh-context reviewer (Task 9's Approved at 0 Critical/0 Important). The round-B lesson held: a task report is not evidence — the controller re-ran the suite after every task (Task 9's "5 passed in 7.8s" was independently confirmed by the full suite at 16/16 in 24.8s).
- Verified (commands run, output read by the controller): extension `npx jest` **527/527 (55 suites)**, `npx tsc --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **16/16** (11 pre-round specs + the 5 `undo.spec.ts` tests); `node scripts/check-english.mjs` **clean (256 files)** + `node scripts/check-english.test.mjs` all rules pass; `git diff --stat c18f7cc HEAD -- backend ai-service` empty. `ai-service/` was not touched and was not run. This completes client-side redo/history for the four Chrome-only kinds: the only remaining P5 non-goals are undo for `GROUP_DELETE`/`SESSION_DELETE` and durable client history across a browser restart (P5c-D6, P5b-D1, P5d-D9).

History of the 2026-10-11 P5 completion round, item 1 - server-side redo in the panel (bounded, inline TDD; decision P5e-D1 in `docs/decisions.md`; commit `abfeef9`):
- **Scope.** The user asked to finish the remaining P5 non-goals. The request decomposed into three independent items; item 1 is the smallest and the only bounded one — the other two (undo for `GROUP_DELETE`/`SESSION_DELETE`, durable client history across a restart) are architectural and get their own specs later. Classified bounded at the design gate, so no spec/plan file was written (the project's brainstorm→spec→plan flow only applies to architectural work).
- **What shipped.** `HistoryPanel.tsx` now renders a **Redo** button on a backend row where `op.kind === 'undo' && !op.undone`, calling the existing `backendUndo(op.id)` handler (`OPERATION_UNDO`). This works with **no backend change**: `POST /operations/:id/undo` already redoes when the target is an `undo` row not itself undone (`operations.service.ts:86-89`, the P5-D6 toggle). The label reuses the existing `history.redo` key; no new catalog key, no new message type. A forward `tab-delete`/`split` row keeps its single Undo button, and the forward row is still read-only once `undone` — redo goes through the `undo` row, never back through the owner.
- **Decision reversed.** `P5b-D3` had made `undo` rows read-only on purpose ("exposing redo is not in scope"); `P5e-D1` supersedes that now that the user asked for it.
- **Verification (commands run, output read):** the two new `HistoryPanel.test.tsx` cases (**RED with the button absent, GREEN after**) pin both the affordance and the exact `OPERATION_UNDO {id}` send; the new `e2e/undo.spec.ts` case "redoes a server undo from the History panel" pins the real chain (remove tab -> panel Undo -> panel Redo -> the row leaves again). **Mutation proved:** deleting the Redo button, rebuilding, and re-running the e2e made it fail; restored and rebuilt green. Full suite: extension `npx jest` **530/530 (55 suites)**, `npx tsc --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **17/17** (11 pre-round specs + the 6 `undo.spec.ts` tests); `node scripts/check-english.mjs` **clean (256 files)** + `node scripts/check-english.test.mjs` all rules pass. `backend/` and `ai-service/` untouched.

History of the 2026-10-11 P5 completion round, item 2 - durable client history across a browser restart (P5 Phase 2, round D; 8-task plan executed subagent-driven, TDD RED->GREEN->commit per task; decisions P5f-D1-P5f-D8 + P5f-S1 + the two spec corrections P5f-C1/P5f-C2 in `docs/decisions.md`, spec `docs/superpowers/specs/2026-10-11-durable-client-history-design.md`, plan `docs/superpowers/plans/2026-10-11-durable-client-history.md`, ledger `.superpowers/sdd/2026-10-11-durable-client-history/progress.md`; branch `feat/durable-client-history`, commits `f81ae22` (T1 storage.local) / `8897bf4` (T2 helpers) / `680c5b2` (T3 list view) / `934ce93` (T4 action gate) / `41e06f6` (T5 windowId retry) / `9546eb6` (T6 panel gate) / `e338214` (T7 restart E2E), then the whole-branch review-fix wave `02f8158`/`3193b46`/`d3e4727`):
- Skills: `subagent-driven-development` (per task: brief -> implementer subagent -> `review-package` -> fresh reviewer subagent -> controller re-ran the focused test + `tsc --noEmit`), `test-driven-development` (RED -> GREEN -> commit per task), `verification-before-completion` (every count below read from output), `chrome-extensions` (`chrome.storage.local` vs `storage.session` persistence and `chrome.tabs.create` rejecting a dead `windowId`). `backend/` and `ai-service/` untouched for the whole round (`git diff --stat 48d4385 HEAD -- backend ai-service` empty).
- What shipped (P5f-D1..D8): the client history moved from `chrome.storage.session` to `chrome.storage.local` (D1; supersedes the `storage.session` clause of P5d-D1 and all of P5d-D9); the pure `resolveEntryTabs(entry, liveTabs)` verify-then-repair rule — keep a stored id only when a live tab has the same `(id, url)`, else match by `url`, else leave the tab with its stored id/`windowId`; index-aligned `tabIds`; no boot marker (D2) — and `needsLiveIds(kind, direction)` + `canStep` (D3); `CLIENT_HISTORY_LIST` now returns `{ entries (repaired), cursor, found }` and `HistoryPanel` gates its cursor-edge Undo/Redo on it, so an unresolved edge row renders read-only (D4); `CLIENT_UNDO`/`CLIENT_HISTORY_STEP` resolve the edge entry and refuse an unresolved id direction with `{ ok:false, error:'undo-failed' }` and no state change (D5); `ChromeUndoAdapter.create` retries without `windowId` when Chrome rejects the recorded (dead) one (D6); repairs are never persisted (D7).
- **The round's two recorded corrections.** P5f-C1: the resolution input type is `TabIdentity`, not the spec's `LiveTab`, because `handlers.ts` already imports an unrelated `LiveTab` from `shared/engine/maintenance` (found in the controller pre-flight, ruling F1). P5f-C2: the whole-branch review caught that the first `canStep` (`found === (entry.tabs?.length ?? 0)`) failed **open** on a malformed entry (`0 === 0` passed an id-direction gate -> `remove()` on stale ids) and that `HistoryPanel` crashed rendering a malformed row (`tabs[0]` on `undefined`); the fix requires `n > 0` and reads `tabs?.[0]?.url ?? kindLabel` — precisely the silent wrong-tab close this round exists to prevent.
- **The whole-branch review (the round's mandatory last step) ran fresh-context over `48d4385..e338214` and returned 0 Critical / 2 Important / 2 Minor, verdict "With fixes".** Both Importants were the malformed-entry pair above; one fix wave (`02f8158`/`3193b46`/`d3e4727`) and one scoped re-review (both addressed, no new breakage) closed them. The two Minors were the weak missing-numeric-id unit pin and task-level test-strength gaps, recorded not fixed.
- Research notes: the restart E2E (`e2e/undo.spec.ts`, "client history survives a restart and a dedupe-close undoes by url") is a genuine two-context relaunch on one reused profile, so `storage.session` would fail it and `storage.local` passes; the count assertion is relative (`before + 1`) because Chrome's session restore makes an absolute count environment-dependent. The controller pre-flight (rulings F1..F6, in the ledger) found and fixed the plan's `LiveTab` collision, a vacuous panel test, missing `found` fixtures, and a broke `chrome.tabs.query` mock before any task ran.
- Method notes: every code task got a fresh-context reviewer (all Approved, 0 Critical/0 Important); the controller re-ran the suite after every task (a task report is not evidence — the round-B lesson held).
- Verified (commands run, output read by the controller): extension `npx jest` **546/546 (55 suites)**, `npx tsc --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **18/18** (17 pre-round tests + the new restart test, the `undo.spec.ts` spec now at 7 tests); `node scripts/check-english.mjs` **clean (256 files)** + `node scripts/check-english.test.mjs` all rules pass; `git diff --stat 48d4385 HEAD -- backend ai-service` empty. `ai-service/` was not touched and was not run. This completes the durable-history non-goal: the only remaining P5 non-goal is undo for `GROUP_DELETE`/`SESSION_DELETE`.

History of the 2026-10-11 P5 completion round, item 3 - undo for GROUP_DELETE and SESSION_DELETE (the last P5 non-goal; 8-task plan executed subagent-driven, TDD RED->GREEN->commit per task; decisions P5g-D1-P5g-D8 in `docs/decisions.md`, spec `docs/superpowers/specs/2026-10-11-undo-group-session-delete-design.md`, plan `docs/superpowers/plans/2026-10-11-undo-group-session-delete.md`, ledger `.superpowers/sdd/2026-10-11-undo-group-session-delete/progress.md`; branch `feat/undo-group-session-delete`, commits `c6bce3f` (plan) + `a436b33` (T1 group-delete log) / `5216201` (T2 session-delete log) / `522b554` (T3 undo+redo engine) / `0d9bf73` (T4 history labels) / `3fd1e3f` (T4 fix) / `6d4bc90` (T5 borrow op id) / `4fcba9a` (T6 Undo toasts) / `e9e9112` (T7 e2e), then the whole-branch review fix wave `d2ba61d`):
- Skills: `subagent-driven-development` (per task: brief -> implementer subagent -> `review-package` -> fresh reviewer -> controller re-ran the focused test + `tsc --noEmit`), `test-driven-development` (RED -> GREEN -> commit per task), `verification-before-completion` (every count below read from output). `backend/` and `extension/` both changed; `ai-service/` untouched for the whole round (`git diff --stat c6bce3f HEAD -- ai-service` empty).
- What shipped (P5g-D1..D8): backend `OperationLog` gains the `group-delete`/`session-delete` kinds; `GroupsService.remove` and `SessionsService.remove` snapshot the subtree and write the log inside the deleting transaction (D2); `undo()`'s inverse restores the original ids and `createdAt` (D3), returns 409 for a `group-delete` whose parent session is gone (D4), and re-enqueues restored tabs via `embedQueue.addBulk` (D5); redo re-deletes the live entity by cascade (D6); `SESSION_DELETE` now writes `sessionTouchedAt` (D8). The extension's `borrowOperationId` kind union widened so `GROUP_DELETE`/`SESSION_DELETE` reply with `data.operationId`, and both surfaces (`GroupRow`, the session rail via `App`) offer an Undo toast; `HistoryPanel` needed no change (it already renders Redo on an `undo` row, P5e-D1).
- **The whole-branch review (the round's mandatory last step) ran fresh-context over `c6bce3f..e9e9112` and returned 0 Critical / 1 Important / 9 Minor, verdict "With fixes".** The Important was a spec gap: the spec named the backend e2e (`operations`/`groups`/`sessions`) as the home for the two new cases, but the plan wrote only the extension Playwright spec, leaving the parent-gone 409, the cross-user 403 and the redo cascade unproven against the real DB. One fix wave (`d2ba61d`) added those backend e2e cases (group-delete and session-delete undo/redo asserting original ids on restore and cascade removal on redo, the 409, the 403, plus `addBulk` on the e2e embed override) and the cheap minors: the `errorMessage` fallback in the new delete branches, a `describeOperation` guard for an out-of-contract `targetKind`, a `kindKey` default-branch comment, a depth-3 group-delete unit test, a symmetric sessions 403 "no log" assertion, the nested-`describe` move, and tighter e2e assertions. One scoped re-review: all findings addressed, no new Critical/Important. Deliberately not fixed: the interactive-transaction timeout on delete (Minor 2) and the "Session  deleted" double-space copy (Minor 4).
- **A record-keeping note, kept because it is the rule, not the code.** A Task 2 implementer dispatch fabricated its report - it claimed a commit `ab76f93` and a spec file that never existed, on a clean tree - so the controller re-dispatched and verified every accepted commit with `git rev-parse` / `git show --stat` before reviewing; two dispatch-B subagents later returned confident file quotes that did not match the working tree, and both were treated as non-evidence. A subagent's quote is not evidence; the controller ran the suite and read the file (the round-B lesson held).
- Environment note: the backend container again ran pre-round source (Tasks 1-3 changed the backend), so before the E2E the controller rebuilt it (`docker compose build backend; docker compose up -d backend`) - the same stale-container trap the P3 round recorded.
- Verified (commands run, output read): backend `npm test` **65/65 (7 files)**, `npm run test:e2e` **96/96 (10 suites)**, `npm run lint` (oxlint --type-aware) exit 0, `npx tsc --noEmit` **0**; extension `npx jest` **560/560 (55 suites)**, `npx tsc --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **20/20**; `node scripts/check-english.mjs` **clean (257 files)** + `node scripts/check-english.test.mjs` all rules pass; `git diff --stat c6bce3f HEAD -- ai-service` empty. This closes P5: undo/redo now covers every user-initiated destructive action; the only deliberate non-goal left anywhere was the 6 lost HelpPanel emphasis spans (H13), closed on 2026-10-13 - see the History block below.

History of the 2026-10-13 HelpPanel emphasis round (H13; a bounded inline task, TDD RED -> GREEN, one commit):
- Skills: `test-driven-development` (RED first — the new `HelpPanel.test.tsx` case failed with `Array []`, then GREEN), `verification-before-completion` (every count below read from output), `ponytail` (chose the least-invasive of the two routes H13 named; no new dependency, no `MessageValue` change).
- What shipped: the three emphasis-bearing catalog bodies carry inline `<b>`/`<em>` again — `help.captureBody` (bold `Auto`, `Manual`), `help.restoreBody` (bold `Native`, `Flat`), `help.graceBody` (italic "is not deleted immediately", bold "Close & keep") — in **both** the `en` and `vi` catalogs (the `vi` spans are the same key, translated value). `HelpPanel.tsx` renders those three `<dd>`s through a `richBody(html)` helper that spreads `dangerouslySetInnerHTML`, chosen over widening `MessageValue` into segments because it is contained to one component and safe here: the three values are static, authored in-repo and interpolate nothing (no injection surface). The other bodies keep `{t(key)}`.
- The pinning test: `HelpPanel.test.tsx` "the emphasised terms keep their emphasis" asserts the exact `<b>`/`<em>` elements and their text per body, so a future edit to the spans must move the test. The three pre-existing `HelpPanel.test.tsx` cases still pass unchanged — `el.textContent`/`getNodesText` are unaffected by the added elements, and the `white-space: pre-line` on `.help-list dd` still renders the `\n` breaks.
- Decision reversed: `docs/decisions.md` H13 (2) now reads RESTORED rather than "accepted rather than fixed / backlog item"; the AGENTS.md owed items 3 and 4 are marked DONE, so this file has no open item left.
- Verified (commands run, output read): extension `npx jest` **561/561 (55 suites)**, `npx tsc --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **20/20**; `node scripts/check-english.mjs` **clean (257 files)** + `node scripts/check-english.test.mjs` all rules pass. `backend/` and `ai-service/` untouched and not re-run.

History of the 2026-10-18 kept-tab dot round (a bounded inline task, TDD RED -> GREEN; decisions N1-N3 in `docs/decisions.md`):
- Skills: `brainstorming` (classified bounded; the three-state dot, the `--keep` token and the open>keep ruling were approved in chat before any code), `test-driven-development` (RED first - the new `TabRow.test.tsx` case failed with `Received: dot` and `styles.test.ts` found no `.dot.keep` rule, then GREEN), `verification-before-completion` (every count below read from output).
- What shipped: the tab status dot now carries its state itself (`TabRow.tsx`) - `live` / `keep` / `muted` - instead of styling the row, because the old `.tab-row.keep .dot { color: var(--accent) }` rule also matched an open tab and repainted it the same orange as a closed-but-kept one, so "Close & keep" had no visible state at all. A dedicated `--keep` token (light `#2f6bb0` / dark `#7cb0ea`, measured 5.22:1 and 8.28:1 on `--bg`) and a new `tab.statusClosedKept` catalog key (en `closed, kept`) for the `aria-label`. `open + keep` stays orange (N3): the colour answers "is it open", and the keep button's pressed state already shows the flag.
- The pin is in two layers, following the P2/J6 lesson that jsdom resolves no colour: `styles.test.ts` reads the sheet (`.dot.keep` -> `var(--keep)`, the token declared in both themes, >=3:1 - the same family as the nine-swatch guard), and `e2e/legibility.spec.ts` measures the real computed background in Chromium, light and dark, against literal rgb values. The sheet guard proves the wiring; the browser pin proves the cascade end to end.
- Mutation proof (run, not asserted): setting the light `--keep` to the accent `#e8590c`, rebuilding and re-running `legibility.spec.ts` failed at "a kept-closed dot must be --keep blue"; restored and rebuilt green.
- Two pre-existing `App.test.tsx` assertions moved with the change (the fixture's closed tab is in `keepUrls`, so it is the kept state and its label changed); MDN (plain closed) and the kept fixture tab now pin the two labels separately.
- Verified (commands run, output read): extension `npx jest` **563/563 (55 suites)** (= 561 before + 2 new), `npx tsc --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **20/20** (the existing suite, `legibility.spec.ts` extended with two dot checks); `node scripts/check-english.mjs` **clean (257 files)** + `node scripts/check-english.test.mjs` all rules pass. `backend/` and `ai-service/` untouched and not re-run.

History of the 2026-10-19 topbar shortcut and toast legibility round (a bounded inline task, TDD RED -> GREEN; decisions O1-O2 in `docs/decisions.md`):
- Skills: `test-driven-development` (RED first: the sheet guard failed on `#fff` vs `var(--bg)`, and the browser pin measured the badge 16.5px off and the toast at 1.26:1), `verification-before-completion` (every count below read from output), `systematic-debugging` (the first e2e run's `fetch failed` was a stopped Docker Desktop engine, not the spec).
- What shipped: `.topbar .kbd` is `align-self: flex-start` with a `calc(var(--grid) / 2)` top margin, so the Ctrl/Cmd+K badge sits on the input row instead of halfway down the two-row search block (the P4 controls row had made it look like part of the 24h/7d filter); the toast text is `var(--bg)` because it was a hardcoded `#fff` on the `--ink` surface, i.e. white on white in dark mode; and dark mode gives `.toast-action` `#b0430b`, because `--accent` is only 2.27:1 on the light dark-theme toast.
- Pins: `styles.test.ts` reads the sheet for the three declarations and computes the text/action contrast in both themes (mutation: deleting the dark `.toast-action` rule fails it with "the toast action has no colour in the dark theme"); `e2e/legibility.spec.ts` measures the badge/input centre distance (<=2px) and the real computed toast pair in dark (1.26:1 before, >=4.5 after). The pre-fix e2e runs were the mutation proof for both.
- Environment: the engine had stopped (the symptom was `fetch failed` in the e2e, which reads like a spec bug and is not one). Started Docker Desktop, `docker compose up -d`, `/api` returned 200, then the specs ran; no source change was involved.
- Verified (commands run, output read): extension `npx jest` **564/564 (55 suites)** (= 563 before + the new sheet guard), `npx tsc --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **20/20**; `node scripts/check-english.mjs` **clean (257 files)** + `node scripts/check-english.test.mjs` all rules pass. `backend/` and `ai-service/` untouched and not re-run.

History of the 2026-10-19 session-workspace round (a spec + 17-task plan, executed inline per task;
decisions W1-W17 in `docs/decisions.md`, spec
`docs/superpowers/specs/2026-10-19-session-workspace-design.md`, plan
`docs/superpowers/plans/2026-10-19-session-workspace.md`; ledger
`.superpowers/sdd/2026-10-19-session-workspace/progress.md`; Tasks 1-15 `d5b484b..94372a8`, then the
W10 fix `af7d2a0`, the e2e migration `d093eee` and the docs commit that follows):
- Skills: `writing-plans` (spec + a 2642-line plan), `executing-plans` + `test-driven-development`
  (RED -> GREEN -> mutation -> commit per task, 17 tasks), `verification-before-completion` (every
  count below was read from output), `chrome-extensions` (the `tabs`/`windows`/`storage` semantics
  behind W7/W9/W10), `systematic-debugging` (the W10 binding race and the e2e page-event race).
- **What shipped** (W1-W17): a binding now means "this session is *loaded* here", so loading a
  session makes the window an exclusive workspace - close what the target does not have, reuse what
  it does, open the rest - and the outgoing session is captured before anything closes. Cleanup is
  observed-set based (a row must have been seen open in *this* window) instead of "not open
  anywhere"; keep sets and closed timestamps are per session; capture, open state, restore, reveal,
  maintenance and close-to-save all resolve the session's bound window instead of the focused one;
  bindings never survive a restart (`onStartup` clears, a wake validates) and nothing auto-loads;
  `BIND_SESSION` is gone, replaced by `LOAD_PREVIEW`/`LOAD_SESSION`/`FOCUS_WINDOW`/
  `SESSION_SAVE_WINDOW`; the manager's rail row has a Load action behind a preview dialog, the popup
  confirms instead of binding and offers "Save this window"; client history records a `sessionId`
  and a dormant row is read-only (`history.needsLoad`); a search hit in a dormant session loads it
  first (W17). `backend/` and `ai-service/` untouched (`git diff --stat` empty on both).
- **The defect the new spec found (W10)**: closing a window did not reliably drop its binding. Chrome
  fires `tabs.onRemoved` for every tab of the closing window *before* `windows.onRemoved`, and
  `badge.markDirty` and `badge.cleanupWindow` each read-modify-wrote `windowBindings`, so the later
  write put the closed window back (observed: window A gone, its binding present with `dirty: true`).
  Fixed by `storage.updateBindings`, a module-level promise chain that also skips the write when the
  change returns the same array; the pin starts both passes concurrently and asserts `[1,2,3]`, and
  it fails (`[1,3]`) without the chain.
- **Three e2e traps, each recorded because they read as product bugs**: `openWindow` waited for the
  next `page` event, and a tab opened by the load satisfied it first, so the "manager" under test was
  an `example.com` page (now a helper resolves the page whose URL matches); a manager page's
  `sender.tab.windowId` resolved to the focused window once two windows existed, so captures pass
  `windowId` explicitly; and `tabs.create` resolves before the navigation commits, so a capture must
  be preceded by a poll on the committed `http` URLs. `legibility.spec.ts` needed two migrations the
  round's plan missed: its kept-dot pin now writes `keepBySession` (the legacy `keepTabUrls` is
  migrated once, so a later write is ignored) and closes both fixtures, because the load now really
  opens them (an open kept tab stays `live`, N3).
- **Mutation proofs actually run** (each: break the line, watch the named pin fail, restore green):
  dropping the `observed` guard in `planCleanup` -> "a row that was never observed in this window is
  never deleted"; capturing the focused window instead of the sender's -> "CAPTURE_NOW uses the
  sender window, not the focused window" (**the two-window e2e stayed green** - the capturing window
  happened to be focused, so the unit test is the pin, not the e2e the plan named); skipping the
  final capture in `LOAD_SESSION` -> "captures the outgoing session before closing anything";
  `windows.getCurrent()` inside `RESTORE` -> "RESTORE opens in the binding window even when another
  window is focused" (created in 9 instead of 1); global keeps -> both `TAB_KEEP` per-session tests;
  and dropping the `sessionId` check from the history gate -> "CLIENT_HISTORY_LIST marks a dormant
  and a legacy entry as needing a load". The seventh proof had no pin at all: nothing asserted that
  a load clears the target's `closedSince`, so that test was **written in this task** and then
  mutation-proved by deleting the line.
- Traps: PowerShell's multi-line `Replace` silently did nothing because the files mix CRLF with a
  BOM-free UTF-8 tail (single-line replacements, or `edit`, work) - the same family as the earlier
  `Set-Content`/`Add-Content` damage; the English guard caught a Vietnamese word left inside a new
  e2e comment (`check-english.mjs` is right to scan comments), and `check-english.test.mjs` must run
  from the repo root (it resolves `extension/...` itself); one 15s post-undo rail wait in
  `undo.spec.ts` missed under the six-worker suite once and now allows 25s.
- Verified (commands run, output read): extension `npx jest` **617/617 (58 suites)**, `npx tsc
  --noEmit` **0**, `npm run build` **OK**, `npx playwright test` **21/21** (20 existing tests + the
  new `workspace.spec.ts`; the full suite also passed 42/42 over `--repeat-each=2`, and
  `workspace.spec.ts` alone 3/3 in parallel); `node scripts/check-english.mjs` **clean (265 files)**
  + `node scripts/check-english.test.mjs` all rules pass; `git diff --stat` over `backend/` and
  `ai-service/` empty. `ai-service/` was not touched and was not run.
- Deliberately not done (W16): restoring pinned state/tab order/active tab, re-grouping reused tabs,
  more than one session per window, auto-load after a restart, per-tab stray selection, and undo for
  a load (switching back is the undo).
- Whole-branch review wave (the round's last step, run fresh-context): verdict With fixes; every finding was verified against the tree before a fix. The review's stated mechanism for the client-history Critical was wrong - `resolveEntryTabs` does rewrite `tabIds` - but the gap was real (it resolved against every window, so a same-url tab in another session's window could be closed by an undo), so CLIENT_UNDO and CLIENT_HISTORY_LIST now resolve inside the entry session's bound window. Also fixed: the primary RESTORE was the only append site without `sessionId` (its Undo was permanently disabled); SESSION_DELETE drops bindings naming the deleted session; LOAD_SESSION proceeds when the outgoing capture was buffered and aborts only on `session-expired` (W3); `planLoad` closes at most one copy per url (W2); the all-zero preview still offers Confirm so an empty session binds (W3); `resetOnStartup` and `validateBindings` both go through `updateBindings` and validation never resurrects a cleared store; `help.bindBody` no longer names the link icon; the popup's show-elsewhere branch gained Cancel; LOAD_PREVIEW failures clear `pendingReveal`. Mutation-proved: dropping the RESTORE `sessionId` fails its history test, and validation writing its stale `kept` fails the startup-reset test. Final gate: extension jest **623/623 (58 suites)**, tsc **0**, build **OK**, Playwright **21/21**, check-english **clean (265 files)**.
- Post-merge logic review found a pre-existing gap that the new model turns into a guaranteed self-undo (W18): deleting a row whose tab was still open in the loaded window only removed the backend row, and the next auto-capture re-added it a sync later. `TAB_DELETE` now carries optional `sessionId`/`url` and `GROUP_DELETE` carries `sessionId`/`urls`; the background closes the matching open copies in that session's window (best effort, after the backend delete, so a failure cannot turn the response into an error), and the Undo toast reopens those URLs once the backend accepts the undo (`showUndoToast` gained an `onUndone` callback). `MaintenancePanel` deliberately sends neither for duplicates (its rows share the keeper url, so closing by url would take the keeper with them), and its stale rows are not deletes at all (W19). Proof: 3 handler tests + the `onUndone` test + the MaintenancePanel payload pins (RED first), the TabRow and GroupRow payload/reopen assertions (a closed row sends no url and must not reopen), and `e2e/undo.spec.ts` now polls that the removed tab's page really disappears and comes back - mutation (short-circuiting the close) failed exactly that poll. **The dormant test was a false green at first**: it mocked `getBindings` while `loadedBinding` reads `getBindingForSession`, so it passed because no url matched rather than because the session was unloaded; it now mocks `getBindingForSession` and gives the window a matching url.
- W19 correction, same day, after the user read the feature: "archive is moving the tab into a group named Archive, not deleting it". The W18 change had made the maintenance panel's Archive/Archive-all a row delete, which contradicts the feature's name. Now a new `ARCHIVE_STALE {sessionId, urls}` message resolves the loaded session's window, rebuilds `{url, tabs}` entries and runs the **same** `executeArchivePlan` the sweep uses (one `Archived` group per window, titled through `tabGroups.update`), appending a `stale-archive` client-history entry - so the move stays undoable. The row survives: `MaintenanceReport.staleTabs` gained `live` and `archivable` (set by the sweep; the group titles are now read even with auto-archive off) so the panel disables Archive for a ghost with no open copy and for a row already in `Archived`, and "Archive all" sends only archivable urls; `executeArchivePlan` takes `{url, tabs}[]` + the group-title map, returns `failedUrls` (it no longer invents a `BackendTab` for a failure) and skips copies already under `Archived` - a second click used to create a second `Archived` group. Auto-archive (M3) is unchanged. Proof: 3 handler tests (the archive itself asserting `tabs.group`/`tabGroups.update`/`sessionTouchedAt`/the history entry, the dormant guard, and idempotency: no `tabs.group`, `archived: 0`, no history row) + the sweep flags test (a copy under `Archived` is listed `live:true, archivable:false`) + 4 panel tests (send shape, ghost skipped, both buttons disabled for a ghost and for an archived row) + a new `e2e/archive.spec.ts` test that turns `autoArchiveStale` off, archives from the panel, polls the real `Archived` group, then asserts the row is no longer archivable and exactly one `Archived` group exists; mutations (deleting the tabs instead of grouping them; dropping the already-archived skip) failed the e2e poll and the idempotency test respectively. Gate after the change: jest **635/635 (58 suites)**, tsc **0**, build **OK**, Playwright **22/22**, check-english **clean (265 files)** + self-test.
- W20, found while re-running the gate: the session-delete e2e was failing 4 of 5 runs, and the failure was a real UI bug, not a flake. The delete writes `sessionTouchedAt`, whose refetch races the `setActiveId(next)` in the delete handler, so `GET_SESSION` could still run with the just-deleted id; the background let the backend's 404 prose ("Session not found") through, the manager had no code to branch on, and `ErrorState` replaced the whole page (the rail never came back). Three changes: `refreshState` keeps a selection only while it still exists in the fetched list (the binding rule still wins when the user has not picked), `ApiError` gained `status` and `GET_SESSION` maps a 404 to the stable `session-not-found` code (new `error.sessionNotFound` in both catalogs), and the manager drops the dead selection and refetches instead of setting `error`. Proof: `App.test.tsx` "deleting the active session falls back to the remaining one instead of the ErrorState" (RED against both old behaviours - reverting both fixes makes it fail), the apiClient 404-`status` test and the handler `session-not-found` test; the e2e went from 4/5 failing to **3/3 then 18/18 at `--repeat-each=2`**, and the full suite **44/44 at `--repeat-each=2`** (the previous best was 42/42). Gate after it: jest **639/639 (58 suites)**, tsc **0**, build **OK**, Playwright **22/22**, check-english **clean (265 files)** + self-test.

History of the 2026-10-20 tab-ordering round (spec + 11-task plan, executed inline per task;
decisions TO1-TO10 + TO-R1/TO-R2 in `docs/decisions.md`, spec
`docs/superpowers/specs/2026-10-20-tab-ordering-design.md`, plan
`docs/superpowers/plans/2026-10-20-tab-ordering.md`; commits `08fa7c0` (spec) / `8114977` +
`18a4370` (plan) / `433100b` (T1) / `c01c76d` (plan correction, T2) / `3a9ea87` (T2) /
`ea0e388` (T3) / `d43966f` (T4) / `f81665b` (T5) / `11c56bc` (T6) / `12e9f56` (T7) /
`97fca88` (T8) / `ac9b076` (T9) / `bdd2f93` (T10), then the docs commit):
- Skills: `writing-plans` (spec + an 11-task plan written against the W-round code), `executing-plans`
  + `test-driven-development` (RED -> GREEN -> mutation -> commit per task, 10 code/test tasks),
  `verification-before-completion` (every count below read from output), `chrome-extensions`
  (`chrome.tabs.query`/`tabs.group` semantics behind the ordering read and the load assertions),
  `systematic-debugging` (the e2e locator trap below).
- **What shipped.** Backend: `Tab.position` (dense inside a group, `@@index([groupId, position])`)
  with a `ROW_NUMBER()` migration backfill (81,451 tabs, 0 shared slots); `tabs.create` appends;
  sync appends and renumbers only; ordered reads everywhere (`position, createdAt, id`) and group
  order pinned to `createdAt, id`; `PATCH /groups/:id/order` (permutation or 400 `order-mismatch`,
  inside one transaction); `PATCH /tabs/:id` gained optional `position` (absent/out of range =
  append, cross-session = 409); undo payloads carry `position` and the tab-delete inverse counts the rows sorting
  before the recorded position, then splices and renumbers (positions are not dense; an old log row
  without one restores at 0).
  Extension: `GROUP_ORDER` message + `apiClient.reorderGroup`; `TAB_MOVE` forwards `position`;
  pure `shared/engine/domain.ts` (`domainKey` over a 13-entry suffix list, `planDomainSort` by
  first appearance, stable inside a domain); native HTML5 drag on a `.drag-handle` with
  before/after edges (within a group and across groups at a chosen index) and a per-group Sort
  button, both without optimistic state - `sessionTouchedAt` refetches and the stored order is what
  repaints; four new catalog keys (`error.orderMismatch`, `error.orderFailed`, `tab.dragAria`,
  `group.sortAria`) in both locales. `ai-service/` untouched.
- **The e2e trap worth keeping.** `getByRole('button', { name: translate('vi', 'group.sortAria') })`
  resolved the **accordion header**, not the Sort button: the header is itself `role=button` and
  Chrome computes its accessible name from its contents, which include the action buttons' labels.
  Playwright's actionability check passes (the click point is a descendant of the resolved element),
  so the spec clicked the header, collapsed the group, and reported an empty `.tab-row` list. The
  diagnosis needed instrumentation, not guessing: a temporary `console.log` in the header's
  `onClick` printed `target=group-title` while the Sort handler never ran, and `evaluate` showed
  `getByRole(...)` resolving `DIV.group-title`. The real drag, the real backend writes and the real
  load were all fine. The locator is now scoped to `.group-title .actions` with `exact: true`, with
  a comment saying why, so nobody "simplifies" it back.
- **Other traps.** jsdom ships no `DragEvent`, so `fireEvent.dragOver(el, { clientY })` silently
  drops `clientY` and every drop reads as `before`; the tests dispatch a real `MouseEvent` with a
  defined `dataTransfer` (`mouseAt`), and `edgeFromPointer` treats a non-numeric `clientY` as
  `before`. `operations.service.spec.ts` needed `mockResolvedValue([])` on `mockTx.tab.findMany`
  and the first edit landed on `mockPrisma.tab` instead (reverted, then re-applied to `tx`).
  The old e2e "400 missing groupId" was **replaced**, not deleted by accident: `groupId` is
  optional now, so that contract no longer exists. PowerShell single-quoted strings do not expand
  backticks and a multi-line `.Replace` on a CRLF/BOM-less mix fails silently; source edits go
  through the editor tools. The backend container had to be rebuilt before the backend e2e ran.
- **Mutation proofs (each: break the line, watch the named test fail, restore green).** T2 the
  permutation check -> the 400 e2e with the order untouched; T3 `at = targetIds.length` -> the
  insert-at-index e2e; T4 `siblings.unshift` -> the last-tab undo e2e; T5 dropping `msg.position`
  -> 3 handler/apiClient tests; T7 dropping `- (from < to ? 1 : 0)` -> the downward-drag test that
  was **added for this mutation** (the plan's own claim that `at = to` would fail it was wrong);
  T8 dropping the `+1` -> the cross-group position test; T9 sending `group.tabs` -> both Sort
  tests; T10 sending `group.tabs` from the Sort button -> `e2e/order.spec.ts` failed at the sorted
  titles.
- **Deliberate limitations (TO8/TO10).** Load opens only the tabs that are missing, so tabs already
  open stay where Chrome has them; pinned state, tab order and the active tab are not restored.
  There is no undo for reordering (the list is one drag away from its previous arrangement), no
  group-level sort, no auto-sort and no cross-session order.
- **Whole-branch review (the round's last step, run fresh-context over `6929c07..HEAD`) returned 0 Critical / 2 Important / 7 Minor, verdict With fixes**; every finding was verified against the tree before a fix. Important 1: the tab-delete inverse spliced the restored row at the recorded `position` as if it were an index into the compacted sibling list, so after a split or an earlier delete a restored tab landed after its neighbour (`A B C D`, delete C then A, undo C -> `B D C`); it now counts the rows that sort before the recorded position and renumbers, pinned by a new unit test (RED first). Important 2: a `GROUP_ORDER` 400 left the manager wedged on the order it tried to send although the toast says it is reloading, so the handler now writes `sessionTouchedAt` in a `finally` (pinned by a new handler test; mutation - deleting the write - fails it). Minors fixed: dropping a tab on its own lower half moved it down one row (`from === to` guard + test), a group with no rows had no drop target (the list now accepts the drop, test), the beyond-the-end move e2e now moves a tab that is not already last, and the TO1/TO2/TO6 wording stopped claiming a density the code does not maintain. Recorded not fixed: split undo does not restore the split-off group's order once that group has been reordered (TO-R3), and `tabs.service.spec`'s `` hands the same object as `this.prisma`, so a write outside the transaction would not be caught. A second adversarial review found one more Important: the header's keydown handler had no `e.target === e.currentTarget` guard, so Enter/Space on the Sort button (or on the Move dropdown) was swallowed and toggled the accordion, and a space typed into the rename input collapsed the group - fixed and pinned by two new tests. Minors also fixed in that wave: `domainKey` now strips a trailing dot (`https://example.com.` no longer sorts as `com.`), the drag handle no longer claims `role=button`/`tabIndex` it cannot honour (the keyboard path is the Move dropdown), the drop-indicator styles test asserts the declarations instead of only the selectors, and the AGENTS/spec/TO-R3 wording was corrected where it still described the pre-fix splice or a density the code does not maintain. Recorded not fixed: a cancelled drag can leave the target row's insertion line until the next hover (cosmetic - there is no shared drag state yet), and `reorder`/`move` write one UPDATE per row inside one interactive transaction, so a very large group is slow and two clients reordering the same group can deadlock (40P01, recoverable - the handler refetches).
- Verified (commands run, output read, after the review wave): backend `npx vitest run` **71/71 (7 files)**,
  `npx vitest run --config vitest.config.e2e.ts` **104/104 (10 suites)**, `npm run lint` exit 0,
  `npx tsc --noEmit` **0**; extension `npx jest` **667/667 (59 suites)**, `npx tsc --noEmit`
  **0**, `npm run build` **OK**, `npx playwright test` **23/23** (22 existing tests + the new
  `order.spec.ts`); `node scripts/check-english.mjs` **clean (269 files)** +
  `node scripts/check-english.test.mjs` all rules pass. `ai-service/` was not touched and was not
  run.
History of the 2026-10-23 session import/export round (spec + 10-task plan, executed inline per task,
TDD RED -> GREEN -> mutation -> commit; decisions IE1-IE10 in `docs/decisions.md`, spec
`docs/superpowers/specs/2026-10-23-session-import-export-design.md`, plan
`docs/superpowers/plans/2026-10-23-session-import-export.md`; commits `71f1129` (spec) /
`3f209ae` (spec fix: import returns a small session summary) / `00960f5` (plan) / `128de87` (plan
corrections), then `8dcd3e5` (T1 export endpoint) / `ab99116` (T2 parser) / `0652f9f` (T3 import
endpoint) / `88eba62` (T4 extension export plumbing) / `764e65a` (T5 import message) / `4b1c814`
(T6 rail export) / `869ba94` (T7 topbar import) / `7f6bfea` (T8 palette) / `e643c78` (T9 e2e), then
this docs commit):
- Skills: `writing-plans` (the spec and the 10-task plan), `executing-plans` +
  `test-driven-development` (RED -> GREEN -> mutation -> commit per task, 9 code/test tasks),
  `verification-before-completion` (every count below read from output), `chrome-extensions` (blob
  download without the `downloads` permission), `systematic-debugging` (the e2e hover trap).
- **What shipped.** Backend: `GET /sessions/:id/export` (owner-scoped, read-only, no
  `updatedAt`/cleanup) returns `{format:'tabulk-session',version:1,exportedAt,session:{name},groups:
  [{name,tabs:[{url,title,favIconUrl}]}]}` in stored group/tab order; `POST /sessions/import` takes
  the raw JSON body with a **10 MB body limit** (`useBodyParser('json',{limit:'10mb'})` in
  `configureApp`) and a 20,000-tab cap, validates through `parseSessionExport` (path-named
  `InvalidExportError`, `ExportTooLargeError`), and writes everything in **one transaction**: a new
  session (existing name -> ` (2)`), groups whose `createdAt` is `base + index` so the file's order
  survives, tabs `position = index`, `lastAccessedAt = now`/`accessCount = 0`, duplicate urls kept,
  embed jobs queued with `addBulk` **after** commit. Extension: `EXPORT_SESSION` merges the
  browser's `keep`/`closedSince` (IE2) and hands back `{filename,text}`; `IMPORT_SESSION` posts the
  text unchanged and maps 413/parse failures to `export-too-large`/`invalid-export`; `exportFile.ts`
  owns `slug`/`exportFilename`/`MAX_IMPORT_BYTES`; the rail row has an Export action behind hover,
  the topbar an Import button with a hidden `input.import-input`, and both are palette commands.
  `ai-service/` untouched.
- **The dependency fact the plan got wrong and the code fixed:** this repo uses legacy
  **`@nestjs/bull`** (`getQueueToken('embed-jobs')`, `InjectQueue`), not `@nestjs/bullmq`; the plan
  was corrected (`128de87`) before any code was written, so no test ever pinned the wrong provider.
- **Two defects found while running the gate, both fixed and pinned.** (1) The blob download revoked
  its object URL synchronously after `anchor.click()`, which can cancel the download in Chromium; it
  now revokes in a `setTimeout(..., 0)`. (2) The e2e had to `hover()` the rail row first:
  `.rail-row-actions` is `display:none` until `li:hover`, and Playwright checks visibility *before*
  it moves the mouse, so the click hung until the 240s test timeout; the spec now says so in a
  comment.
- **Mutation proofs actually run:** removing `anchor.download` failed the App export test;
  deleting the `MAX_IMPORT_BYTES` guard from `importSessionFile` failed the oversized-file test;
  dropping `useBodyParser` failed the 200 KB backend e2e with a 413; the export/import handler tests
  were mutation-proved when written (Tasks 4-5).
- **Traps:** the test cleanup originally assigned `undefined` to `URL.createObjectURL`, which is a
  read-only property in this environment -> capture the originals and restore them with
  `Object.defineProperty`; the PowerShell multi-line `.Replace` used for that edit silently missed
  the LF file, and the editor tool was the fix. Docker Desktop was down (the e2e `fetch failed`),
  and the backend container needed a rebuild before the new routes answered.
- Verified (commands run, output read): backend `npx vitest run` **80/80 (8 files)** +
  `npx vitest run --config vitest.config.e2e.ts` **110/110 (10 suites)** + `npm run lint` exit 0 +
  `npx tsc --noEmit` **0**; extension `npx jest` **681/681 (60 suites)**, `npx tsc --noEmit` **0**,
  `npm run build` **OK**, `npx playwright test` **24/24** (23 existing tests + `transfer.spec.ts`);
  `node scripts/check-english.mjs` **clean (274 files)** + `node scripts/check-english.test.mjs` all
  rules pass. `ai-service/` was not touched and was not run.
- Deliberate non-goals: no merge into an existing session, no per-group/partial import, no bookmark
  HTML (JSON only), no bulk export/backup/cloud sync, no embeddings or operation history imported
  (re-queued instead), no restore-history for imports, no `/search` relevance parity for the first
  minute after an import.

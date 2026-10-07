# Agents.md

This file is for AI coding tools other than Claude Code (Cursor, Codex CLI...) — they have no
per-directory hierarchical loading mechanism like Claude Code's `CLAUDE.md`, so the essentials are
briefly summarised here. If you only use Claude Code you can skip this file — `CLAUDE.md` (root + each package) already covers it.

## Summary
Monorepo with 3 packages: `extension/` (TS, Manifest V3), `backend/` (NestJS), `ai-service/`
(Python/FastAPI). Full details: see `CLAUDE.md` at the root and in each package, plus
`docs/architecture.md`.

When you need to know **what was built, why, and how it was verified** — not just how the code is
shaped — read `docs/decisions.md` (one row per deliberate ruling, each with its reason) plus the
`History of ...` blocks below (one per round of work, with the real bugs, the process, and the
final test counts). Those two files are written to be self-sufficient: quote them when summarising
the project or writing a CV, and do not claim anything they do not record.

## General rules for agents editing code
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

## Owed / not done yet (priority order)
(The most recent round of work is the 2026-10-08 P4 cross-session search round (item 0d below);
its History block is the last one in this file. The open things are number 3 - a deliberate
non-goal rather than an oversight - and the one specced-but-unplanned roadmap item P5. Item 6,
the old Playwright flake, is closed; its evidence stays below as the regression alarm it now is.)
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
   **P5 is specced but has no task-level plan yet** — the agreement is to write that plan
   immediately before it starts, not in advance, so the plan is written against the code that
   exists at that moment (P4's was written 2026-10-08, the day its round started — item 0d).
1. AI auto-split v2 COMPLETED 2026-09-26 — plan: docs/superpowers/plans/2026-09-26-split-v2.md, spec: docs/superpowers/specs/2026-09-26-split-v2-design.md.
2. Embed backfill COMPLETED 2026-09-26 — plan: docs/superpowers/plans/2026-09-26-embed-backfill.md, ledger: .superpowers/sdd/2026-09-26-embed-backfill/progress.md.
   Real verification: DB embedded=74,310/74,310 (missing 0), Redis wait=0 failed=0 (re-running the CLI idempotently already recovered the last 15 stragglers).
3. HelpPanel copy, **1 item left open on purpose** 2026-09-27 (recorded in `docs/decisions.md` H13, not a regression against base):
   - **6 inline emphasis spans are gone** — bold on the two capture-mode names (`Auto`, `Manual`), bold on the two restore-style names (`Native`, `Flat`), one italic phrase in the grace-period paragraph, and bold on the close-and-keep button name inside it. Moving the body text into the catalog flattened them to plain text, so the default-locale help panel lost its bold. `HelpPanel.tsx` today has **zero** `<b>`/`<em>`/`<strong>`/`<i>` tags, which is the quick way to confirm the state; the base version is `git show 2e70f27:extension/src/manager/HelpPanel.tsx` (do **not** diff `2e70f27..HEAD` for this any more — the file has changed a lot since, so that range is now mostly unrelated noise). Restoring means either HTML in the catalog rendered with `dangerouslySetInnerHTML`, or widening `MessageValue` into segments; both were judged not worth it for six words. If it is ever done, it needs a test that pins the markup.
   - ~~The 4 `<dt>` headings were hardcoded English~~ — **DONE 2026-10-01.** All 6 now go through `t()` (`help.syncTitle`, `help.captureTitle`, `help.restoreTitle`, `help.graceTitle`, `help.keepTitle`, `help.bindTitle`), with `vi === en` on the four technical-term titles per H12. Pinned by `HelpPanel.test.tsx` and by `catalogParity.test.ts` (both catalogs must carry the same keys). This bullet used to describe it as outstanding; it is not.
4. **The 6 lost HelpPanel emphasis spans are the only open item from 2026-10-01** — that round is committed at `7e19237` (extension) and in the docs commit that follows it, so nothing about it is uncommitted. Restoring the bold/italic is a deliberate non-goal, recorded in `docs/decisions.md` H13; if it is ever done it needs a test that pins the markup.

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
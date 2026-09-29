# Agents.md

This file is for AI coding tools other than Claude Code (Cursor, Codex CLI...) — they have no
per-directory hierarchical loading mechanism like Claude Code's `CLAUDE.md`, so the essentials are
briefly summarised here. If you only use Claude Code you can skip this file — `CLAUDE.md` (root + each package) already covers it.

## Summary
Monorepo with 3 packages: `extension/` (TS, Manifest V3), `backend/` (NestJS), `ai-service/`
(Python/FastAPI). Full details: see `CLAUDE.md` at the root and in each package, plus
`docs/architecture.md`.

## General rules for agents editing code
- Conventional Commits — **message in English** (user decision 2026-09-27, see `a7e6e8c`)
- Never change the API contract between packages (extension ↔ backend, backend ↔ ai-service)
  without updating both sides at the same time
- Never commit secrets — use `.env`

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
- H1 token convention: every major task writes a one-line summary into this section so the next agent can pick up quickly.

History of Task F — AI auto-split group (2026-09-23, 6-task plan, subagent-driven, commits 18fba22..dc0f4e7, not yet pushed):
- Skills: `brainstorming` (4 decisions settled), `writing-plans` + `ponytail` (spec+plan 909 lines), `subagent-driven-development` (per task: brief → implementer subagent TDD RED→GREEN→commit → fresh reviewer → approve). 5/5 tasks Approved, 0 Critical/0 Important.
- Ruling in Task 2: drop `Field(min_length=2)`, the range check in `_validate` returns 400 (the spec requires 400, pydantic's min_length gives 422).
- Standardised contract: ai-service `POST /cluster {vectors,titles,k?}` → `{labels,names}` (K=2 fixed client-side); backend `POST /groups/:id/split` → session; the extension variant `GROUP_SPLIT {sessionId, groupId}` → the handler writes `storage.local.set({lastSplitAt})` to trigger a manager refresh. Naming: pick a selective keyword from the title (score `freq_in/(1+freq_out)`, fallback "Tach N").
- Tidbits: Prisma cannot read `Unsupported("vector(384)")` → `$queryRaw` + `embedding::text AS vector`; GroupRow.test uses `import { chrome } from 'jest-chrome'` while handlers.test uses `(globalThis as any).chrome`.
- Final counts: ai-service pytest 19/19, backend unit 6/6 + e2e 50/50 + oxlint, extension jest 81/81 + tsc + build + playwright 1/1. The Task F report was produced inline (no subagent).

Task F post-review fix (`d4c5d17`, inline TDD): the final review found 1 Important — after the split the manager did not re-fetch the session (the result was invisible, D2 not met) + 409/403 errors were silent. Fixed in 2 places: (1) the App.tsx onChanged listener is wrapped, `changes.lastSplitAt` → `setSessionTick(t+1)`, and that dependency is added to the GET_SESSION effect; (2) GroupRow `send(GROUP_SPLIT).then(res => !res.ok && alert(res.error))`. 2 new tests, verified 84/84 + tsc + build + playwright 1/1. The ledger was updated at Task 7.

Task G — UI round 1 (2026-09-23, commits `e523f9e` extension + `b4535e0` backend, not yet pushed):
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

History of the embed pipeline fix plan (2026-09-26, subagent-driven, 6 tasks + a fix wave, commits f97b1ac..06295ce, not yet pushed):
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
- New backlog: the BullMQ failed list has 156 old jobs (embed 401) + ~74k tabs awaiting backfill → propose a separate small plan.

## Owed / not done yet (priority order)
(All the recent plans are finished — committed at `f28c775`.)
1. AI auto-split v2 COMPLETED 2026-09-26 — plan: docs/superpowers/plans/2026-09-26-split-v2.md, spec: docs/superpowers/specs/2026-09-26-split-v2-design.md.
2. Embed backfill COMPLETED 2026-09-26 — plan: docs/superpowers/plans/2026-09-26-embed-backfill.md, ledger: .superpowers/sdd/2026-09-26-embed-backfill/progress.md.
   Real verification: DB embedded=74,310/74,310 (missing 0), Redis wait=0 failed=0 (re-running the CLI idempotently already recovered the last 15 stragglers).
3. HelpPanel copy, 2 items left open on purpose 2026-09-27 (both recorded in `docs/decisions.md` H13, neither is a regression against base):
   - **6 inline emphasis spans are gone** — bold on the two capture-mode names (`Auto`, `Manual`), bold on the two restore-style names (`Native`, `Flat`), one italic phrase in the grace-period paragraph, and bold on the close-and-keep button name inside it. Moving the body text into the catalog flattened them to plain text, so the default-locale help panel lost its bold. The exact spans are in `git diff 2e70f27..HEAD -- extension/src/manager/HelpPanel.tsx`. Restoring means either HTML in the catalog rendered with `dangerouslySetInnerHTML`, or widening `MessageValue` into segments; both were judged not worth it for six words. If it is ever done, it needs a test that pins the markup.
   - **4 `<dt>` headings are still hardcoded English** — "Sync now", "Capture mode: Auto / Manual", "Restore style: Native / Flat", "Bind window ↔ session" — while the other two (`help.graceTitle`, `help.keepTitle`) go through `t()`. Base was the same, so nothing regressed, but the panel is now half-localised: switch to Vietnamese and the `<dd>` bodies follow while those headings stay English. Fixing it means 4 new `help.*` keys with `vi === en` (correct per H12, no pixel change).

History of the i18n English-sync plan (2026-09-27, 12 tasks + 5 review rounds, commits `a7e6e8c`..`708b8bd`, merged into local `main` 2026-09-29, not yet pushed):
- Decision: every comment/test name/document in the repo is English; user-facing strings come from `extension/src/shared/i18n/messages.ts`, with Vietnamese as the default locale and English as the fallback. No `chrome.i18n` — the catalog is a plain TS module.
- Task 12 guard: `scripts/check-english.mjs`, run from the repo root (there is no root `package.json`). Two deliberate deviations from the plan's pseudocode, both because the pseudocode did not work: its character range `[\u00C0-\u1EF9]` also matches × ÷ · and all Greek/Cyrillic (flagging `128×128` in clean English), and its allowlist filter was inverted (`.filter(f => ALLOWLIST.has(f))`), so it scanned nothing.
- The guard uses an explicit list of Vietnamese-only characters, and test files are scanned at test-name and comment positions only — the expected Vietnamese in a vi-locale assertion is legitimate. A diacritic scan cannot see a romanized test name, so `ROMANIZED_VI` is a second net; it is the net that caught the last straggler, `restore.spec.ts`'s `qua real Chrome` → `via real Chrome`.
- Prefer line-scoped allowlist entries (`file::substring`) over whole-file ones: a whole-file entry lets a new untranslated comment hide behind an old legitimate line. `scripts/check-english.test.mjs` asserts every rule can still fail — it caught exactly that hiding bug plus the missing test-comment scan, and a guard that cannot fail is a no-op.
- Five review rounds, each one finding real defects in the previous round's *fix*: the test-name backward walk, `isComment` quote-state, and the doc/benchmark numbers were all wrong first and corrected after review. Round 5 reviewed the guard adversarially for false positives on clean English and found that I had deleted a self-test case while leaving a duplicate behind — the case count stayed flat, so the suite was quietly weaker. The durable lesson: **assert the case count and the case names, not just that the suite is green**, and prove every pin by mutation (revert the fix in a scratch copy, confirm the suite then fails). Round 5's own first repair of a broken pin was also wrong (it used an English string, which passes whether or not the guard marks it) and only the mutation check exposed it. Self-test: 34 cases, 4/4 mutations caught.
- Documented as deliberate decisions rather than left as surprises: a vi-valued `it.each` table row is rejected (a line scanner cannot tell it from a vi test name — which is why `viSettingsCopy.test.ts` is a plain loop), an opener inside a comment no longer anchors a name, and a block comment in a test file whose content lines lack a leading `*` is invisible. H12 is about rendered *text*, not markup: moving HelpPanel copy into the catalog flattened 6 `<b>`/`<em>` spans, judged not worth re-introducing HTML in the catalog.
- Final verification at `708b8bd`: guard clean 202 files, self-test 34/34, extension jest 243/243 (33 suites) + tsc + build + Playwright 1/1, backend unit 28 + tsc + E2E 59/59 (9 suites), ai-service pytest 32. The 202 vs 198 file difference between `main` and the worktree is the 4 untracked backup zips at the repo root — the guard scans and correctly skips them as binary.
# Decisions (Decision Log)

This file records the user's major decisions since the start of the project — architecture, how to
approach a problem, and the major rulings. Every entry is a deliberate decision with a short reason.
It is the reference source for agents/contributors before they change code.

## A. Overall architecture

| # | Decision | Reason |
|---|---|---|
| A1 | **3 separate packages**: `extension` (TS/MV3), `backend` (NestJS), `ai-service` (Python/FastAPI) | Deliberate polyglot — the right language for the right problem, showing a range of skills |
| A2 | **Backend = NestJS**, not Java/Spring | Learn another stack for the CV; NestJS maps nearly 1-1 to Spring Boot (DI, Controller/Service, Module) so a known architecture transfers easily |
| A3 | **The AI service is split out in Python** | The embedding/clustering ecosystem (sentence-transformers, scikit-learn) is strongest in Python |
| A4 | **pgvector on the Postgres we already have, no separate vector DB** (Pinecone/Weaviate) | Removes one system to operate; the same Postgres serves both relational data and vectors |
| A5 | **ORM: Prisma** (not TypeORM) | Better type safety, fewer migration bugs, a modern signal |
| A6 | **Self-hosted `sentence-transformers` embeddings**, no external API calls | No third-party dependency, runs on our own infrastructure — fits portfolio scale |
| A7 | **Backend ↔ AI service through a BullMQ + Redis queue** (the backend pushes the job, returns 202, the AI consumes asynchronously) | Learn a queue technology that is in demand right now; there is a ~1000 req load test to validate throughput |
| A8 | **Internal endpoints `/internal/*`** with an `x-internal-key` guard (no user JWT) | Stops an outside client holding a valid JWT from calling the internal API; returns 403 on a wrong key |

## B. Contract & data handling

| # | Decision | Reason |
|---|---|---|
| B1 | Never change the API contract between packages without updating both sides at the same time | Avoids extension ↔ backend ↔ ai-service silently drifting apart |
| B2 | **AI split: K=2 fixed client-side**; contract `POST /cluster {vectors,titles,k}` → `{labels,names}` | Simpler MVP; the client decides the number of groups |
| B3 | **Split group naming**: pick a keyword from the title with the score `freq_in/(1+freq_out)`, fallback "Tach N" | A keyword is more meaningful than "group 1/group 2"; the fallback covers when no keyword is found |
| B4 | With pydantic: **drop `Field(min_length=2)`, the range check in `_validate` returns 400** | The spec requires 400; pydantic's default returns 422 for a wrong type |
| B5 | **Hybrid search**: when the vector query returns 0 rows → fall back to ILIKE on lowercased title/url | Search still works before embeddings exist (a newly added tab has not been embedded yet) |
| B6 | **Embedding dimension mismatch is guarded** in ai-service (`/embed`) | Prevents a silently wrong dimension when the model is swapped |
| B7 | **Prisma cannot read a `vector` column** → use `$queryRaw` + `embedding::text AS vector` when reading | Prisma's limitation with the `Unsupported("vector(384)")` type |
| B8 | The backend returns 404 when there is no embedding yet → **fixed by not throwing early**, so the session surfaces the 401/409 error clearly | Errors must be transparent on the client side, no 404 should leak out |

## C. Session & tab lifecycle

| # | Decision | Reason |
|---|---|---|
| C1 | **Close-to-save**: closing a real tab = saving the change into the session | The MVP targets "capture → merge → restore" |
| C2 | **Restore defaults to `missing` mode** — only reopen tabs that are no longer on the window | Avoids creating duplicates |
| C3 | **"Switch session" = swapping the live bound window**, not moving data | Clear semantics, avoids confusion with capture/merge |
| C4 | **Removing a tab must delete it from the UI immediately** (without waiting for a refetch) | Immediate feedback, the user sees the result instantly |
| C5 | **Phase 2 — 2 remove-tab flows** (still owed): by default **close-clean** (close + remove from the session); **close-restorable** (closed to save RAM but still saved so it can be restored) chosen deliberately by the user from the manager | Two different semantics; needs its own spec |
| C6 | Update the `sessionTouchedAt` marker on TAB_DELETE / TAB_MOVE / GROUP_SPLIT → re-trigger GET_SESSION | The UI must always reflect the latest state (fixes "removing a tab does not update immediately") |

## D. UX / Interface

| # | Decision | Reason |
|---|---|---|
| D1 | **Popup Sync now is the `primary` button** (accent orange, taller than the other buttons) | The popup's single most important action |
| D2 | **New session is only the text "+ New session"**, no icon/box | Simple, matches the mock |
| D3 | **Important buttons (Split, Sync now) must have a confirmation TOAST in the corner of the screen**, it disappears on its own, no click needed | The user knows it was confirmed; **do not use a modal in the centre to notify** |
| D4 | **After confirming, the form closes by itself** — do not leave the checkbox/dialog open and make the user think it did not work and press again | Avoids a double action (pressing split twice) |
| D5 | **Move tabs in batches**: the checkbox sits inline on the same row as the tab name (not a separate checkbox panel) | Fast interaction, not detached from each tab's context |
| D6 | **SessionRail hover**: a session that is already bound has no bind button → hide the count on hover | So the count does not "stick out" and clash with the button area |
| D7 | **Search**: the link opens a new tab with `target=_blank`; **clicking a tab name → scroll to & flash to that tab's row** in the manager; the link is a small `↗` icon (the long URL hides in the tooltip and does not take up the tab-name space) | The tab name always has display priority; the link does not cover the title |
| D8 | **Search shows the favicon next to the title** like the tab list, falling back to the first letter | Fast recognition by icon |
| D9 | **Settings gear in the topbar** (not in the statusline); SessionRail has a bind/delete button per row with confirmation | Clear hierarchy: view-level action vs per-session action |
| D10 | **The manager auto-offsets the active session when deleting the currently active session** | Avoids the active pointer drifting out of sync |
| D11 | **Deleting a group/session must use a custom confirm dialog** (not window.alert) | Safety + a consistent UI; the dialog closes itself after confirming |

## E. Extension / testing techniques

| # | Decision | Reason |
|---|---|---|
| E1 | **The UI must not call `chrome.*` directly** — everything goes through `send()` / the type-safe protocol (`UiToSw`/`SwResponse`) | The UI and the background stay separate, testable with a mocked message |
| E2 | **`sendMessage` is always 2-arg** (msg, callback) even for fire-and-forget | RTL tests require a callback fn; avoids an `undefined` callback |
| E3 | **Test stack**: jest 27 + ts-jest + TS 4.9 (peer dep jest-chrome); RTL for the final manager/popup | jest-chrome is not compatible with jest 29 |
| E4 | **E2E uses the Chromium bundle, not real Chrome** (`channel: 'chromium'`) | Chrome has dropped the side-load extension flag |
| E5 | **The Playwright profile is created fresh with mkdtemp every time** | An old profile keeps the service worker cache → stale token/state |
| E6 | **Only declare the manifest icons once the real icon files exist** | The build does not break when the icons have not been generated yet |
| E7 | **`import { chrome } from 'jest-chrome'`** in GroupRow/popup tests; `(globalThis as any).chrome` in manager handler tests | 2 patterns coexist; keep each one as is, per file |
| E8 | **TDD Iron Law** — RED → GREEN for every small task, run the full suite before reporting done; verify tsc + build + playwright | Quality + catching regressions (it has already caught many real bugs) |
| E9 | **Work in small steps, stopping for the user to review before moving to the next one** | The user controls the direction step by step |
| E10 | **PowerShell UTF-8 quirk**: redirect jest/tool output → temp file `$env:TEMP\opencode\*.txt` then read it back | Avoids garbled text through the pipeline |

## F. Kill switch / scope (decided NOT to do in this phase)

- No Next.js/SSR for the manager UI (it is only an internal extension page, no SEO needed).
- Do not install Redis/AI service for dev while it is not needed (only run them for E2E/load tests).
- Do not chase "AI split into more groups + smart naming" — come back to it after Phase 2 is finished.

## G — Phase 2: close-clean vs close-restorable (2026-09-24)

- Default close-clean: a tab closed in the browser → after CAPTURE_NOW/GET_SESSION, a tab that is
  not reopened (in any window) AND not in the keep set AND has been closed for ≥ 120s → auto TAB_DELETE.
- A fixed 120s grace period (`engine/cleanup.ts GRACE_MS`) guards against reload churn — only tabs
  closed stably are deleted; the `closedSince` key is stored per URL in `storage.local`.
- close-restorable is chosen deliberately from the manager: a Keep toggle or a "Close & keep" button per tab
  (TAB_KEEP / TAB_CLOSE_KEEP). Keep persists until the user turns it off; it is not auto-cleared on reopen.
- Entirely client-side — the backend contract does not change; "closed" is still inferred from openUrls.
- openUrls is always all windows (avoid deleting a tab that was opened in another window by mistake).
- Cleanup never fails the sync: each deleteTab has its own try/catch.
- SYNC_FLUSH does not run cleanup — flushIfDirty runs CAPTURE_NOW first, and cleanup runs inside CAPTURE_NOW/GET_SESSION; the offline buffer only replays and never touches closedSince.

## H — Bilingual UI + repository-wide English sync (2026-09-27)

| # | Decision | Reason |
|---|---|---|
| H1 | **Hand-written TypeScript message catalog + React context, NOT `chrome.i18n`** | Verified against the official Chrome docs: the API is exactly `getMessage` / `getAcceptLanguages` / `getUILanguage` — **there is no setter**. The locale is the browser's UI language, so it cannot express "the user chose English on a Vietnamese browser". A library is also unjustified for 118 strings |
| H2 | **Vietnamese is the default locale, English is the switch** | The product is Vietnamese-first |
| H3 | **The language control lives in Settings → Language only** (not in the popup) | Settings already live in one place; a second settings surface would be redundant |
| H4 | **`en` is the source of truth, declared `as const`; `vi` is typed `Record<MessageKey, MessageValue>`** | A key present in one catalog and missing from the other becomes a **compile error** instead of a runtime blank |
| H5 | **A missing key falls back to `en`, then to the key string itself** | A visible `group.splitDone` beats an empty label when a bug ships |
| H6 | **Minimal pluralisation `{ one, other }` selected by `count === 1`** | Four keys take a `count` (`popup.tabsCount`, `group.splitDone`, `group.deleteConfirmMessage`, `group.moveSubmit`) and three of them are plural objects; an ICU engine is unjustified |
| H7 | **The 8 machine error codes map to `error.*` keys, unknown codes fall back to the raw code** | Removes the raw-code leak *and* the defect where icon buttons had English `aria-label` next to Vietnamese visible text — a screen-reader user heard a different language from a sighted user |
| H8 | **Test assertions: explicit literals for short labels, catalog lookup for long prose** | Copy edits should not break tests, but a test that reads its expectation out of the catalog it tests proves nothing about the wiring |
| H9 | **All project-owned content is English; Vietnamese survives only in the catalog** and in deliberately exempted data files | Verified by a machine-checked guard, not an assertion |
| H10 | **No API contract change** — backend/ai-service error strings stay Vietnamese and are allowlisted in the guard | Routing them through the catalog needs a contract change, which this work deliberately avoided. The `InternalKeyGuard` + JWT boundary stays as it was |
| H11 | **The `.agents/skills/**` trees are never translated** | Vendored upstream packages; editing them would create merge conflicts against upstream and is not our content |
| H12 | **`vi` values reproduce the pre-catalog UI's rendered text exactly, English glosses included** | Final review found 7 SettingsPanel values had been "cleaned up" into plain Vietnamese. That silently changed the default-locale UI. The glosses are now restored and pinned by `viSettingsCopy.test.ts`, which asserts literals rather than reading the catalog back. The invariant is about rendered TEXT; the two places where markup around that text differs are listed in H13 |
| H13 | **Two deliberate deviations from the pre-catalog UI: `aria-label` language, and lost `<b>`/`<em>` emphasis in HelpPanel** | **(1)** The same review noted SettingsPanel's 4 `aria-label`s were English while their visible labels were Vietnamese. A screen-reader user should hear the label they can see. This is the fix H7 describes, applied to the new surface. **(2)** Moving HelpPanel's body text into the catalog dropped 6 inline emphasis spans: bold on the two capture-mode names, bold on the two restore-style names, one italic phrase in the grace-period paragraph, and bold on the close-and-keep button name inside it. (Diff `2e70f27..HEAD` on `HelpPanel.tsx` to recover the exact spans.) The text is identical, so H12's invariant holds, but the default-locale help panel is no longer bold where it used to be. Accepted rather than fixed: restoring it means either putting HTML in the catalog and rendering it with `dangerouslySetInnerHTML` (an XSS-shaped pattern for a translation file) or widening `MessageValue` into segments, and neither is worth it for six words of emphasis. Recorded here so nobody reads H12 as a claim about markup, and left as an explicit backlog item |
| H14 | **The guard scans untracked files and forbids whole-file allowlist entries for source** | Review found it read only `git ls-files`, so it was blind precisely when AGENTS.md says to run it: just before reporting done, with the new files still untracked. The guard's first version also shipped 12 whole-file entries — 11 source files plus the `docs/superpowers/` archive — which silenced **1,120 lines** of source to exempt a handful of legitimate lines each. Those are now line-scoped `file::substring` entries: **25** of them across 10 files, the largest being 11 in `ai-service/tests/test_clustering.py` (its tokenizer fixtures are accented Vietnamese by design). Only 2 whole-file entries remain, both justified on their own line in the script: the historical archive, and the clusterer's stop-word list, which must stay Vietnamese or tokenization changes |
| H15 | **28 of 118 keys have `vi === en`; only 4 of those are a deferred copy change, not a bug** | 28 keys are byte-identical across the two catalogs, and that is mostly H12 compliance, not a gap: 24 of them were **already English in the pre-catalog UI** (`popup.syncNow`, `manager.settings`, `settings.native`, `group.splitAria`, …), so `vi === en` is what the user already saw. The 4 that stand out are `popup.restoreMissing`, `popup.closeToSave`, `popup.openManager` and `auth.email` — keys that were dead in the catalog until the wiring commit connected them to the components that had been rendering that English text all along. A second review read the wiring as "localising the default UI"; it changes no pixel. Translating those 4 is a real UI copy change and belongs in its own pass, where the diff is the translation itself and not a refactor. Count them with `node` importing the catalog, not by reading the table above |

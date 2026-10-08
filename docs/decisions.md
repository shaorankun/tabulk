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
| H15 | **28 of the 125 keys have `vi === en`, and none of them is untranslated copy** | 28 keys are byte-identical across the two catalogs, and every one of them is deliberate. 24 were **already English in the pre-catalog UI** (`popup.syncNow`, `manager.settings`, `settings.native`, `group.splitAria`, …), so `vi === en` is what the user already saw; the other 4 are the technical-term HelpPanel titles added 2026-10-01 (`help.syncTitle`, `help.captureTitle`, `help.restoreTitle`, `help.bindTitle`), which H12 requires to stay identical. The 4 keys this entry originally flagged as a deferred copy change — `popup.restoreMissing` ("Restore missing"), `popup.closeToSave` ("Close-to-save"), `popup.openManager` ("Open manager"), `auth.email` ("Email") — **were translated in the `vi` catalog on 2026-10-01**, which closes the gap; `popup/App.test.tsx` pins the rendered result as exact strings, because those five assertions had been silently riding on `vi === en` (they matched the English text while the UI shipped Vietnamese). Note the denominator moved 118 → 125 as keys were added, so the two "28"s are a coincidence of the count and not the same set of keys. Recount with `node` importing the catalog, not by reading this table |

## I — Extension UX round: modal, responsive drawer, one-click tabs (2026-10-01)

| # | Decision | Reason |
|---|---|---|
| I1 | **One shared `Modal` primitive with a single `size="narrow"` variant, and no portal** | Three surfaces needed the same behaviour (Settings, Help, Confirm) and each had grown its own: no portal because no ancestor carries a `transform` or `filter`, so a portal would buy nothing and cost a container to own. Focus moves to the panel on open and returns to the opener on close; Escape and outside-click both dismiss; `aria-modal` + `aria-labelledby` + a real close button. Only Confirm differs, and only in width, so the variation is one prop rather than a second component. The alternative — a third "dialog" library — was rejected as unjustified for ~60 lines |
| I2 | **Below 720px the session rail becomes a fixed overlay drawer, not a narrower column** | Measured, not assumed: at a 400px viewport the fixed 236px rail plus a 251px topbar min-content put **605px of content into a 385px client width**, so the page scrolled sideways by 220px and `Sync now` sat off-screen where it could not be reached. A narrower column was rejected because 236px is already the floor for a session name plus its count and hover actions, and the rail is the *secondary* surface — the list of tabs is what the user opened the page for. Overlaying hands the full window width back to the list. The drawer leaves the tab order when closed (`visibility: hidden`, not just `translateX`) because a translated-off-screen panel is still focusable, and a keyboard user would tab into a drawer they cannot see |
| I3 | **`min-width: 0` on a flex parent does not stop horizontal overflow — the children must be allowed to clip** | The counter-intuitive half of I2, and the part worth remembering. `min-width: 0` on `.topbar .meta` let the *box* shrink below its min-content, but each child kept its own min-content, so the row still stuck 22px out of the window. The fix needed the count itself to be shrinkable and clip. The proof is in the log: with only `min-width: 0` the new E2E **passed when run alone and failed when the whole suite ran** (407 vs 386px). A single green run is not evidence for a layout change — measure which elements exceed `clientWidth`, and re-run the full suite. Hiding the search-shortcut badge turned out to be load-bearing rather than cosmetic: removing exactly that rule brought the overflow back |
| I4 | **A tab is matched to a live browser tab by URL; `ACTIVATE_TAB` sends the URL, never an id** | The id in the database is a database id, not the id Chrome assigned, so there is nothing else to send. Matching rules, each pinned by a test: http(s) only, so an exact match can never jump the user into `chrome://settings`; the already-active tab wins when the same URL is open twice, because two tabs of one site is normal and the tab they are looking at is the one they meant; a match without a `Tab.id` is skipped, because the API marks the id optional. Then `tabs.update({active})` **plus** `windows.update({focused})` — confirmed in the official Chrome docs that `active` changes the active tab *within* its window and does not raise the window, so a click calling only the first would light the tab in a window still behind the manager. Deliberately unauthenticated: it moves the user's own focus, and a logged-out manager still has a rail of sessions worth browsing |
| I5 | **Clicking a closed tab shows a toast; it does not reopen it. The failure must be visible** | The manager already knows from `openUrls` that the tab is shut, so spending a round trip to be told the same thing is waste. But `openUrls` is a snapshot — the user can close the tab after the last sync — so the background can still answer `tab-not-open`, and that answer has to reach the user or the click looks like it did nothing. Search results keep the older behaviour (reveal the row in the manager, do not switch the browser): search is for *locating* a row, the title is for *navigating*, and silently hijacking the browser from a search list would be surprising |
| I6 | **The search badge names the platform's own modifier key, and is hidden below 720px** | The keydown handler has always accepted Ctrl **or** Meta because they are the same physical chord, but only one of them exists on the user's keyboard, and telling a Mac user to press Ctrl is worse than saying nothing. `navigator.userAgentData.platform` first, `navigator.platform` as the fallback, read **per call rather than cached at import** — a module-level constant would freeze whatever the first render happened to see, and would silently break the test that stubs the platform to prove the badge follows it. Hidden on narrow windows because it is 60px of a 400px topbar and the shortcut keeps working regardless. The static `mockup/manager.html` carries a comment pointing back at `platform.ts`, because a mockup that says `Ctrl K` next to a Mac build that says `⌘ K` is a second, invisible copy of the same rule |

## J - Legibility sweep, full-width group rows, geometric logo (2026-10-01)

| # | Decision | Reason |
|---|---|---|
| J1 | **`--accent` split into `--accent-ink` (text or fill) and `--on-accent` (text on that fill); `--accent` stays a graphics colour** | One token could not be both: white on `--accent` measured 3.58:1 and `--accent` as text on `--accent-soft` 3.23:1. Light `#c2410c` + white = 5.18, dark `#f0763a` + `#141110` = 6.58. The primary hover also moved to `#b0430b`, because the old `#d8510b` dropped white text to 4.12:1 the moment the pointer arrived - a contrast bug that only exists on hover. `.chip--live` deliberately keeps `--accent`: it renders no text of its own, only a dot, and a dot is a graphical object that clears 3:1 |
| J2 | **`--muted` #78716c → #726b67** | #78716c measured 4.40 / 4.40 / 4.17 on the three surfaces `--muted` is actually used on (`--bg`, `--bg-2`, the group-row hover), so it failed AA on two of the three. The new value is 5.01 / 4.80 / 4.55 |
| J3 | **The popup's session `<select>` is capped at 132px and given `min-width: 0`** | A select sizes itself to its widest `<option>`, so one long session name made it 496px wide inside a 320px popup: the document scrolled to 528px and the name beside it, carrying `min-width: 0`, was squeezed to 0px and rendered no text at all. Capping the width gives the name its box back, and the option text still reads in the closed control's own truncation |
| J4 | **24x24 icon targets, and the tab title's hit area is grown with padding plus an equal negative margin** | 24px is the WCAG 2.2 AA minimum target size; the icon buttons were 22px. The title reaches a 25px hit box that way rather than through a taller row, so the visual rhythm of the list did not change |
| J5 | **Type scale 18 / 14 / 13 - session heading, group name, tab title** | The group name is the heading of its block, so at 13px it was the same size as the tab titles beneath it and only the weight differed, which made the list read flat. The rail name stays 13px: it is navigation, not the content being scanned |
| J6 | **No measure cap on the detail column - the url is right-anchored on the tab row instead** | The column was capped at 864px to stop a single 781px line of title with an empty right third. That empty right third was a property of the *row*, and pushing the url to the row's right end fixed it there - so the cap outlived its reason and on a 1920px screen left the group bars 832px wide inside 1684px of space, which reads as a broken layout rather than as a comfortable measure. A long title still ellipsises, so nothing overflows. The E2E now pins the opposite (`the group bar is not full width`), and re-adding `max-width: 864px` makes it fail |
| J7 | **The mark is three geometric bars, and the icon generator uses no font** | The old mark was the letter "T" set in Segoe UI Bold by `scripts/gen-icons.ps1`: the PNGs depended on a font being installed, 16px was four blurred pixels, and white on the accent tile was 3.58:1. Ink `#1c1917` on `#e8590c` is 5.25:1, the three bars read at 16px (9 / 6 / 4px), and they say what the product does - a group of tab rows - where a "T" only said "Tabulk". The in-app mark and the 16/48/128 PNGs are now the same drawing. The first taper (14/10/6) left the third bar 3px wide at 16px, so it became 14/11/7 - the reason to look at the render before shipping |
| J8 | **A stylesheet guard: every rule that hardcodes a hex in a border property needs a dark-mode override** | `.restore-progress` shipped the only one - a 1px `#f5c3a8` border that stayed a pale peach line on the dark restore banner. No test could see it: jsdom neither lays out nor computes colours, and a token cannot express "this one is a border, not a fill". So `src/styles.test.ts` parses `styles.css` and reports the selectors with no `html[data-theme="dark"]` counterpart; on its first run it named exactly that one selector. Its first version also reported two rules whose *comments* it had swallowed into the selector, which is why comments are stripped before parsing - a guard that cries wolf gets ignored |
| J9 | **The orange swatch on every group row is left alone; it is not a colour feature** | It is hardcoded `#e8590c` and `BackendGroup` carries no colour, so it is identical on every row and identifies nothing. It is also not the Chrome tab-group colour, so the colour the user sees while the extension is closed is a different one. Making it real means a colour column through Prisma, the DTO, the protocol and the UI. Deliberately out of scope this round |

---

## K - Command palette, Ctrl+P (2026-10-01)

| ID | Decision | Reason |
|---|---|---|
| K1 | **Ctrl/Cmd+P opens the palette; Ctrl/Cmd+K keeps the topbar search** | Two chords for two different jobs - run a command vs filter one list. Repurposing K would have been discoverable only by the person who wrote it, and K is the chord the topbar badge advertises. The E2E presses both |
| K2 | **The matcher is a subsequence match scored on three terms (adjacent run, word start, gap), over a Vietnamese-folded string** | A command palette has to match what a user half-remembers, which no exact `includes` can do. Three terms because each earns its place: the run is what the eye looks for, a word start beats a mid-word hit, and without the gap term `set` would score the same in `Settings` and in `Asset editor`. No fuzzy-matching dependency for 61 lines. The folding is measured, not assumed: U+0111 (the Vietnamese d) is a letter shape, not a combining mark, so NFD leaves it in place and it needs its own step |
| K3 | **The destructive command is not offered for an empty query** | One Enter on the default list must not delete a session. It is still in the command list, so typing `delete` reveals it - the flag is about reachability, not existence |
| K4 | **No new message type: the palette sends the messages the buttons already sent** | So the protocol, the backend and the ai-service are untouched - `git diff --stat` on both is empty for the whole round. The only new shared code is two catalog keys per locale |
| K5 | **`action:settings` carries `settings.title` as a keyword** | Its label is deliberately the English word `Settings` in every locale (H12), so a Vietnamese user typing the name the app itself shows two seconds later - `cai dat` - found nothing. This was found by pinning the E2E's own query in a unit test against the real catalog, not by running the browser: the plan's E2E would have failed at `toHaveCount(1)` |
| K6 | **The highlighted row changes shape as well as tint: an inset 2px bar in `--accent-ink`** | `--accent-soft` on `--bg` measures 1.06:1 in the light theme and 1.13:1 in the dark one, and these rows are picked with the arrow keys. Inset shadow rather than a border, so moving the highlight cannot shift the labels. Pinned by a third test in `styles.test.ts`, which reads the sheet because jsdom computes no contrast |
| K7 | **The help entry is a full `<dt>`/`<dd>` pair, not a bare `<dd>`** | The plan added a `<dd>` next to the capture row, which files a keyboard shortcut under `Capture mode: Auto / Manual` - an unrelated heading - and is invalid HTML in a definition list. The seventh pair also keeps every existing `dd` index in `HelpPanel.test.tsx` valid |
| K8 | **`Modal`'s focus restore is conditional** | The palette claims the input on mount (its effect runs after Modal's, so `autoFocus` alone loses the race) and then deliberately hands focus to the topbar search. An unconditional restore took that focus straight back on unmount, and the command looked like it did nothing - which a test asserting only "a message was sent" reports as a pass. The E2E parks focus on a rail row first, so "the Modal gave it back" and "the command moved it" cannot both hold |

| D1 | **P2 ships the manager swatch and the shared colour rule; capture-side grouping is deferred to P2b** | Restore already mirrored to `chrome.tabGroups` before this phase, so the shared colour rule was the only thing missing. Capture is flat by construction - `captureWindow()` returns `CapturedTab[]` with no group id and `syncMerge` posts a flat tab list - so grouping on capture is a contract change across two packages, which deserves its own decision and its own plan. Deferring it kept this phase inside one package, with an empty `git diff` over `backend/` for the whole phase |
| D2 | **The colour is derived from the group id, so `Group.color` and its migration were dropped** | A column means carrying a value through Prisma, the DTO and `protocol.ts` and keeping it in sync, for something that is a pure function of an id that nothing can override yet. The cost traded for it: changing the palette size recolours every group once, so `tabGroupColor.test.ts` pins indices per id and a palette change surfaces there as a diff rather than as a silent recolour on the next restore |
| D3 | **Chrome has 9 tab-group colours** | `grey, blue, red, yellow, green, pink, purple, cyan, orange` in that order, verified against the extension API docs, the MDN `tabGroups.Color` page and Chromium `components/tab_groups/tab_group_color.cc`. The roadmap said 12. This palette shipped with 8 entries for months, `orange` unreachable, and no test caught it because the only colour test range-checked the index |
| D4 | **The swatch is a `--swatch-*` token named after its colour, not a hex** | Chrome resolves its group colours through its `ColorProvider` and they shift with the theme, so no sRGB value in this repo could honestly be called the Chrome colour. Nine tokens follow light/dark like every other token, and `styles.test.ts` requires a dark counterpart for each - the same rule that caught the lone hardcoded `#f5c3a8` in the legibility round |
| D5 | **A swatch is a graphical object, so the bar is 3:1 against both the resting and the hover surface** | The bar measures 3x24px, which is a WCAG 2.2 non-text contrast case at 3:1 rather than text at 4.5:1. Measured: the light set spans 4.08-6.37 on `--bg` and 3.71-5.78 on `.group-title:hover`; the dark set 6.58-9.04 and 5.13-8.45. The guard re-derives the ratios instead of trusting the numbers in the comment, because a guard that copies its own answer is not a guard |

## P2b - Capture-side grouping (2026-10-02)

| ID | Decision | Reason |
|---|---|---|
| P2b-D1 | **The contract carries a group title per captured tab, never a colour** | `CapturedTab` gains `groupTitle?: string` and nothing else. The backend colour stays a pure function of the group id (P2 D2), so Chrome's own group colour - the one value the capture knows for certain - is deliberately discarded: sending it would put a second, overridable source of truth next to the derived one and undo the migration P2 refused to write |
| P2b-D2 | **Within a session a group's identity is its title; across sessions titles are unrelated** | `syncTabs` looks for a group with that name **in this session** and reuses it, else creates it. Two sessions may each hold a `Research` and that is not a collision. No `@@unique([sessionId, name])` was added because this round is explicitly no-migration - which is also why the concurrency race below is deferred rather than closed |
| P2b-D3 | **A tab the user moved in Chrome is moved in the backend, scoped to the tabs in the capture - sync stops being append-only** | Otherwise the manager gradually disagrees with the window the user is actually looking at. Scope is bounded: only tabs present in the capture are moved; a closed tab is not in the capture, is not moved and is not deleted. The OpenAPI summary was rewritten to say the endpoint is no longer append-only |
| P2b-D4 | **A captured tab with no `groupTitle` lands in `Synced`, and an absent title never means "move to `Synced`"** | Ungrouped = the existing behaviour, which is what makes the feature safe to ship with no setting: a window without groups behaves exactly as before. The move guard is on truthiness, so one failed `tabGroups.query` degrades that capture to ungrouped instead of dragging every grouped tab out of its group |
| P2b-D5 | **No new setting** | `captureMode` already separates an automatic background capture from a deliberate manual sync. A `groupOnCapture` toggle would add a catalog key, a SettingsPanel row and another state to keep in sync, for a behaviour nobody asked to switch off |
| P2b-D6 | **`mergeTabs` gains a `toMove` bucket - the spec's claim that it was unchanged was wrong, and shipping that claim would have shipped a dead feature** | The old diff queued a refresh only when the title or favicon changed, so a pure drag into another group produced **no payload at all**: the tab read as a duplicate and was dropped before the request was built. Exactly one bucket per tab - a tab that both moved and changed title goes to `toRefresh` carrying `groupTitle` - so no URL is sent twice and the response's `duplicates` stays honest |

Deferred from this round, recorded here because the round's rule was no locking and no migration:

- **Concurrent `findFirst`-then-`create` can create two groups with the same name in one session**
  (reproduced 4 of 5 times in the Task 3 review). `existingGroups` is read before the transaction, so
  two syncs creating the same new name can both miss and both create. The race pre-exists P2b - the
  `Synced` lookup always had it - but the exposure widens from one fixed name to every group name the
  user's window produces. Accepted and deferred: the UI tolerates a duplicate because grouping is by
  title, and the durable fix (`@@unique([sessionId, name])` + upsert, or an advisory lock) is
  migration work for a later round.
- **The `xmin` poll in the move pin (`backend/test/sync.e2e-spec.ts`) exits silently on its 5s
  timeout.** A worker slower than 5s then produces a **false red** whose message will not explain
  itself; it can never produce a false green. Making the timeout an explicit failure is deferred with
  that file's other test-robustness items.
- **A whitespace-only Chrome group title is not rejected.** `capture.ts` skips a falsy title but not a
  blank one, so a group titled `" "` would be created and matched as a real name. Trivial to add a
  `trim()` guard; deferred because it needs the user to name a group with only spaces.
- **A moved-and-refreshed row is written twice inside the transaction** (`sync.service.ts`: one
  `update` for the group, a second for the metadata). Cosmetic - both writes are in the same
  transaction so there is no window where half is visible - but it is two round trips where one would
  do. Deferring the merge avoids touching code the move pin is already proving.
- **`groupTitle` is capped at 200 by the DTO (`sync.controller.ts`) but the extension never
  truncates.** A Chrome group named longer than that would make the whole sync answer 400. Live
  `CAPTURE_NOW` fails loudly and the tab stays in the buffer offline where `SYNC_FLUSH`'s catch
  swallows the error and can jam the flush head. Two open questions before it is worth code: whether
  Chrome even allows a group title past 200 (no documented limit was found), and whether `SYNC_FLUSH`
  should distinguish "offline" from "rejected by the server".
- **`SYNC_FLUSH`'s single `catch` treats every failure as "offline"** (`handlers.ts`), so a structural
  error while replaying is reported as `flushed: 0` with no signal. This predates P2b but became
  load-bearing when buffered moves joined the path. Related: the buffer is only cleared *after*
  `syncMerge` resolves, so if that write then fails the same head replays - `chrome.storage.local`
  gives no atomicity.

## P3 - Tab age: duplicate detection and stale archive (2026-10-06)

| ID | Decision | Reason |
|---|---|---|
| P3-D1 | **The Maintenance panel lives in the manager as a Modal, opened from a topbar wrench icon and the command palette** | Dedicated surface next to Settings and Help, so the session view stays clean; two entry points because the palette round made every action reachable by name and hiding this one there would be the first exception |
| P3-D2 | **Duplicates are grouped visually: the keep tab renders normally, the rest are greyed out, one "Remove N duplicates" button per cluster and one "Remove all" per section** | The user thinks in clusters, not in rows; the greyed rows are still readable because the badge and the card carry the judgement, and each bulk action is a plain `TAB_DELETE` - the background learns no new message type |
| P3-D3 | **The stale threshold is a setting: 7 / 14 / 30 / 60 days or never, default 30** | Tolerance for what counts as old is personal; "never" matters because the sweep still runs and must be able to do nothing on purpose |
| P3-D4 | **The sweep piggybacks on CAPTURE_NOW and GET_SESSION, with no `chrome.alarms` and no new endpoint** | It is a pure O(N) comparison over the session it just fetched; a dedicated schedule would add a wake-up that fires for nothing when nothing changed |
| P3-D5 | **The backend `Tab` carries both `lastAccessedAt` and `accessCount`; the timestamp comes from `chrome.tabs.Tab.lastAccessed` and the counter increments on every sync where the tab is present** | `lastAccessedAt` is the column the later cross-session search needs; `accessCount` costs one atomic `{ increment: 1 }` and ranks "frequently opened" without parsing timestamps; incrementing on presence (not on title change) is what makes it a count of visits rather than of edits |
| P3-D6 | **The URL normaliser is a pure function inside the extension (`shared/engine/normaliseUrl.ts`); the backend keeps storing the raw URL** | Dedupe is a presentation question resolved where it is displayed, so the contract gains only two pass-through columns and no endpoint; the normaliser is small enough to pin exhaustively (fragment dropped, `utm_*` stripped, params sorted, host lowercased, unparsable input returned as-is) |
| P3-D7 | **The panel renders `lastAccessedAt` as the ISO date `YYYY-MM-DD`, not through a locale formatter** | The value is machine metadata about a row the user is about to delete, identical in every locale, and a locale formatter would need an i18n date test per language; the row already carries a per-tab Archive button, so the date is context, not prose |

## L - No English glosses in Vietnamese labels (2026-10-06)

| ID | Decision | Reason |
|---|---|---|
| L1 | **A `vi` catalog value is plain Vietnamese with no parenthesized English gloss. The 14 keys that carried one (7 settings labels, `tab.closeAndKeepTitle`, `help.keepTitle`, `maintenance.title` / `.duplicates` / `.stale`, `settings.staleThreshold`, `palette.maintenance`) lost it, and `viSettingsCopy.test.ts` now pins the gloss-free values.** | The user ruled it during the P3 review ("no English parentheses - write the Vietnamese word alone"). This reverses the i18n round's rule that the glosses were "part of what the user saw, not noise to be removed", which the old `viSettingsCopy` comment enforced. A parenthesized qualifier that is itself Vietnamese stays (e.g. the snapshot-interval unit), because the rule is about English glosses, not about parentheses. |

## M - Maintenance goes live: open duplicates + auto-archive (2026-10-06)

| ID | Decision | Reason |
|---|---|---|
| M1 | **Live-duplicate detection and auto-archive both run inside the existing sweep (CAPTURE_NOW / GET_SESSION); no `chrome.alarms`, no new endpoint** | Same ruling as P3-D4: a dedicated schedule wakes the worker for nothing when nothing changed. Auto capture mode already drives the sweep periodically through the snapshot interval, so "automatic after 30 days" still happens without a new timer; in Manual mode it happens on Sync now and on opening the manager |
| M2 | **A stale tab is auto-archived only while its live copy is in no Chrome group (`groupId === chrome.tabGroups.TAB_GROUP_ID_NONE`, i.e. -1); copies in a group titled `Archived` count as handled and the row leaves the stale list; copies in any other group are the user's grouping and the row stays listed** | Moving a tab out of a group the user built would fight their own organisation, so the feature touches only tabs Chrome left ungrouped. `Archived` is the one group this feature itself creates, so it is the one group it may treat as done; the group **title** (not id) is the idempotence key because ids die with the browser session while the title survives it |
| M3 | **When closing extras, the copy kept is an active tab if there is one, otherwise the highest `chrome.tabs.Tab.lastAccessed`; ties fall to the first in input order** | The tab the user is looking at must never be the one a click closes; `lastAccessed` is already the P3 access signal, so no new notion of recency is introduced |
| M4 | **New setting `autoArchiveStale: boolean`, default `true`, shown directly under the stale-threshold select** | The user chose on-by-default with an off switch, because the feature mutates the browser window on its own rather than only reporting |
| M5 | **Live duplicates match on the exact raw URL across all windows (`chrome.tabs.query({})`), with no URL filtering (`chrome://newtab/` copies count)** | Exact-URL collapse is precisely what the backend sync does, so this is the same fact seen from the window side; `TAB_CLOSE_KEEP` already queries all windows. A filter list would be a rule to justify and test with no clear benefit |
| M6 | **The stored `maintenanceReport` gains a `liveDuplicates` array; the shape is extension-internal (`storage.local`) and no backend contract changes** | The user took the no-backend-change path; rows and live tabs are two different facts and one report can carry both. The only contract this round touches is the extension's own storage schema |
| M7 | **A stale row leaves the panel's stale list only when it was really archived (or already sits in an `Archived` group); if the window-group step throws for that row, it stays in `staleTabs` (`failedRows`)** | Reporting only `plan.listed` would hide a stale tab from the panel forever while Chrome keeps refusing to group it - neither archived nor deleted - and the manual Archive button would be out of reach; keeping the row visible preserves the escape hatch and the next sweep retries either way |

## P4 - Cross-session, time-filtered search (2026-10-08)

| ID | Decision | Reason |
|---|---|---|
| P4-D1 | **Add `GET /search` with all filter params optional; keep `/sessions/:id/search` as a thin wrapper that forces the path id, and move the extension onto `/search`** | Additive changes only: adding a route cannot break a published contract (B1), and one route serves both scopes |
| P4-D2 | **`sessionId` absent means "all sessions owned by this user" - the query filters on `Session.userId` from the JWT; when present, the existing `sessions.findOne` ownership check (403) is kept** | The whole feature is "my history"; the user id always comes from the token, never from a parameter |
| P4-D3 | **`since`/`until` are inclusive ISO-8601 bounds on `lastAccessedAt`; a row with `lastAccessedAt = null` is excluded when any bound is present and included when none is; `since > until` returns 400** | Matches P3's "null means unknown, not old"; a never-accessed tab cannot satisfy "within the last 24h/7d/30d" |
| P4-D4 | **Every hit gains `sessionId` and `sessionName` (from a `Session` join); `distance` stays vector-only** | A cross-session result is meaningless without saying where it lives (roadmap: "a result shows which session it came from") |
| P4-D5 | **`LIMIT 10`, no pagination, in both scopes** | YAGNI; the roadmap's P4 has no pagination requirement |
| P4-D6 | **Clicking a cross-session result switches the active session first, then reveals the row (same-session clicks just reveal as today); `onReveal` becomes `(tabId, sessionId)`** | The user's explicit choice; it reuses the existing reveal machinery, whose group-mount effect already auto-expands and flashes the row on arrival |
| P4-D7 | **UI defaults are backward-compatible: scope `This session`, range `none`; the range shortcuts map to `since = now - N` (24h/7d/30d), `until` is API-only, never sent by the UI** | The default must not change existing behaviour; 24h/7d/30d are the roadmap's named shortcuts |
| P4-D8 | **Measure `EXPLAIN ANALYZE` on the real ~74k-row table for both cross-session queries (with and without a `since` bound) before accepting any code; add `@@index([lastAccessedAt])` only if the measurement says the filtered query needs it; a vector ANN index (`ivfflat`/`hnsw`) is out of scope** | The roadmap names query cost over 74k rows as "measurable rather than arguable"; the unfiltered cosine pass is expected to be a few tens of ms and must be proven, not assumed |
| P4-D9 | **Search remains history presentation: reveal highlights the manager row only, it never activates a Chrome tab or raises a window** | Results are database history, not necessarily live tabs; keep the interaction surface unchanged |
| P4-D10 | **`SEARCH` becomes `{ type, q, sessionId?, since?, until? }` and `apiClient.search` gains the same optional params (omitted from the URL when absent); both sides change in the same branch** | The message type is extension-internal with no cross-vendor contract, but B1's both-sides discipline is kept anyway |
| P4-D11 | **New catalog keys under `search.scope*` / `search.range*`: `vi === en` only for the two technical term titles (`This session`/`All sessions`, H12), all other copy is plain Vietnamese** | L1 - the user ruled English glosses out in 2026-10-06 |
| P4-D12 | **Accept the measured latency: the unfiltered vector query over ~78k tabs answered in 593.7ms (Task 1's `EXPLAIN ANALYZE`), the time-bounded twins in 27.3ms/14.8ms and the keyword path in 42.4ms/14.8ms; no ANN index is added (P4-D8) and the UI just shows `Searching...`** | The plan predicted tens of ms for the unfiltered pass and was disproven by the measurement the plan itself mandated; retrying the measurement or adding `ivfflat`/`hnsw` now would contradict P4-D8's "measure before accepting code" - the honest ruling is to record what the real table answered. A cold backend adds no search-specific cost, and every bounded query (the UI's 24h/7d/30d shortcuts) is fast |
| P4-D13 | **Deploy ordering: ship the backend `GET /search` before publishing an extension build that calls it** | The new extension calls only `/search` (`apiClient.search`), so an old backend without the route answers 404 and every search fails until the backend is updated. The reverse order is harmless - the old `/sessions/:id/search` wrapper stays, so a new backend serves the old extension unchanged. Frontend-only rounds never needed this note; P4 is the first round where the extension calls a route added in the same round |
| P4-D14 | **The keyword fallback orders by `lastAccessedAt DESC NULLS LAST` (most recently read first, never-accessed rows last), replacing the `createdAt ASC` it shipped with** | The fallback only runs when no embedding answers, and P4 is a history feature: cross-session results ordered oldest-first are the opposite of what a history search is for. `createdAt ASC` was an accident of the original scoped-endpoint query, where a single session's creation order approximately meant recency; across sessions it does not. Nulls last keeps "unknown age" out of the way without treating it as old (P3's null rule) |

## P5 - Undo Subsystem (2026-10-08)

| ID | Decision | Reason |
|---|---|---|
| P5-D1 | **Backend-only scope for Phase 1 (`OperationLog` model, transactional logging helper, `GET /operations?limit=20`, `POST /operations/:id/undo`, retention pruning); extension toast & history UI come in a follow-up** | Isolates the core persistence and transactional inversion mechanism at the API layer first |
| P5-D2 | **Phase 1 logs database-mutating operations only (`tab-delete` and `split`); Chrome-only actions (`dedupe-close`, `stale-close`, `close-to-save`, `restore`) belong to extension undo** | The backend cannot log or invert mutations that never hit its database |
| P5-D3 | **Cleanup-driven tab deletions are excluded from `OperationLog` via `DELETE /tabs/:id?source=cleanup` (default `source=user` logs)** | Grace-period cleanup removes tabs that the user already closed in Chrome; re-creating them on undo would create ghost tabs out of sync with Chrome |
| P5-D4 | **Atomic transaction requirement: every mutating path writes its log row in the same transaction as the mutation (`prisma.$transaction`)** | Guarantees that the database mutation and the audit log row never drift apart |
| P5-D5 | **Second undo returns 409 Conflict (`Operation has already been undone`)** | Prevents double-undo damage and idempotently signals the state to the client |
| P5-D6 | **Undo is itself logged as kind `undo`, capturing `targetOperationId` and inverse state so an undo can be undone (redo)** | Fulfills roadmap requirement: *"undo is itself logged - so an undo can be undone"* |
| P5-D7 | **30-day retention with index on `createdAt` pruned via `OperationsService.pruneOldOperations(retentionDays = 30)`** | Limits unbound table growth while preserving recent history without full table scans |
| P5-D8 | **Graceful handling of deleted parent entities on undo: restore tab into first session group if original group was deleted; return 409 Conflict if parent session was deleted; return 409 Conflict on split undo if original group was deleted** | Handles cascading deletions between the original action and the undo cleanly |


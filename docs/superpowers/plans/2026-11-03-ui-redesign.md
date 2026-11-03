# UI redesign — implementation plan (2026-11-03)

Spec: `docs/superpowers/specs/2026-11-03-ui-redesign-design.md`
Brief: `.impeccable/surfaces/extension-src-manager-app-tsx.md`
Product truth: `PRODUCT.md`

Rules for the whole plan: English content, Vietnamese chat replies; no business-flow change;
no commit until the user asks; every task ends by running its stated gate and reading the output.
`backend/` and `ai-service/` are untouched.

Order matters: tokens first, because every later task styles against them.

---

## T1 — Self-hosted font pipeline

Files: `extension/scripts/fetch-fonts.mjs` (new), `extension/public/fonts/*.woff2` (new),
`extension/public/fonts/LICENSES.md` (new), `extension/src/fonts.css` (new),
`extension/src/styles.css` (import at top), `extension/src/fonts.test.ts` (new).

RED: `fonts.test.ts` fails because nothing exists yet. It asserts:

- `src/fonts.css` declares exactly the three families and the weights 500/600 (Barlow Condensed),
  400/500/600 (Archivo), 400/500 (Roboto Mono).
- Every `@font-face` has a `unicode-range` containing `U+1EA0-1EF9` and a relative
  `url('/fonts/...')` — no `http`.
- Every referenced file exists, is > 1 KB, the total is ≤ 400 KB, and each PNG-equivalent sanity
  holds (woff2 magic bytes `wOF2`).

GREEN: write the script (fetch the Google Fonts CSS with a desktop-Chrome UA, keep the
`vietnamese` + `latin` blocks, download the woff2, rewrite the src, emit `fonts.css`), run it once,
and `@import './fonts.css';` at the top of `styles.css`. `LICENSES.md`: OFL-1.1, upstream URLs.

Gate: `cd extension; npx jest src/fonts.test.ts`, `npx tsc --noEmit`.

## T2 — Tokens and primitives

Files: `extension/src/styles.css`, `extension/src/styles.test.ts`.

RED: add to `styles.test.ts`:

- a contrast test that parses the token blocks and computes the spec's table (text ≥4.5:1,
  graphics ≥3:1), so a future retint cannot drop below it;
- `--radius-ctl: 0px` and no `border-radius` numeric literal elsewhere in the sheet (the square
  world is a rule, not a taste);
- the existing dark-border guard stays and must pass with the new values.

Run it: it fails against the old tokens (the palette is not there yet).

GREEN: replace the `:root` and dark-theme blocks with the spec's table, add `--panel`, `--seam`,
`--rail`, `--rail-2`, `--rail-ink`, `--rail-muted`, `--kraft`, `--kraft-ink`, `--oxide`,
`--on-oxide`, `--sleep`, `--focus`, `--font-display`, `--font-figures`; restyle body, headings,
buttons (square, 10–12px, 1px seam, hover = `--bg-2`), inputs, focus ring, chips, badges, toasts at
the primitive level. Sweep the sheet for hardcoded hexes and move them to tokens; keep a dark
override for every hardcoded border (the guard will name the ones missing).

Gate: `npx jest src/styles.test.ts`, then the whole `npx jest`, `npx tsc --noEmit`, `npm run build`.

## T3 — Mark and icons

Files: `extension/src/shared/Logo.tsx`, `extension/src/shared/Logo.test.tsx`,
`extension/scripts/gen-icons.ps1`, `extension/public/icons/icon{16,48,128}.png`.

RED: update `Logo.test.tsx` to expect tile `#f0c000` and bars `#1c1f1d`; it fails against the
current fills. Keep the geometry assertions untouched — the bars are the mark.

GREEN: change the two fills in `Logo.tsx`; change the two colours in `gen-icons.ps1`; run it
(`powershell -File scripts/gen-icons.ps1`); the manifest/IHDR/size checks in the same test file
prove the PNGs were really regenerated.

Gate: `npx jest src/shared/Logo.test.tsx`, `npm run build`.

Mutation to run: revert the icon colour in the script only, regenerate, and confirm the test still
passes (it only checks sizes) — then add one pixel/provenance assertion that reads the PNG's palette
or the script's colour constant, so "regenerate with a stale colour" fails. Do not ship T3 without
that pin.

## T4 — Manager shell

Files: `extension/src/manager/App.tsx`, `SessionRail.tsx`, `SessionDetail.tsx`,
`extension/src/styles.css`, tests `App.test.tsx`, `SessionRail.test.tsx`, `SessionDetail.test.tsx`.

RED (component tests):

- the loaded session row carries `aria-current="true"` and the `is-loaded` class, and its count is
  rendered;
- the selected session renders a pick strip with its name, item count and captured time;
- the topbar has **no** button whose accessible name is a session delete (the sketch's Remove is
  fiction);
- the destructive session delete still lives in the rail row and opens the confirm dialog.

GREEN: restructure App's shell markup (rail → topbar → pick strip → detail → footer) without
moving any handler or message; move the session header content into the pick strip; add the footer
counts; keep the off-canvas drawer (`railOpen`) and the palette shortcut intact. Style rail,
topbar, pick strip, footer per the spec; no Remove in the topbar.

Gate: `npx jest src/manager/App.test.tsx src/manager/SessionRail.test.tsx
src/manager/SessionDetail.test.tsx`, `npx tsc --noEmit`.

## T5 — Shelf list

Files: `extension/src/manager/GroupRow.tsx`, `TabRow.tsx`, `styles.css`, their tests.

RED:

- a tab row renders its 1-based position, its state as text among `OPEN/SLEEP/KEPT/EDITED`, and
  keeps the keep control's accessible name;
- a group header renders its bin number, its title and its tab count;
- the URL cell keeps the title/url pair that existing tests query.

GREEN: rebuild the two rows' markup (bin ticket header, dense grid, mono figures, state cell);
keep every existing action and the Move dropdown as the keyboard path; the drag handle stays
non-focusable. Add the double rule for a row that is edited/conflicting (`TabRow` already knows the
flag; otherwise use the existing state that the UI shows).

Gate: `npx jest src/manager/GroupRow.test.tsx src/manager/TabRow.test.tsx`, `npx tsc --noEmit`.

## T6 — Panels, dialogs, palette, states, savings

Files: `Modal.tsx`, `ConfirmDialog.tsx`, `LoadDialog.tsx`, `SettingsPanel.tsx`, `HelpPanel.tsx`,
`MaintenancePanel.tsx`, `HistoryPanel.tsx`, `SavingsDashboard.tsx`, `SavingsChart.tsx`,
`CommandPalette.tsx`, `SearchBar.tsx`, `states/*`, `styles.css` + tests.

RED: two small assertions that survive a restyle:

- `Modal` keeps `role="dialog"`, the focus trap and the close label (existing test);
- `SavingsChart` still renders one focusable button per day and the bar heights still come from the
  values, not from a class (existing test if present; add one if not).

GREEN: restyle surfaces only. Do not change props, handlers, aria-labels or DOM structure beyond
what the layout needs. Sheets are square with a kraft edge; destructive buttons are oxide and sit
alone; the palette keeps its active-row shape cue (`styles.test.ts` already pins it); search results
render as shelf rows with the session chip.

Gate: `npx jest src/manager`, `npx tsc --noEmit`.

## T7 — Popup

Files: `extension/src/popup/App.tsx`, `QuickActions.tsx`, `SessionList.tsx`, `AuthForm.tsx`,
`RestoreProgress.tsx`, `styles.css` + tests.

RED: the popup shows the loaded session in a pick strip (name + counts) when bound, and renders no
control whose name is a delete; the auth form's labels are unchanged.

GREEN: restyle at 320px: ticket header, pick strip, session bins with Load, quick actions with one
primary. No new actions, no new keys.

Gate: `npx jest src/popup`, `npm run build`.

## T8 — E2E and legibility pins

Files: `extension/e2e/legibility.spec.ts`, `extension/e2e/redesign.spec.ts` (new),
`extension/e2e/responsive.spec.ts` (only if a locator names removed markup).

RED: write the new spec and update the measured literals from the old tokens; it fails until T2–T7
land consistently.

New tests in `redesign.spec.ts`:

1. the loaded session row is flooded `--accent` and its text is `--ink`-contrast (read the computed
   background of the row, not its class);
2. the pick strip shows the selected session's item count and capture time, and it is the only
   kraft surface in the first viewport;
3. the rail's destructive action is ≥24px away from the nearest routine row action (geometry), and
   the topbar has no remove/delete control;
4. at 400px there is no horizontal overflow and the drawer toggle still opens the rail.

Gate: `npx playwright test e2e/redesign.spec.ts e2e/legibility.spec.ts`, then the full suite.

## T9 — Finish

1. Full gate, all counts read from output: `npx jest`, `npx tsc --noEmit`, `npm run build`,
   `npx playwright test`, `node scripts/check-english.mjs` (+ its self-test).
2. `impeccable.cmd detect --json` over the changed targets (manager + popup), exactly once, read the
   verdict.
3. Finish review against the chosen sketch (`assigned3.html`): does the build keep the first-viewport
   composition and the world's rules? Fix what it finds or record why not.
4. Write `DESIGN.md` from the built world (tokens with measured ratios, type roles, density, the
   shape rules, the logo provenance).
5. Write the `AGENTS.md` History block and the `docs/decisions.md` rows (direction chosen, sketch
   fiction dropped, fonts self-hosted, swatches unchanged).
6. Report in Vietnamese with the counts; do not commit until asked.

# UI redesign — manager and popup (2026-11-03)

Status: approved direction, awaiting implementation.
Decisions taken on the decision page: `.impeccable/surfaces/extension-src-manager-app-tsx.md`
(seed `seed:13b9d0123782054e`). Product truth: `PRODUCT.md`.

## 1. Goal

Give Tabulk a designed surface that no longer reads as a generic dashboard, without changing a
single business flow. Every action, message, state and catalog string that exists today must stay
reachable and behave identically. The redesign covers the manager page, the popup, the logo mark and
the icons.

The scope was settled with the user before any code:

- Structure may change; flows may not. Role/name-based tests may be updated when the markup moves.
- The name stays **Tabulk**; the mark may be redrawn (accent tile + geometric bars stay the idea).
- Fonts are **self-hosted, Vietnamese-subset, offline** (no network at runtime).
- Audience is **public Chrome Web Store users**, so the manager must explain itself at a glance and
  destructive actions must be unmistakable.
- Headline claims are *session workspace + undo* and *RAM savings / tab cleanup*; AI grouping and
  semantic search are capabilities, not the poster.

## 2. Direction

**The manager is a tool crib, not a dashboard.** Sessions are labelled bins, tabs are stocked
items, and the loaded window is the pick list. The world is a storage shelf: graphite steel, a
saturated safety-yellow bin that is picked, kraft paper tickets, stencil caps and mono figures.

Rejected alternatives (and why they are not the direction): the Drawing Set, Card Catalogue, Gate
Board, Auction Catalogue, Dark Console, Split Bench, Crib Console. The user steered away from the
auction/paper-metaphor variants and then picked the tool crib, so the crib wins over both the roll
and the merge variants.

What this world refuses: gradient heroes, glass cards, pill buttons, floating shadows, orange
accent used everywhere, icon-only toolbars with no labels, and destructive actions sitting next to
routine ones.

### Direction contract (verbatim from the brief)

- THESIS: The manager is a tool crib, not a dashboard — sessions are labelled bins, tabs are
  stocked items, and the loaded window is the pick list.
- OWN-WORLD: Graphite shelving and a light counterpart, one safety yellow that only the picked bin
  and the primary action may own, kraft pick tickets, oxide for destructive alone, condensed caps
  plus Archivo body plus mono figures, 1px rules, poster-scale bin numbers.
- STORY: see which bin is picked and what is stocked in it, act from the pick strip, and never find
  a destructive control next to a routine one.
- FIRST VIEWPORT: session rail with the picked bin flooded yellow; topbar with command search and
  the routine actions; full-width kraft pick strip with session, window, capture time, counts and
  stock; shelf rows with a big bin number on the left and a dense tab list on the right; a stock
  footer.
- FORM: tool crib merged with the dark console's dense grid; chosen by the user after a steered
  re-roll.
- FINISH: finish review, verdict, `DESIGN.md`, provenance for every shipping raster.

## 3. Design system

### 3.1 Colour tokens

Tokens keep the existing names where they exist (`--bg`, `--ink`, `--accent`, `--muted`, …), so the
sheet can be migrated in place, and gain the world's own names. Measured WCAG ratios (script-checked
against the surfaces each token is actually used on):

| token | light | on | ratio | dark | on | ratio |
|---|---|---|---|---|---|---|
| `--bg` | `#ECEEE9` | — | — | `#101210` | — | — |
| `--panel` | `#FBFAF4` | — | — | `#171B17` | — | — |
| `--bg-2` (hover/alt) | `#F1F2EC` | — | — | `#1D211D` | — | — |
| `--ink` | `#1C1F1D` | bg/panel | 14.23 / 15.90 | `#E8EBE4` | bg/panel | 15.62 / 14.46 |
| `--muted` | `#666C66` | bg/hover/panel | 4.61 / 4.78 / 5.15 | `#8C948C` | bg/panel | 6.03 / 5.58 |
| `--accent` | `#F0C000` | graphics only | — | `#F0C000` | graphics only | — |
| `--on-accent` | `#16130A` | accent | 10.82 | `#16130A` | accent | 10.82 |
| `--accent-ink` | `#7A5F00` | bg/panel | 5.19 / 5.80 | `#F0C000` | bg | 10.97 |
| `--focus` | `#7A5F00` | bg | 5.19 | `#F0C000` | bg | 10.97 |
| `--kraft` | `#C9A97A` | graphics | — | `#A5865C` | graphics | 5.52 |
| `--kraft-ink` | `#4E3D1C` | kraft | 4.70 | `#171B17` | kraft | 5.11 |
| `--oxide` | `#B23A2A` | bg | 5.09 | `#D0574A` | bg | 4.61 |
| `--on-oxide` | `#FFFFFF` | oxide | 5.95 | `#101210` | oxide | 4.61 |
| `--keep` | `#3F6B46` | bg | 5.28 | `#9ECE6A` | bg | 10.30 |
| `--sleep` | `#80641B` | bg | 4.78 | `#C9A24A` | bg | 7.84 |
| `--rail` | `#454C46` | — | — | `#0B0D0B` | — | — |
| `--rail-ink` | `#E9ECE6` | rail | 7.41 | `#E8EBE4` | rail | 16.19 |
| `--rail-muted` | `#B7BEB6` | rail | 4.65 | `#8C948C` | rail | 6.25 |
| `--rail-2` | `#525A54` | hover | — | `#141814` | hover | — |
| `--seam` | `#D7DAD2` | — | — | `#2B312B` | — | — |

The light rail's yellow reaches only 5.16:1 as a graphical marker, which is enough for the 3px
edge and the flooded row (which prints ink on yellow at 10.82:1), but not for small text. The
styles test computes every pair above and fails below 4.5:1 for text and 3:1 for a graphical
object.

The nine group swatches stay as they are. They stand for Chrome's own group colours, not for the
brand, and they are already guarded (3:1 graphics, dark counterparts).

Yellow is not a text colour on light surfaces (1.47:1). Text and focus use `--accent-ink`; yellow
is a fill behind ink (`--on-accent` 10.82:1) and a marker on graphite.

### 3.2 Typography

| role | face | weights | notes |
|---|---|---|---|
| display / labels / bin numbers | Barlow Condensed | 500, 600 | caps, 0.08–0.2em tracking; bin numbers at 40–52px, mono not used here |
| body / UI | Archivo | 400, 500, 600 | 12–15px, 1.45 |
| figures / counts / URLs | Roboto Mono | 400, 500 | tabular numerals, 9–13px |

Self-hosted pipeline:

- `extension/scripts/fetch-fonts.mjs` downloads the Google Fonts CSS (Chrome UA), keeps the
  `vietnamese` and `latin` `@font-face` blocks only, saves each `woff2` under
  `extension/public/fonts/`, and writes `extension/src/fonts.css` with local `url('/fonts/…')`
  sources and the original `unicode-range`.
- Faces: Barlow Condensed 500/600, Archivo 400/500/600, Roboto Mono 400/500. 14 files, budget
  ≤ 400 KB total.
- `extension/public/fonts/LICENSES.md` records OFL-1.1, the family and the upstream URLs.
- `src/styles.css` imports `fonts.css`; `main.tsx` files do not change.
- The script is idempotent and committed; the woff2 files are committed so the build never needs
  the network.

Risk: Vietnamese diacritics at 9px caps in Barlow Condensed may clip. The build checks
`đ/ộ/ữ` in the real UI; if it clips, labels move to Archivo and Barlow stays for numerals only.

### 3.3 Shape, motion, density

- Radius 0 everywhere (`--radius-ctl: 0`). 1px seams; 3px double rules mark an edited/conflicting
  row; 4px perforation bands only on kraft tickets.
- Grid 4px; tab row 30px; group ticket header 28px; topbar 52px; rail row 44px.
- Motion stays what it is (toast slide, pulse). Hover transitions ≤120ms, colour only. No new
  entrance animations.

### 3.4 Logo

Keep the three descending bars as the mark; retune it for the new tile: accent-yellow tile
`#F0C000`, ink bars `#1C1F1D` (10.82:1, up from 5.25:1). `LogoMark` and
`extension/scripts/gen-icons.ps1` draw the same geometry; `Logo.test.tsx` is updated for the new
fills. The wordmark is caps, 0.22em tracking, always next to the mark.

## 4. Surfaces

### 4.1 Manager shell

- **Rail (280px, dark in both themes, `--rail`)**: wordmark, then one row per session. A row shows
  the session name, its item count and its state (loaded / stored / dirty). The loaded session row
  is flooded `--accent` with `--on-accent` text and a 3px ink edge; hover on a stored row raises it
  to `--rail-2`. Row actions (load, export, delete) appear on hover and on keyboard focus. The
  rail footer shows session and item totals. Narrow windows: the rail becomes the existing
  off-canvas drawer, unchanged in behaviour.
- **Topbar (52px, `--panel`)**: wordmark is in the rail, so the topbar carries search (the existing
  search input and its scope/time controls), then Sort (popover), Group, Sync now, Import, and the
  icon-only Settings / History / Maintenance / Savings / Help controls. The primary action is
  **Load** on the selected session. There is **no** Remove button in the topbar: the sketch's
  top-right Remove is fiction and is dropped; destructive session deletion stays in the rail row,
  behind the existing confirm dialog, isolated by empty space.
- **Pick strip (kraft, full width)**: session name, binding/window state, capture time, item count,
  sleeping count, RAM saved; the strip is the visual signature of the manager. It only appears for
  a selected session.
- **Footer (46px)**: bins, items, sleeping, released RAM, last capture. Hidden below 720px.

### 4.2 Shelf list

Sessions render as stacked **bins** (groups). Each group header is a ticket: a 3px double rule when
the group is expanded, the group swatch bar, the group title, the tab count, and the existing
actions (sort by domain, rename, move, split, delete) behind a visible label row. The tab list
below is a dense grid: position (`mono`), title, URL (right-aligned, ellided left), state
(`OPEN` / `SLEEP` / `KEPT` / `EDITED` as text, colour second), keep control, drag handle, remove.
Status is never colour-only. The existing keyboard move dropdown stays as the keyboard path.

"Close & keep" stays where it is; the keep dot uses `--keep` and its label comes from the catalog.

### 4.3 States, panels, dialogs

- `Modal` becomes a sheet: square, `--panel`, a 1px seam and a 2px kraft edge, title in caps, close
  control top-right. Focus trap and restore are unchanged.
- `SettingsPanel`, `HelpPanel`, `MaintenancePanel`, `HistoryPanel`, `SavingsDashboard`,
  `LoadDialog`, `ConfirmDialog`, `CommandPalette`, `SearchBar` results, `LoadingSkeleton`,
  `EmptyState`, `ErrorState`, `LoggedOut` all keep their structure and accessible names; only
  layout, tokens and type change.
- Toasts: `--ink` surface, `--bg` text, accent action link; undo toast keeps its single Undo.
- Destructive buttons are oxide, right-aligned, separated by ≥24px of empty space from any routine
  action, and always behind a confirm.
- The savings chart is redrawn in the world: bars in `--oxide` for closes, `--keep` for suspends,
  current day in `--accent`, figures in mono; one focusable button per day stays.

### 4.4 Popup (320px)

A crib ticket: wordmark + current window state, the pick strip (loaded session, counts), the
session list as bins with item counts and a Load action, then the existing quick actions (Sync now,
Save this window, Load) and restore progress. Auth form and error copy keep their keys and
accessible names. One primary action maximum; destructive/hidden actions do not appear.

### 4.5 Responsive

- ≥1280: rail 280 + content; pick strip on one row.
- 960–1279: rail 240; tab grid drops the URL column.
- 720–959: topbar Search + actions in two rows; pick strip wraps its counts.
- <720: rail is the existing off-canvas drawer (toggle stays); footer hidden; tab rows keep title,
  state, keep, remove.
- 400px is a hard floor: no horizontal scroll (`e2e/responsive.spec.ts` still runs).

## 5. Accessibility

- Text ≥4.5:1, graphics ≥3:1, focus ring `--focus` at 2px with 2px offset (5.19:1 light, 10.97:1
  dark).
- Every icon-only control keeps its catalog `aria-label`; the pick strip uses real text, not
  images.
- Status is text + colour; the loaded bin is marked with text and a 3px edge, not only yellow.
- Reduced-motion rule stays. Zoom to 200% must not clip the pick strip (checked in the build).

## 6. Tests and documentation

- `src/styles.test.ts` keeps its dark-border guard and gains token checks: computed contrast for the
  table above, `--radius-ctl: 0`, and a `fonts.css` check that the Vietnamese subset is declared.
- `Logo.test.tsx` updates the two fills and keeps the geometry and manifest checks.
- `e2e/legibility.spec.ts` measures the new kept-dot, toast and topbar pairs; `e2e/responsive.spec.ts`
  and `e2e/order.spec.ts` keep running unchanged unless a locator names removed markup.
- New `e2e/redesign.spec.ts`: the loaded bin is flooded accent, the pick strip shows the selected
  session's counts, the destructive rail action is not adjacent to routine actions (geometry), and
  the 400px viewport has no horizontal scroll.
- Docs: this spec, the plan, `AGENTS.md` History block, `docs/decisions.md` rows, `DESIGN.md`
  (built-world tokens and rationale), and the impeccable finish review + `detect` run.

## 7. Non-goals

- No new features, no flow changes, no new message types or backend calls.
- No new actions; the sketch's topbar Remove is deliberately not built.
- No accessibility certification claim; the repo guards are the bar.
- No persisted layout, no theme beyond light/dark/system.
- No change to the nine group swatches or their meaning.

## 8. Files touched (expected)

`extension/src/styles.css`, `extension/src/fonts.css` (new), `extension/scripts/fetch-fonts.mjs`
(new), `extension/public/fonts/*` (new), `extension/scripts/gen-icons.ps1`,
`extension/public/icons/*`, `extension/src/shared/Logo.tsx` + test, all manager components with
markup changes (`App`, `SessionRail`, `SessionDetail`, `GroupRow`, `TabRow`, `SearchBar`, `Modal`,
`ConfirmDialog`, `LoadDialog`, `SettingsPanel`, `HelpPanel`, `MaintenancePanel`, `HistoryPanel`,
`SavingsDashboard`, `SavingsChart`, `CommandPalette`, `states/*`), popup components (`App`,
`QuickActions`, `SessionList`, `AuthForm`, `RestoreProgress`), `e2e/legibility.spec.ts`,
`e2e/redesign.spec.ts` (new), `PRODUCT.md`, `.impeccable/surfaces/*`, docs.

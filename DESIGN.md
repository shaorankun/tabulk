# Tabulk — design system

The interface is a **tool crib run by a night shift**: kraft bin tickets, a safety-yellow
shelf, ink rules, stencilled labels, and a dark console for the dashboard views. It is a
working surface, not a landing page. Every control here exists in the product's flows; the
redesign changed how the flows look, not what they do.

Source of truth for the direction: `.impeccable/surfaces/extension-src-manager-app-tsx.md`.
Reference sketch: `.impeccable/mocks/decision/assigned3.html`. Implemented in
`extension/src/styles.css` (tokens at the top) and the components under `extension/src/manager/`
and `extension/src/popup/`.

## Rules that cannot be broken

1. **No new business behaviour.** If a control has no existing action, it does not ship. The
   sketch's topbar "Remove" is fiction; session deletion stays in the rail row behind a
   confirm dialog and is separated from the row's other actions by empty space.
2. **Square world.** `--radius-ctl: 0px`; every button, input, card, modal and bar is square.
   The only curves are the 6px status dot and the 20px logo tile.
3. **Two faces of one system.** The rail (the crib) is kraft; the work area is paper; the
   savings dashboard is the night console. A view may be dark while the rail stays kraft.
4. **Contrast is measured, not assumed.** Body text clears 4.5:1, graphical marks 3:1, in
   both themes. `extension/src/styles.test.ts` parses the sheet and fails on a token pair that
   does not; `extension/e2e/legibility.spec.ts` measures the rendered page.
5. **The three repo invariants still hold:** no sideways scroll at 400px, a dark counterpart
   for every theme-sensitive rule, and the English-only guard
   (`node scripts/check-english.mjs`).

## Palette

Light (`:root`) and dark (`html[data-theme="dark"]`). Values are duplicated nowhere else: a
component reads a token or it is a bug.

| Token | Light | Dark | Role |
|---|---|---|---|
| `--bg` | `#ECEEE9` | `#101210` | page paper |
| `--bg-2` | `#F1F2EC` | `#1D211D` | hover wash |
| `--panel` | `#FBFAF4` | `#171B17` | sheets, dialogs, cards |
| `--ink` | `#1C1F1D` | `#E8EBE4` | rules, body text, inverse surfaces |
| `--hairline` / `--seam` | `#D7DAD2` | `#2B312B` | quiet separators |
| `--accent` | `#F0C000` | `#F0C000` | safety yellow: primary, loaded bin, focus fill |
| `--on-accent` | `#16130A` | `#16130A` | text on yellow |
| `--accent-ink` | `#7A5F00` | `#F0C000` | yellow as text |
| `--accent-soft` | `#FBF3D4` | `#2A2410` | flash, active-row tint |
| `--muted` | `#666C66` | `#8C948C` | secondary text |
| `--keep` | `#3F6B46` | `#9ECE6A` | a closed-but-kept tab |
| `--sleep` | `#80641B` | `#C9A24A` | stale/archived marks |
| `--oxide` / `--on-oxide` | `#B23A2A` / `#FFF` | `#D0574A` / `#101210` | destructive |
| `--kraft` / `--kraft-ink` | `#C9A97A` / `#4E3D1C` | `#A5865C` / `#171B17` | the crib rail |
| `--rail*` | `#454C46`… | `#0B0D0B`… | the night console |
| `--focus` | `#7A5F00` | `#F0C000` | focus ring |
| `--accent-on-inverse` | `#F0C000` | `#5C4700` | action text on the toast (`--ink` surface) |

Measured lowest ratios: ink 14.23:1, muted 4.61:1, accent-ink 5.19:1, kraft-ink 4.70:1,
rail-ink 7.41:1, rail-muted 4.65:1, on-accent 10.82:1, toast text 14.23:1.

The nine Chrome group colours keep their meanings (`--swatch-grey` … `--swatch-orange`); the
palette in `src/shared/tabGroupColor.ts` still decides which one a group receives.

## Type

| Role | Family | Usage |
|---|---|---|
| `--font-display` | **Barlow Condensed** 500/600 | stencilled labels: session name, group names, dialog titles, overlines, bin numbers, eyebrow copy |
| `--font-ui` | **Archivo** 400/500/600 | body copy, tab titles, buttons, forms |
| `--font-mono` | **Roboto Mono** 400/500 | urls, counts, dates, footers, keyboard hints |

Display copy is uppercase with tracking between `0.04em` (large) and `0.22em` (wordmark).
Figures are tabular. Sizes: session title `clamp(28px, 4vw, 52px)`, group name 16px, body
12–15px, meta 9–13px.

Fonts are **self-hosted**: `extension/scripts/fetch-fonts.mjs` downloads the Vietnamese and
latin subsets into `extension/public/fonts/` and generates `extension/src/fonts.css`. There is
no runtime network request (CSP and offline both require this). `extension/src/fonts.test.ts`
pins per-family Vietnamese coverage, local URLs only, and a 400 KB budget.

## Layout

```
┌────────────┬──────────────────────────────────────────────┐
│ rail       │ topbar: search · shortcut · actions          │
│ (kraft)    ├──────────────────────────────────────────────┤
│ bin 01     │ pick strip: overline · name · counts         │
│ bin 02 ◀── │──────────────────────────────────────────────│
│ …          │ shelf: group header + tab rows (scrolls)     │
│ + new      │                                              │
│ statusline │                                              │
└────────────┴──────────────────────────────────────────────┘
```

- `.manager` is one window tall; the rail and the shelf scroll independently.
- Rail width 264px. The selected session carries an ink edge; the **loaded** session is
  flooded with `--accent` (its row, count and action icons all switch to `--on-accent`).
- The pick strip is the session header; it is hidden in the savings view, which owns its own
  title.
- At ≤720px the rail is an overlay drawer, the shortcut badge is hidden, and the topbar may
  wrap. Gutters drop from 32px to 16px. The shelf row hides its url below the breakpoint.

## Components

- **Button**: square, 1px `--ink` border, `--panel` fill; hover `--bg-2` + ink border.
  `.primary` is `--accent` with `--on-accent` text and darkens to `--kraft` on hover. Danger
  fills `--oxide` with `--on-oxide`.
- **Icon button**: 24×24 minimum (WCAG 2.2 target size), no border until hover.
- **Input / select**: square, 1px `--seam` border, `--panel` fill, 2px `--focus` ring.
- **Chip / kbd**: display-face uppercase 10px or mono 10px, 1px border, square.
- **Group block**: no card, only a bottom ink rule; 48px stencilled header with a 6×28px
  colour plate; tab rows 44px, title left and mono url right; row actions fade in on hover
  but keep their layout space.
- **Dot**: 6px round; `live` = accent, `keep` = `--keep`, closed = `--muted`; `aria-label`
  states the meaning.
- **Toast**: `--ink` surface, `--bg` text, square, 3px left rule (accent/oxide/muted), one
  optional action.
- **Modal / palette**: `--panel` sheet with a 2px ink border, no shadow, stencilled title;
  palette rows are square with an ink bar for the active row (the tint alone is 1.06:1 and
  cannot carry selection).
- **Savings**: night console on `--rail`, mono figures, square bars; closed vs suspended
  bars use accent and `--swatch-blue` with a visible legend and axis.

Popup: a 320px ticket. Display name, mono footline, full-width primary actions; it must not
scroll sideways at 320px (`e2e/legibility.spec.ts`).

## Verification

- `npx jest src/styles.test.ts` — token pairs, square radius, type roles, dark parity.
- `npx jest src/fonts.test.ts` — bundled subsets and budget.
- `npx jest` — components and handlers (no visual assertions beyond structure).
- `npx playwright test e2e/legibility.spec.ts e2e/responsive.spec.ts` — real contrast sweep in
  both themes, 400px geometry, the crib shell and the loaded fonts.
- `node scripts/check-english.mjs` — no Vietnamese outside the catalog.

## Files

- Tokens, primitives, every surface: `extension/src/styles.css`
- Fonts: `extension/scripts/fetch-fonts.mjs`, `extension/src/fonts.css`,
  `extension/public/fonts/` (woff2 + `LICENSES.md`)
- Mark: `extension/src/shared/Logo.tsx`; icons: `extension/scripts/gen-icons.ps1`
- Manager shell: `extension/src/manager/App.tsx`, `SessionRail.tsx`, `SessionDetail.tsx`
- Popup: `extension/src/popup/App.tsx` + `QuickActions.tsx`

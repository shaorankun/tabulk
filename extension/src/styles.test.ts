import { readFileSync } from 'fs';
import path from 'path';

/**
 * A guard for the one class of dark-mode bug that is invisible in jsdom: a rule that hardcodes a
 * hex colour instead of using a token, so it never changes with the theme.
 *
 * `.restore-progress` shipped exactly that - a 1px #f5c3a8 border that stayed a pale peach line
 * on the dark restore banner while every neighbouring rule (.chip--live, .badge.bad) had a dark
 * override. It was not caught by any test, because a test cannot see it and a colour token cannot
 * express "this one is a border, not a fill".
 *
 * So this reads the sheet instead of rendering it. Every rule that hardcodes a hex in a border
 * property must have a matching `html[data-theme="dark"]` rule that sets a border property.
 *
 * Known limits, on purpose: a hardcoded border inside a @media block is attributed to its bare
 * selector, and a rule that would be *correct* without a dark override (a theme-independent
 * border) is a false positive the author has to work around. Both are cheaper than the bug.
 */
const css = readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
const DARK = 'html[data-theme="dark"]';

/** Comments are stripped first: a comment sits between the previous "}" and the next rule, so
 *  without this the selector reads as "* the comment* .chip--live" and every commented rule
 *  reports as an orphan. */
const declarations = css.replace(/\/\*[\s\S]*?\*\//g, '');

function rules(): { selector: string; body: string }[] {
  // No nesting and no @media bodies in this sheet, so selector{declarations} over the whole file is
  // enough; an @media line is consumed as an empty rule and its inner rules are read normally.
  return [...declarations.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: m[1].trim().replace(/\s+/g, ' '),
    body: m[2],
  }));
}

const all = rules();
const isDark = (s: string) => s.includes(DARK);
const hardcodesHexBorder = (body: string) => /border[a-z-]*\s*:[^;]*#[0-9a-fA-F]{3,8}/.test(body);
const setsBorder = (body: string) => /border[a-z-]*\s*:/.test(body);

test('every hardcoded hex border has a dark-mode override', () => {
  const orphans = all
    .filter((r) => !isDark(r.selector) && hardcodesHexBorder(r.body))
    .filter((r) => !all.some((d) => isDark(d.selector) && d.selector.endsWith(r.selector) && setsBorder(d.body)))
    .map((r) => r.selector);

  expect(orphans).toEqual([]);
});

test('the dark overrides that exist are real, not empty rules', () => {
  // A dark rule that matched the selector but painted nothing would pass the guard above while
  // changing nothing, which is the same bug wearing a hat. Tokens are legitimate values here -
  // the point is that the declaration has a border to set, not that the value is a literal.
  const darkBorderRules = all.filter((r) => isDark(r.selector) && setsBorder(r.body));
  expect(darkBorderRules.length).toBeGreaterThan(0);
  expect(
    darkBorderRules
      .filter((r) => /border[a-z-]*\s*:\s*(none|0|transparent|initial|unset)\b/.test(r.body))
      .map((r) => r.selector),
  ).toEqual([]);
});

test('the highlighted palette row carries a shape cue, not only a tint', () => {
  // Same reason as the guard above, different bug: the palette's rows are picked with the arrow
  // keys, and --accent-soft on --bg measures 1.06:1 in the light theme and 1.13:1 in the dark one.
  // A 1.06:1 highlight is not a highlight, so the active row also has to differ in shape. jsdom
  // renders no contrast either way, so this reads the declaration instead.
  const active = all.filter((r) => r.selector.includes('.palette-item.is-active'));
  expect(active.length).toBeGreaterThan(0);
  const withShape = active.filter((r) => /box-shadow|border[a-z-]*\s*:|outline/.test(r.body));
  expect(withShape.map((r) => r.selector)).not.toEqual([]);
});

test('the active search-scope button is filled, not merely aria-pressed', () => {
  // Same blindness, P4 edition: the scope switch's selected half carries its state in
  // aria-pressed only, and jsdom computes no background - so a deleted fill would keep every
  // DOM test green while the UI showed two identical buttons. This reads the sheet for a
  // background and a border-color on the pressed rule, the two properties that make it visible.
  const pressed = all.filter((r) => r.selector.includes('.search-scope button[aria-pressed="true"]'));
  expect(pressed.length).toBeGreaterThan(0);
  expect(pressed[0].body).toMatch(/background\s*:/);
  expect(pressed[0].body).toMatch(/border-color\s*:/);
});

test('the layout menu floats over the topbar and left-aligns its rows', () => {
  // jsdom cannot lay out an absolutely positioned popover either, so the sheet is the only guard
  // that the menu does not push the topbar's meta cluster sideways (the P3/LS regressions were
  // exactly that) and that each row reads as a list item rather than a centered button.
  const panel = all.filter((r) => r.selector.includes('.layout-items'));
  expect(panel.length).toBeGreaterThan(0);
  expect(panel.some((r) => /position\s*:\s*absolute/.test(r.body))).toBe(true);
  const rows = all.filter((r) => r.selector.includes('.layout-items button'));
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.some((r) => /text-align\s*:\s*left/.test(r.body))).toBe(true);
});

/* The group swatch palette: nine tokens standing in for the nine chrome.tabGroups colours.
 *
 * The same trap as the two guards above, one level down. The swatch is a 3px x 24px bar inside
 * .group-title, and a bar nobody can see is indistinguishable from no bar at all - yet it shipped
 * as a hardcoded hex in the JSX, so it had no theme counterpart and no measured value to check
 * against. jsdom computes no colour, so these numbers have to be re-derived here.
 *
 * 3:1 is the WCAG threshold for a graphical object, which is what a 3px bar is; the group name is
 * text beside it, so it never carries meaning on its own. Both surfaces are checked because the bar
 * sits on .group-title, whose hover background is a different hex from --bg (and in the dark theme
 * a third one), so a value that clears the resting surface can still vanish on hover.
 */

const SWATCH_NAMES = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];
const HOVER_LIGHT = '.group-title:hover';
const HOVER_DARK = `html[data-theme="dark"] ${HOVER_LIGHT}`;
const MIN_GRAPHICAL_CONTRAST = 3;

function ruleBody(selector: string): string {
  return all.find((r) => r.selector === selector)?.body ?? '';
}

function customProps(selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of ruleBody(selector).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

/** A plain declaration such as `background`. Separate from customProps on purpose: reading the
 *  hover surface through the custom-property regex returns undefined, which silently falls back to
 *  --bg and makes the contrast guard check --bg twice while never touching the hover surface. */
function declaration(selector: string, prop: string): string | undefined {
  const m = ruleBody(selector).match(new RegExp(`(?:^|[;{])\\s*${prop}\\s*:\\s*([^;]+)`));
  return m?.[1].trim();
}

function luminance(hex: string): number {
  const m = hex.replace('#', '');
  const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const THEMES = [
  { name: 'light', tokens: ':root', hover: HOVER_LIGHT },
  { name: 'dark', tokens: 'html[data-theme="dark"]', hover: HOVER_DARK },
];

test('all nine group swatch colours are declared as tokens in both themes', () => {
  const missing = THEMES.flatMap((theme) => {
    const declared = customProps(theme.tokens);
    return SWATCH_NAMES.filter((n) => !declared[`--swatch-${n}`]).map(
      (n) => `--swatch-${n} missing from ${theme.tokens}`,
    );
  });
  expect(missing).toEqual([]);
});

test('the light and dark swatch palettes declare the same nine names in the same order', () => {
  const swatchKeys = (selector: string) =>
    Object.keys(customProps(selector)).filter((k) => k.startsWith('--swatch-'));
  const expected = SWATCH_NAMES.map((n) => `--swatch-${n}`);
  expect(swatchKeys(':root')).toEqual(expected);
  expect(swatchKeys('html[data-theme="dark"]')).toEqual(expected);
});

test('the group hover surfaces the swatch has to survive are readable from the sheet', () => {
  // If this stopped finding .group-title:hover, the contrast guard below would quietly check --bg
  // twice and never look at the hover surface at all, while still passing. Both themes now name
  // the same token; the guard below resolves it, so a token swap cannot turn into a NaN pass.
  expect(declaration(HOVER_LIGHT, 'background')).toBe('var(--bg-2)');
  expect(declaration(HOVER_DARK, 'background')).toBe('var(--bg-2)');
});

/** Resolves `var(--x)` against the theme's token block, so a guard never measures a variable name. */
function surfaceValue(selector: string, value: string | undefined, bg: string): string {
  if (value?.startsWith('var(--')) return customProps(selector)[value.slice(4, -1)] ?? bg;
  return value ?? bg;
}

test('every group swatch clears 3:1 on both its resting and hover surfaces', () => {
  const tooLow = THEMES.flatMap((theme) => {
    const declared = customProps(theme.tokens);
    const bg = declared['--bg'];
    const hover = surfaceValue(theme.tokens, declaration(theme.hover, 'background'), bg);
    return SWATCH_NAMES.flatMap((n) => {
      const value = declared[`--swatch-${n}`];
      // Reported rather than skipped: a missing token would otherwise leave nothing to measure and
      // this guard would pass on an empty sheet, which is the no-op guard the first test warns about.
      if (!value) return [`--swatch-${n} has no value in the ${theme.name} theme, so nothing is measured`];
      return [bg, hover]
        .filter((surface): surface is string => Boolean(surface))
        .filter((surface) => contrast(value, surface) < MIN_GRAPHICAL_CONTRAST)
        .map((surface) => {
          const r = contrast(value, surface);
          return `--swatch-${n} is ${r.toFixed(2)}:1 on ${surface} in the ${theme.name} theme`;
        });
    });
  });
  expect(tooLow).toEqual([]);
});

/* The kept-tab dot, same family as the guards above.
 *
 * A tab closed by "Close & keep" is restorable, and its 6px dot has to say so with a colour that
 * is neither the live orange nor the plain-closed grey. The dot is a graphical object, so the
 * threshold is 3:1, and it needs both themes for the same reason every other token does. Reading
 * the rule by selector (not just the token) is what keeps a future edit from deleting the
 * `.dot.keep` rule while leaving the token behind - a green-looking no-op.
 */
test('the kept-tab dot uses a --keep token that clears 3:1 in both themes', () => {
  const rule = all.find((r) => r.selector === '.dot.keep');
  expect(rule).toBeDefined();
  expect(rule!.body).toMatch(/color\s*:\s*var\(--keep\)/);
  const tooLow = THEMES.flatMap((theme) => {
    const tokens = customProps(theme.tokens);
    const value = tokens['--keep'];
    if (!value) return [`--keep has no value in ${theme.tokens}, so nothing is measured`];
    const bg = tokens['--bg'];
    return contrast(value, bg) < MIN_GRAPHICAL_CONTRAST
      ? [`--keep is ${contrast(value, bg).toFixed(2)}:1 on ${bg} in the ${theme.name} theme`]
      : [];
  });
  expect(tooLow).toEqual([]);
});

/* The toast, same family again - and the one that shipped broken.
 *
 * Its background is --ink, which is near-black in the light theme and near-white in the dark one,
 * while the text was a hardcoded #fff: the toast was white-on-white in dark mode (1.22:1). The text
 * has to follow the same token flip (--bg is the inverse of --ink in both themes), and the Undo
 * action cannot keep --accent in dark because the dark accent is 2.27:1 on the light surface - it
 * needs its own darker value. jsdom resolves none of this, so the sheet is measured directly.
 */
test('the toast text and its Undo action clear 4.5:1 in both themes', () => {
  expect(declaration('.toast', 'background')).toBe('var(--ink)');
  expect(declaration('.toast', 'color')).toBe('var(--bg)');
  // Without this the light branch below would measure --accent against itself rather than the
  // rule that actually paints the label, which is the no-op-guard trap this file warns about.
  expect(declaration('.toast-action', 'color')).toBe('var(--accent-on-inverse)');

  const problems = THEMES.flatMap((theme) => {
    const tokens = customProps(theme.tokens);
    const surface = tokens['--ink'];
    const text = tokens['--bg'];
    if (!surface || !text || !tokens['--bg']) {
      return [`the toast surface/text tokens are missing in the ${theme.name} theme`];
    }
    const out: string[] = [];
    const body = contrast(surface, text);
    if (body < 4.5) out.push(`toast text is ${body.toFixed(2)}:1 in the ${theme.name} theme`);

    // Both themes read the same token; it carries a different value because the surface flips
    // from near-black to near-white.
    const action = tokens['--accent-on-inverse'];
    if (!action) out.push(`the toast action has no colour in the ${theme.name} theme`);
    else {
      const r = contrast(action, surface);
      if (r < 4.5) out.push(`toast action is ${r.toFixed(2)}:1 in the ${theme.name} theme`);
    }
    return out;
  });
  expect(problems).toEqual([]);
});

test('the drop indicator and the drag handle have their rules', () => {
  expect(css).toMatch(/\.drag-handle\s*\{[^}]*color:\s*var\(--muted\)/);
  expect(css).toMatch(/\.tab-row\.drop-before\s*\{[^}]*var\(--accent\)/);
  expect(css).toMatch(/\.tab-row\.drop-after\s*\{[^}]*var\(--accent\)/);
});
test('the savings chart colours come from tokens', () => {
  const closed = all.find((r) => r.selector === '.savings-bar-closed');
  const suspended = all.find((r) => r.selector === '.savings-bar-suspended');
  expect(closed?.body).toContain('var(--accent)');
  expect(suspended?.body).toContain('var(--swatch-blue)');
  expect(closed?.body).not.toMatch(/#[0-9a-f]{3,8}/i);
  expect(suspended?.body).not.toMatch(/#[0-9a-f]{3,8}/i);
});

test('the selected savings range has a visible rule of its own', () => {
  const pressed = all.find((r) => r.selector.includes('.savings-range[aria-pressed="true"]'));
  expect(pressed?.body).toMatch(/background|border-color/);
});

test('the boolean settings rows put the checkbox beside the text, not under it', () => {
  // The panel's labels are columns so a heading sits above its select; a checkbox in that same
  // column floats in an empty cell and reads as belonging to no option. The toggle rows opt out.
  const toggle = all.find((r) => r.selector === '.settings-panel label.toggle');
  expect(toggle).toBeDefined();
  expect(toggle?.body).toMatch(/flex-direction:\s*row/);
  expect(toggle?.body).toMatch(/align-items:\s*center/);
});

// ---- the direction contract, checked numerically ----

/** Parses a token block. Comments are already stripped in `declarations`. */
const tokenBlock = (selector: string) => all.find((r) => r.selector === selector)?.body ?? '';
const token = (selector: string, name: string) => {
  const value = new RegExp(`--${name}:\\s*([^;]+);`).exec(tokenBlock(selector))?.[1]?.trim();
  if (!value) throw new Error(`missing --${name} in ${selector}`);
  return value;
};
const hexLum = (hex: string) => {
  const clean = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4]
    .map((i) => parseInt(clean.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [hexLum(a), hexLum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const TEXT_PAIRS: [string, string][] = [
  ['ink', 'bg'],
  ['ink', 'panel'],
  ['ink', 'bg-2'],
  ['muted', 'bg'],
  ['muted', 'panel'],
  ['muted', 'bg-2'],
  ['accent-ink', 'bg'],
  ['accent-ink', 'panel'],
  ['accent-ink', 'accent-soft'],
  ['kraft-ink', 'kraft'],
  ['on-accent', 'accent'],
  ['on-oxide', 'oxide'],
  ['rail-ink', 'rail'],
  ['rail-ink', 'rail-2'],
  ['rail-muted', 'rail'],
  ['sleep', 'bg'],
  ['keep', 'bg'],
  ['oxide', 'bg'],
];
const GRAPHIC_PAIRS: [string, string][] = [
  ['accent', 'rail'],
  ['keep', 'panel'],
  ['oxide', 'panel'],
  ['focus', 'bg'],
];

test.each([
  ['light', ':root'],
  ['dark', 'html[data-theme="dark"]'],
])('every text pair clears 4.5:1 in the %s theme', (theme, selector) => {
  const failures = TEXT_PAIRS.map(([fg, bg]) => {
    const value = ratio(token(selector, fg), token(selector, bg));
    return value < 4.5 ? `${theme}: --${fg} on --${bg} = ${value.toFixed(2)}` : null;
  }).filter(Boolean);
  expect(failures).toEqual([]);
});

test.each([
  ['light', ':root'],
  ['dark', 'html[data-theme="dark"]'],
])('every graphical pair clears 3:1 in the %s theme', (theme, selector) => {
  const failures = GRAPHIC_PAIRS.map(([fg, bg]) => {
    const value = ratio(token(selector, fg), token(selector, bg));
    return value < 3 ? `${theme}: --${fg} on --${bg} = ${value.toFixed(2)}` : null;
  }).filter(Boolean);
  expect(failures).toEqual([]);
});

test('the world is square: the control radius is zero and nothing else is rounded', () => {
  expect(token(':root', 'radius-ctl')).toBe('0px');
  const rounded = all
    .flatMap((r) => [...r.body.matchAll(/border-radius:\s*([^;]+);/g)].map((m) => [r.selector, m[1].trim()]))
    .filter(([, value]) => !['0', '0px', '50%', 'var(--radius-ctl)'].includes(value));
  expect(rounded).toEqual([]);
});

test('the three type roles resolve to the bundled families', () => {
  expect(token(':root', 'font-ui')).toContain('Archivo');
  expect(token(':root', 'font-display')).toContain('Barlow Condensed');
  expect(token(':root', 'font-mono')).toContain('Roboto Mono');
});

test('the shelf header speaks in the display face and the tab url in the mono face', () => {
  expect(declaration('.group-title .name', 'font-family')).toBe('var(--font-display)');
  expect(declaration('.group-title .name', 'text-transform')).toBe('uppercase');
  // `.tab-row .url` appears twice: the narrow-window `display: none` rule comes first, so reading
  // the first body would miss the declaration this pin is about.
  const urlRules = all.filter((r) => r.selector === '.tab-row .url').map((r) => r.body).join(';');
  expect(urlRules).toMatch(/font-family:\s*var\(--font-mono\)/);
  expect(urlRules).toMatch(/text-align:\s*right/);
});

test('the shelf scrolls to a long group instead of clipping it', () => {
  // A group taller than the window was a shrinking flex child, so its own overflow:hidden cut
  // the last rows off and the shelf had nothing to scroll. Rows must keep their height.
  expect(declaration('.session-detail > *', 'flex')).toBe('none');
  expect(declaration('.session-detail', 'overflow')).toBe('auto');
  // Unselected rail rows drew their actions in --muted, a grey chosen for paper: on the kraft
  // board it measured as barely-there. Same ink as the row labels now.
  expect(declaration('.session-rail .rail-row-actions .icon-btn', 'color')).toBe('var(--kraft-ink)');
});

test('the panels are square worksheets with an ink rule, not floating cards', () => {
  expect(declaration('.modal', 'border')).toBe('2px solid var(--ink)');
  expect(declaration('.modal-title', 'font-family')).toBe('var(--font-display)');
  expect(declaration('.modal-overlay', 'padding')).toBe('calc(var(--grid) * 2)');
});

test('the popup is a crib ticket: display name and mono footline', () => {
  expect(declaration('.popup', 'width')).toBe('320px');
  expect(declaration('.popup .binding .bound .name', 'font-family')).toBe('var(--font-display)');
  expect(declaration('.popup-foot', 'font-family')).toBe('var(--font-mono)');
});

test('the live chip uses --accent-ink so its text stays legible in both themes', () => {
  expect(declaration('.chip--live', 'color')).toBe('var(--accent-ink)');
});

test('the active keep action uses --keep to match the kept dot', () => {
  expect(declaration('.tab-row .icon-btn.active', 'color')).toBe('var(--keep)');
});

test('the logged-out login link is styled as a primary Night Crib button', () => {
  expect(declaration('.logged-out a.btn-primary', 'background')).toBe('var(--accent)');
  expect(declaration('.logged-out a.btn-primary', 'color')).toBe('var(--on-accent)');
});

test('the savings dashboard renders on the night console surface', () => {
  expect(declaration('.savings-view', 'background')).toBe('var(--rail)');
  expect(declaration('.savings-view', 'color')).toBe('var(--rail-ink)');
});

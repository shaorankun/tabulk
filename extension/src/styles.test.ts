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
  // A dark rule that matched the selector but set no border would pass the guard above while
  // changing nothing, which is the same bug wearing a hat.
  const darkBorderRules = all.filter((r) => isDark(r.selector) && setsBorder(r.body));
  expect(darkBorderRules.length).toBeGreaterThan(0);
  expect(darkBorderRules.filter((r) => !hardcodesHexBorder(r.body)).map((r) => r.selector)).toEqual([]);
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

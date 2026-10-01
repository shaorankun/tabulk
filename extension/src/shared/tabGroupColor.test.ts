import { CHROME_GROUP_COLORS, groupColorIndex, groupSwatchVar } from './tabGroupColor';

// The palette is the chrome.tabGroups.Color enum, verified against three independent sources on
// 2026-10-01: the Chrome extension API docs, the MDN tabGroups.Color page, and Chromium's own
// components/tab_groups/tab_group_color.cc. It shipped with 8 entries for months - orange was
// unreachable - and nothing caught it because the only colour test range-checked the index.
test('the palette is the 9 Chrome colours, in the documented order, orange last', () => {
  expect(CHROME_GROUP_COLORS).toEqual([
    'grey',
    'blue',
    'red',
    'yellow',
    'green',
    'pink',
    'purple',
    'cyan',
    'orange',
  ]);
});

// Pinned rather than derived, so that changing the palette count is a visible diff here instead of
// a silent recolour of every group on the next restore. clx1234567890abcdef was index 5 under the
// old 8-colour palette and is index 4 now, which is exactly what that failure looks like.
test('groupColorIndex is pinned per id, so a palette change shows up here as a diff', () => {
  expect(groupColorIndex('research')).toBe(0);
  expect(groupColorIndex('work')).toBe(1);
  expect(groupColorIndex('docs')).toBe(2);
  expect(groupColorIndex('clxa1b2c3d4e5f6g7h8')).toBe(3);
  expect(groupColorIndex('clx1234567890abcdef')).toBe(4);
});

test('groupColorIndex stays in range and is stable across calls', () => {
  for (let i = 0; i < 500; i++) {
    const id = `grp_${i}`;
    const first = groupColorIndex(id);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(CHROME_GROUP_COLORS.length);
    expect(groupColorIndex(id)).toBe(first);
  }
});

// A raw hex here would be a claim nobody can verify: Chrome resolves these colours through its
// ColorProvider and they move with the theme, so the manager's own tokens are named by colour.
test('groupSwatchVar names the CSS token for the colour, not a raw hex', () => {
  expect(groupSwatchVar(0)).toBe('var(--swatch-grey)');
  expect(groupSwatchVar(8)).toBe('var(--swatch-orange)');
  CHROME_GROUP_COLORS.forEach((name, i) => {
    expect(groupSwatchVar(i)).toBe(`var(--swatch-${name})`);
  });
});

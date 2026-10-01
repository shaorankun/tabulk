/**
 * The chrome.tabGroups.Color palette, and the single pure rule that decides which colour a group
 * gets. Both the restore engine and the manager swatch read this, so a group looks the same before
 * and after a restore - and a manager swatch can never drift from what Chrome will be handed.
 *
 * The colour is derived from the group id rather than stored. That is deliberate: the backend has no
 * colour column, so storing one would mean a migration plus a contract change for a value nothing
 * yet overrides. The cost is that changing the palette size recolours every group once, which is why
 * the tests pin indices per id instead of only range-checking them.
 */

/** The 9 colours of the chrome.tabGroups.Color enum, in its documented order. */
export const CHROME_GROUP_COLORS = [
  'grey',
  'blue',
  'red',
  'yellow',
  'green',
  'pink',
  'purple',
  'cyan',
  'orange',
] as const;

/** The palette index for a group. Stable for a given id, so a restore is reproducible. */
export function groupColorIndex(groupId: string): number {
  let h = 0;
  for (let i = 0; i < groupId.length; i++) h = (h * 31 + groupId.charCodeAt(i)) | 0;
  return Math.abs(h) % CHROME_GROUP_COLORS.length;
}

/**
 * The CSS custom property that paints a palette index in the manager.
 *
 * A raw hex is deliberately not returned. Chrome resolves its group colours through its
 * ColorProvider and they shift with the theme, so there is no sRGB value here that could honestly be
 * called "the Chrome colour" - the tokens are the manager's own, named after the colour they stand
 * for, and they follow the light/dark theme like every other token.
 */
export function groupSwatchVar(index: number): string {
  return `var(--swatch-${CHROME_GROUP_COLORS[index]})`;
}

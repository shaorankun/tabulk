/**
 * Subsequence matching for the command palette: every character of the query appears in the
 * text, in order, not necessarily adjacent. Returns null when it does not match, otherwise a
 * score where higher is better.
 *
 * Three terms, and each one earns its place: a run of adjacent characters is what the eye is
 * looking for, a hit at the start of a word beats a hit inside one, and every character skipped
 * on the way costs something - without that term "set" would score the same in "Settings" and in
 * "Asset editor".
 */

/** Word boundaries for the word-start bonus. A hit after any of these is a hit on a whole word. */
const SEPARATORS = new Set([' ', '-', '_', '/', '.', ':', ',', '(', ')', '[', ']', "'"]);

/** Latin letters carrying a diacritic decompose into a base letter plus a mark, so the mark
 *  range can be dropped. The default locale is Vietnamese, so a query typed without diacritics
 *  has to reach the accented catalog copy.
 *  The explicit range is used rather than /\p{Diacritic}/u because the project targets a lib
 *  that predates the unicode property escapes. */
export function foldCase(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    // The stroke on U+0111 - the Vietnamese d - is a letter shape, not a combining mark, so NFD
    // leaves it in place and folding it is a separate step. Spelled as an escape so this file
    // carries no Vietnamese of its own; see scripts/check-english.mjs.
    .replace(/\u0111/gi, 'd')
    .toLowerCase();
}

export function matchScore(query: string, text: string): number | null {
  const q = foldCase(query.trim());
  if (!q) return 0;
  const t = foldCase(text);
  let score = 0;
  let cursor = 0;
  let previousHit = -2;
  for (const char of q) {
    const found = t.indexOf(char, cursor);
    if (found === -1) return null;
    if (found === previousHit + 1) score += 8;
    if (found === 0 || SEPARATORS.has(t[found - 1])) score += 10;
    score -= Math.min(found - cursor, 12);
    previousHit = found;
    cursor = found + 1;
  }
  if (t === q) score += 100;
  // A tie-break, so among equal matches the shorter label wins: a list of commands should not
  // put "Sync" under "Sync every unsaved change to the current session".
  score -= Math.floor(t.length / 40);
  return score;
}

/** Keeps the matches only, best first. An equal score keeps the caller's order, because
 *  Array.prototype.sort is stable - which is what makes the unranked empty query useful: the
 *  palette then shows the list in the order it was built. */
export function rankByQuery<T>(items: T[], query: string, textOf: (item: T) => string): T[] {
  return items
    .map((item, index) => ({ item, index, score: matchScore(query, textOf(item)) }))
    .filter((row): row is { item: T; index: number; score: number } => row.score !== null)
    .sort((a, b) => (b.score - a.score) || (a.index - b.index))
    .map((row) => row.item);
}

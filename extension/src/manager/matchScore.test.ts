import { foldCase, matchScore, rankByQuery } from './matchScore';

test('a query that is not a subsequence does not match at all', () => {
  expect(matchScore('zzz', 'Sync now')).toBeNull();
  // Order matters: "cs" has both letters in "Sync now", but s comes before c, so it is not an
  // in-order subsequence.
  expect(matchScore('cs', 'Sync now')).toBeNull();
});

test('an empty query matches everything and ranks nothing', () => {
  expect(matchScore('', 'Sync now')).toBe(0);
  expect(matchScore('   ', 'Sync now')).toBe(0);
});

test('the copy folds case and diacritics, because the catalog is Vietnamese', () => {
  expect(foldCase('Cài đặt')).toBe('cai dat');
  expect(matchScore('cai dat', 'Cài đặt')).not.toBeNull();
  expect(matchScore('CAI DAT', 'cài đặt')).not.toBeNull();
});

test('a consecutive run outranks the same letters scattered', () => {
  const tight = matchScore('set', 'Settings')!;
  const loose = matchScore('set', 'Sync every time')!;
  expect(tight).toBeGreaterThan(loose);
});

test('a word start outranks a mid-word hit, and a prefix outranks both', () => {
  const prefix = matchScore('set', 'Settings')!;
  const wordStart = matchScore('set', 'Open Settings')!;
  const midWord = matchScore('set', 'Asset editor')!;
  expect(prefix).toBeGreaterThanOrEqual(wordStart);
  expect(wordStart).toBeGreaterThan(midWord);
});

test('an exact match beats a longer text that also matches', () => {
  expect(matchScore('sync', 'Sync')!).toBeGreaterThan(matchScore('sync', 'Sync now')!);
});

test('rankByQuery keeps only the matches, best first, and keeps the input order on a tie', () => {
  const items = ['Beta', 'Alpha beta', 'alphabet'];
  expect(rankByQuery(items, 'beta', (s) => s)).toEqual(['Beta', 'Alpha beta']);
  // Same score for both, so the caller's order survives - Array.prototype.sort is stable.
  expect(rankByQuery(items, '', (s) => s)).toEqual(items);
  expect(rankByQuery(['abc'], 'abc', (s) => s)).toEqual(['abc']);
  expect(rankByQuery(['abc'], 'zzz', (s) => s)).toEqual([]);
});

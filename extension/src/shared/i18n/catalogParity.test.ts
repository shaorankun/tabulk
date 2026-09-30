import { en, vi } from './messages';

/**
 * Both catalogs have to carry the same keys, and nothing in the type system enforces it.
 *
 * `MessageKey` is derived from `en`, so a key missing from `en` compiles fine, and `vi` is
 * annotated `Record<MessageKey, MessageValue>`, so only the reverse gap is caught. That
 * asymmetry is invisible until someone switches to English: `resolve` looks the key up in
 * `en`, gets nothing, and falls through to returning the raw key — a screen reading
 * "help.restoreTitle" instead of prose.
 *
 * That is not hypothetical. It is how `help.restoreTitle` shipped missing from `en` while
 * every Vietnamese test still passed.
 */
test('every key exists in both catalogs', () => {
  const missingFromEn = Object.keys(vi).filter((k) => !(k in en));
  const missingFromVi = Object.keys(en).filter((k) => !(k in vi));
  expect({ missingFromEn, missingFromVi }).toEqual({ missingFromEn: [], missingFromVi: [] });
});

test('neither catalog has a key the other does not, counted not just by name', () => {
  // Assert the sizes too: a filter that silently matched nothing would pass the test above
  // just as happily as a real parity check does.
  expect(Object.keys(en).length).toBe(Object.keys(vi).length);
  expect(Object.keys(en).length).toBeGreaterThan(100);
});

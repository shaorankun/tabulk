import { en, vi } from './messages';

// These pin the Vietnamese SettingsPanel copy to what the panel rendered BEFORE the
// catalog existed. The catalog's own comment states the rule: a `vi` value has to
// reproduce today's output byte for byte, and a cleanup pass must not "tidy" these
// into plain Vietnamese — that silently changes the default-locale UI.
//
// Final review found 7 of these values had been quietly cleaned up, which is exactly
// the drift this test exists to catch. The English glosses are part of what the user
// saw, not noise to be removed.
//
// A single test looping over a table, not `it.each`, on purpose: `it.each` puts the
// Vietnamese in a test-NAME position, and the English-only guard flags Vietnamese
// there. (The guard does understand `it.each` NAME lines — it matches the name, not the
// table — so this is a readability choice, not a workaround for a limitation.)
// The expectations are literals, not lookups into the catalog under test.
it('keeps every SettingsPanel vi value identical to the pre-catalog UI', () => {
  const expected = [
    ['settings.captureMode', 'Chế độ capture (Capture mode)'],
    ['settings.restoreStyle', 'Cách khôi phục (Restore style)'],
    ['settings.snapshotInterval', 'Chu kỳ snapshot (giây) (Snapshot interval)'],
    ['settings.theme', 'Giao diện (Theme)'],
    ['settings.themeSystem', 'Theo hệ thống (System)'],
    ['settings.themeLight', 'Sáng (Light)'],
    ['settings.themeDark', 'Tối (Dark)'],
  ] as const;

  for (const [key, text] of expected) {
    expect([key, vi[key]]).toEqual([key, text]);
    // The English catalog is the translation target and stays gloss-free English.
    expect(en[key]).not.toBe(text);
  }
});

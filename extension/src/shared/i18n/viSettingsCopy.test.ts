import { en, vi } from './messages';

// These pin the Vietnamese SettingsPanel copy. The original rule (the 2026-09 i18n round)
// was that a `vi` value had to reproduce the pre-catalog UI byte for byte, English gloss
// and all. The user reversed that rule during the P3 review on 2026-10-06 (decisions.md L1):
// a `vi` value is plain Vietnamese and carries no parenthesized English gloss. The test's
// job is unchanged - catch quiet copy drift in either direction.
//
// A single test looping over a table, not `it.each`, on purpose: `it.each` puts the
// Vietnamese in a test-NAME position, and the English-only guard flags Vietnamese there.
// (The guard does understand `it.each` NAME lines - it matches the name, not the
// table - so this is a readability choice, not a workaround for a limitation.)
// The expectations are literals, not lookups into the catalog under test.
it('keeps every SettingsPanel vi value gloss-free, as the user ruled on 2026-10-06', () => {
  const expected = [
    ['settings.captureMode', 'Chế độ capture'],
    ['settings.restoreStyle', 'Cách khôi phục'],
    ['settings.snapshotInterval', 'Chu kỳ snapshot (giây)'],
    ['settings.theme', 'Giao diện'],
    ['settings.themeSystem', 'Theo hệ thống'],
    ['settings.themeLight', 'Sáng'],
    ['settings.themeDark', 'Tối'],
  ] as const;

  for (const [key, text] of expected) {
    expect([key, vi[key]]).toEqual([key, text]);
    // The English catalog is the translation target and stays plain English.
    expect(en[key]).not.toBe(text);
  }
});

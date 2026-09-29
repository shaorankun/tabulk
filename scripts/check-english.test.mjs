// Adversarial check for scripts/check-english.mjs.
//
// Two directions matter and a guard is only trustworthy if BOTH are tested:
//   - a rule must still FIRE on Vietnamese  (a guard that cannot fail is a no-op)
//   - a rule must still PASS on clean English (a guard that over-fires trains people
//     to reach for the allowlist, which is worse than missing a name)
//
// Each case mutates a tracked file, runs the guard, and restores in a `finally`, so a
// THROWN error cannot leave Vietnamese appended to the tree. It is not a signal handler:
// a real Ctrl-C will still leave the mutations behind (git checkout / `git clean -f` the
// probe file to recover). The untracked probe is removed in the same finally.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const GUARD = 'scripts/check-english.mjs';
const ROOT = process.cwd();

function run(cwd, script) {
  try {
    const out = execFileSync('node', [script], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status, out: (e.stdout || '') + (e.stderr || '') };
  }
}

// `expect: 0` is a positive control (clean English must be accepted);
// `expect: 1` is a negative control (Vietnamese must be rejected).
const cases = [
  { name: 'clean tree exits 0', expect: 0 },
  {
    name: 'Vietnamese test NAME in a .test.tsx fails',
    file: 'extension/src/manager/App.test.tsx',
    text: "it('gửi CAPTURE_NOW thành công', () => {});",
    expect: 1,
  },
  {
    name: 'romanized Vietnamese test NAME fails (the diacritic-scan blind spot)',
    file: 'extension/src/manager/App.test.tsx',
    text: "it('system theo prefers-color-scheme', () => {});",
    expect: 1,
  },
  {
    name: 'it.each table NAME on a later line fails',
    file: 'extension/src/manager/App.test.tsx',
    text: "  it.each([['a']])(\n    'gửi CAPTURE_NOW', () => {});",
    expect: 1,
  },
  {
    // Regression: the paren-balance walk this replaced counted the `)` in a table
    // string, hit zero, and stopped before ever reaching the name line.
    name: 'it.each NAME is caught even when the table holds a ")"',
    file: 'extension/src/manager/App.test.tsx',
    text: "it.each([\n  ['smile :)', 1],\n])('gửi CAPTURE_NOW', () => {});",
    expect: 1,
  },
  {
    // Regression: the 6-line lookahead broke on the first non-blank line, which in the
    // Prettier format `])\n(\n  'name', ...)` is the closer, so the name was never
    // reached. Round 3 found this; the round-2 case above puts the name on the
    // opener's next line and so could not catch it.
    name: 'it.each NAME is caught when the table is broken across lines',
    file: 'extension/src/manager/App.test.tsx',
    text: "it.each([\n  ['a', 1],\n])(\n  'gửi CAPTURE_NOW', () => {});",
    expect: 1,
  },
  {
    // The other half of the same rule: assertion data that merely CONTINUES a call
    // must not be marked, or legitimate vi-locale assertions in a test file fail.
    name: 'POSITIVE: a multi-line assertion is not treated as a test name',
    file: 'extension/src/manager/App.test.tsx',
    text: "it('renders a label', () => {\n  expect(node.textContent).toBe(\n    'Chế độ capture (Capture mode)',\n  );\n});",
    expect: 0,
  },
  {
    // An it.each BODY is not a name position, even though the opener is on the same
    // line. Round 5 found this case had been silently deleted while a duplicate of the
    // case above was left behind, so the suite count stayed flat while distinct
    // coverage dropped. A suite whose job is "every rule can still fail" cannot afford
    // a lost pin, hence it is back and deliberately distinct from the case above.
    name: 'POSITIVE: an it.each body is not treated as a test name',
    file: 'extension/src/manager/App.test.tsx',
    text: "it.each([['a']])('clean english name', () => {\n  expect(1).toBe(1);\n  const done = 'nothing to see';\n});",
    expect: 0,
  },
  {
    // A vi-VALUED it.each table is rejected, with or without a comment between the
    // table and the opener. Round 5 found the comment used to shield such a row by
    // accident, so code that passed now fails; this pins the decision either way.
    //
    // The reason is the same one that makes viSettingsCopy.test.ts a plain loop: a
    // table row of accented Vietnamese is indistinguishable, to a line scanner, from a
    // test name in Vietnamese. Asserting vi output goes through an explicit array.
    name: 'a vi-valued it.each table row is rejected even behind a comment',
    file: 'extension/src/manager/App.test.tsx',
    text: "it.each([\n  // one row per vi value under test\n  'Chế độ capture (Capture mode)',\n])('renders %s', (label) => { expect(label).toBeTruthy(); });",
    expect: 1,
  },
  {
    // Regression: the backward walk used to stop at the first non-blank line, so a
    // comment between the opener and the name broke the chain and the name was never
    // scanned - defeating BOTH nets at once, diacritic and romanized.
    name: 'it.each NAME is caught when a comment sits between the closer and the name',
    file: 'extension/src/manager/App.test.tsx',
    text: "it.each([\n  ['a', 1],\n])(\n  // every row is a sendable message\n  'gửi CAPTURE_NOW', () => {});",
    expect: 1,
  },
  {
    name: 'a plain it() NAME is caught when a comment sits between the opener and the name',
    file: 'extension/src/manager/App.test.tsx',
    text: "it(\n  // ten ten\n  'gửi CAPTURE_NOW', () => {});",
    expect: 1,
  },
  {
    // The mirror of the case above, and the reason the skip is restricted to a comment
    // that is the FIRST token on its line. A trailing comment is real code, so the
    // walk must stop there; if it climbed past, the next bare string literal in the
    // body would be misread as a test name and this would fail.
    name: 'POSITIVE: a bare string after a trailing comment is not a test name',
    file: 'extension/src/manager/App.test.tsx',
    text: "it('renders a label', () => {\n  const x = 1; // note\n  const label = 'not a test name';\n  expect(label).toBe('not a test name');\n});",
    expect: 0,
  },
  {
    // Round 5: the control above used `const label = '...';`, which does not START with
    // a quote, so the backward walk never considered it and the case did not actually
    // pin the first-token restriction it claimed to. This shape does, and the string is
    // VIETNAMESE on purpose: an English string passes whether or not the walk marks it,
    // so it cannot observe the difference. Relax the skip to accept a trailing comment
    // and the walk steps over `// note`, climbs to the enclosing `it(`, marks this as a
    // test name, and the diacritic scan fails. With the restriction it stops at the
    // code line, and a non-name line of a test file is not scanned at all - so 0.
    //
    // `'...';` is a legal (if useless) expression statement, and in any case the guard
    // scans text, so the snippet only has to be a shape, not a compiling program.
    name: 'POSITIVE: a bare string after a TRAILING comment is not a test name',
    file: 'extension/src/manager/App.test.tsx',
    text: "it('renders a label', () => {\n  const x = 1; // note\n  'gửi CAPTURE_NOW';\n});",
    expect: 0,
  },
  {
    name: 'trailing comment on a code line in a test file fails',
    file: 'extension/src/manager/App.test.tsx',
    text: "  const x = 1; // hủy thao tác",
    expect: 1,
  },
  {
    // Regression: isComment used to look only AFTER the last quote on the line, so
    // any quote character inside the comment hid it. All three of these were
    // invisible before this fix.
    name: 'a trailing comment containing an apostrophe still fails',
    file: 'extension/src/manager/App.test.tsx',
    text: "  const x = 1; // don't hủy this",
    expect: 1,
  },
  {
    name: 'a trailing comment containing quotes still fails',
    file: 'extension/src/manager/App.test.tsx',
    text: '  const x = 1; // see \'restoreStyle\' before hủy',
    expect: 1,
  },
  {
    // Regression: the quote walker ignored backslash escapes, so the escaped quote
    // closed the literal and the next quote re-opened it - swallowing the comment.
    // Round 3's two cases above contain no escape, so neither could catch this.
    name: 'a trailing comment after an escaped quote still fails',
    file: 'extension/src/manager/App.test.tsx',
    text: "  const s = 'it\\'s ok'; // hủy thao tác",
    expect: 1,
  },
  {
    // Regression: a bare apostrophe in JSX text leaves the quote unterminated, and
    // every version of the walker treated the rest of the line as string content.
    name: 'a trailing comment after a JSX apostrophe still fails',
    file: 'extension/src/manager/App.test.tsx',
    text: "  const el = <p>don't</p>; // hủy thao tác",
    expect: 1,
  },
  {
    // The mirror of the case above: a URL in a TERMINATED string is not a comment.
    name: 'POSITIVE: a slash-slash inside a string is not a comment',
    file: 'extension/src/manager/App.test.tsx',
    text: "  const url = 'https://example.com/a/b';",
    expect: 0,
  },
  {
    name: 'Vietnamese in a plain .ts source file fails (non-test branch)',
    file: 'backend/src/sessions/sessions.service.ts',
    text: '// chú thích tiếng Việt',
    expect: 1,
  },
  {
    name: 'Vietnamese in a .py source file fails',
    file: 'ai-service/routers/embed.py',
    text: '# chú thích tiếng Việt',
    expect: 1,
  },
  {
    name: 'Vietnamese in a .md file fails',
    file: 'docs/architecture.md',
    text: 'Một dòng tiếng Việt.',
    expect: 1,
  },
  {
    name: 'a new comment cannot hide behind a line-scoped allowlist entry',
    file: 'backend/src/groups/groups.service.spec.ts',
    text: '// chú thích tiếng Việt mới',
    expect: 1,
  },
  {
    name: 'a new comment cannot hide behind a former whole-file allowlist entry',
    file: 'backend/src/search/search.controller.ts',
    text: '// chú thích tiếng Việt mới',
    expect: 1,
  },
  {
    // Regression: this file's allowlist entry was `file::` with an EMPTY substring,
    // and `'anything'.includes('')` is always true - so all 128 lines were exempt
    // while the commit message claimed the whole-file hole had been closed.
    name: 'a new comment cannot hide behind a tokenizer-fixture allowlist entry',
    file: 'ai-service/tests/test_clustering.py',
    text: '# chú thích tiếng Việt mới',
    expect: 1,
  },
  {
    // A .py test file is not matched by isTestFile (that covers .test.ts/.spec.ts),
    // so it takes the non-test branch: full diacritic scan, no romanized net.
    // Known limitation, asserted here so a future change to that is deliberate.
    name: 'a new accented comment cannot hide behind a tokenizer-fixture entry',
    file: 'ai-service/tests/test_clustering.py',
    text: 'def test_huong_dan():\n    pass  # hướng dẫn tiếng Việt',
    expect: 1,
  },
  {
    // KNOWN LIMIT, pinned deliberately. allowlist matching is by substring, so a
    // comment appended to a line that already contains an allowlisted fixture is
    // also exempt. The alternatives - exact-line matching, or checking that the VI
    // hit falls inside the allowlisted span - would need every one of the 25 entries
    // rewritten to whole lines, so this is recorded as accepted rather than fixed.
    // expect: 0 asserts the CURRENT behaviour, so a future change to the mechanism
    // shows up as a failing test and a decision, not as a silent behaviour change.
    name: 'KNOWN LIMIT: a comment on an allowlisted fixture line is exempt',
    file: 'ai-service/tests/test_clustering.py',
    text: 'assert "hướng" in names[0].lower()  # chú thích tiếng Việt mới',
    expect: 0,
  },
  {
    name: 'an UNTRACKED file with Vietnamese fails (blind without ls-files --others)',
    file: 'docs/guard-probe-untracked.md',
    text: 'Một dòng tiếng Việt trong file chưa git add.',
    untracked: true,
    expect: 1,
  },
  {
    name: 'guard scans from a subdirectory too (cwd-independence)',
    file: 'extension/src/manager/App.test.tsx',
    text: '// chú thích tiếng Việt',
    expect: 1,
    cwd: 'extension',
    runAs: '../scripts/check-english.mjs',
  },

  // --- positive controls: ordinary English test names must NOT be rejected ---
  {
    // Round 4: `them` and `hang` survived the round-1 sweep of this list and were
    // still false-positiving on ordinary English. Both are pinned here so a future
    // re-add is a deliberate, visible change.
    name: 'POSITIVE: English names using to-be-removed romanized words pass',
    file: 'extension/src/manager/App.test.tsx',
    text: [
      "  it('can delete a session', () => {});",
      "  it('keeps ten tabs after restore', () => {});",
      "  it('may restore a closed tab', () => {});",
      "  it('bridges the gap between sessions', () => {});",
      // `cap` is a word-boundary match, so "caps" never exercised the removal.
      "  it('cap the restore batch size at ten', () => {});",
      "  it('removes them from the group', () => {});",
      "  it('does not hang on an empty session', () => {});",
    ].join('\n'),
    expect: 0,
  },
  {
    // The mirror of the case above, so removing the two words cannot be mistaken for
    // disabling the net: the words that are NOT English must still be caught.
    name: 'the romanized-Vietnamese net still fires after those removals',
    file: 'extension/src/manager/App.test.tsx',
    text: [
      "  it('tach ra 2 nhom', () => {});",
      "  it('xoa nhom sau khi dong', () => {});",
      "  it('chua hien thi phan trang', () => {});",
    ].join('\n'),
    expect: 1,
  },
  {
    name: 'POSITIVE: assorted real English test names pass',
    file: 'extension/src/manager/App.test.tsx',
    text: [
      "  it('renders a loading state before the session arrives', () => {});",
      "  it('refetches the session when a tab is deleted', () => {});",
      "  it('does not render the search box when logged out', () => {});",
      "  it('moves a tab to another group and reorders the row', () => {});",
      "  it('closes a group after the confirmation dialog resolves', () => {});",
    ].join('\n'),
    expect: 0,
  },
];

let failures = 0;
const originals = new Map();

for (const c of cases) {
  // The untracked probe is the one path the suite WRITES rather than restores: it
  // truncates the file to '' and then deletes it. docs/guard-probe-untracked.md is
  // not gitignored, so if a real file is sitting there it would be destroyed. Skip
  // the case rather than overwrite someone's file.
  if (c.untracked && existsSync(join(ROOT, c.file))) {
    console.log(`SKIP  ${c.name}  (${c.file} already exists - not overwriting it)`);
    continue;
  }
  if (c.file && !c.untracked && !originals.has(c.file)) {
    originals.set(c.file, readFileSync(join(ROOT, c.file), 'utf8'));
  }
  if (c.file) {
    const base = c.untracked ? '' : originals.get(c.file);
    writeFileSync(join(ROOT, c.file), base + '\n' + c.text + '\n');
  }

  let r;
  try {
    r = run(c.cwd ? join(ROOT, c.cwd) : ROOT, c.runAs || GUARD);
  } finally {
    if (c.file) {
      if (c.untracked) rmSync(join(ROOT, c.file), { force: true });
      else writeFileSync(join(ROOT, c.file), originals.get(c.file));
    }
  }

  const ok = r.code === c.expect;
  if (!ok) {
    failures++;
    console.log(`FAIL  ${c.name}  (exit ${r.code}, expected ${c.expect})`);
    if (r.out) console.log(r.out.trim().split('\n').map((l) => '        ' + l).join('\n'));
  } else {
    console.log(`PASS  ${c.name}  (exit ${r.code})`);
  }
}

// Clean-tree sanity after restoring everything. Run from the repo root: the
// subdirectory case above proves the *guard* is cwd-independent, but restoring a
// file with a repo-root-relative path is not.
const final = run(ROOT, GUARD);
if (final.code !== 0) {
  failures++;
  console.log(`FAIL  tree restored -> clean (exit ${final.code})\n${final.out}`);
} else {
  console.log('PASS  tree restored -> clean (exit 0)');
}

console.log(failures === 0 ? '\nALL GUARD RULES FIRE AND ALL ENGLISH PASSES' : `\n${failures} GUARD RULE(S) BROKEN`);
process.exit(failures === 0 ? 0 : 1);

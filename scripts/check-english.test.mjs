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
    name: 'it.each NAME is caught when the closer sits on its own line',
    file: 'extension/src/manager/App.test.tsx',
    text: "it.each([\n  ['a', 1],\n])(\n  'gửi CAPTURE_NOW', () => {});",
    expect: 1,
  },
  {
    name: 'POSITIVE: an it.each body is not treated as a test name',
    file: 'extension/src/manager/App.test.tsx',
    text: "it.each([['a']])('clean english name', () => {\n  expect(1).toBe(1);\n  const done = 'nothing to see';\n});",
    expect: 0,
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
    name: 'POSITIVE: English names using to-be-removed romanized words pass',
    file: 'extension/src/manager/App.test.tsx',
    text: [
      "  it('can delete a session', () => {});",
      "  it('keeps ten tabs after restore', () => {});",
      "  it('may restore a closed tab', () => {});",
      "  it('bridges the gap between sessions', () => {});",
      // `cap` is a word-boundary match, so "caps" never exercised the removal.
      "  it('cap the restore batch size at ten', () => {});",
    ].join('\n'),
    expect: 0,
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

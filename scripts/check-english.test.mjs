// Adversarial check for scripts/check-english.mjs.
//
// Two directions matter and a guard is only trustworthy if BOTH are tested:
//   - a rule must still FIRE on Vietnamese  (a guard that cannot fail is a no-op)
//   - a rule must still PASS on clean English (a guard that over-fires trains people
//     to reach for the allowlist, which is worse than missing a name)
//
// Each case mutates a tracked file, runs the guard, and restores in a `finally`, so
// an interrupt cannot leave Vietnamese appended to the tree.
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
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
    name: 'trailing comment on a code line in a test file fails',
    file: 'extension/src/manager/App.test.tsx',
    text: "  const x = 1; // hủy thao tác",
    expect: 1,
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
      "  it('caps the restore batch size', () => {});",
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

// Adversarial check: every guard rule must be able to FAIL, otherwise it is a no-op.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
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

const cases = [
  { name: 'clean tree exits 0', mutate: null, expect: 0 },
  {
    name: 'Vietnamese test NAME in a .test.tsx fails',
    file: 'extension/src/manager/App.test.tsx',
    text: "it('gửi CAPTURE_NOW thành công', () => {});",
    expect: 1,
  },
  {
    name: 'romanized Vietnamese test NAME fails (the Task 8 blind spot)',
    file: 'extension/src/manager/App.test.tsx',
    text: "it('system theo prefers-color-scheme', () => {});",
    expect: 1,
  },
  {
    name: 'Vietnamese in a non-test source file fails',
    file: 'backend/src/groups/groups.service.spec.ts',
    text: "// chú thích tiếng Việt",
    expect: 1,
  },
  {
    name: 'Vietnamese in a .md file fails',
    file: 'docs/architecture.md',
    text: 'Một dòng tiếng Việt.',
    expect: 1,
  },
  {
    name: 'Vietnamese comment inside a .test.tsx fails (comments, not just names)',
    file: 'extension/src/manager/App.test.tsx',
    text: '// chú thích tiếng Việt',
    expect: 1,
  },
  {
    name: 'a new comment cannot hide behind a line-scoped allowlist entry',
    file: 'backend/src/groups/groups.service.spec.ts',
    text: '// chú thích tiếng Việt mới',
    expect: 1,
  },
  {
    name: 'guard works from a subdirectory (cwd-independence)',
    file: 'extension/src/manager/App.test.tsx',
    text: '// chú thích tiếng Việt',
    expect: 1,
    cwd: 'extension',
    runAs: 'node ../scripts/check-english.mjs',
  },
];

let failures = 0;
const originals = new Map();

for (const c of cases) {
  if (c.file && !originals.has(c.file)) originals.set(c.file, readFileSync(c.file, 'utf8'));

  if (c.file) writeFileSync(join(ROOT, c.file), originals.get(c.file) + '\n' + c.text + '\n');
  const r = run(c.cwd ? join(ROOT, c.cwd) : ROOT, c.runAs || GUARD);
  if (c.file) writeFileSync(join(ROOT, c.file), originals.get(c.file));

  const ok = r.code === c.expect;
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${c.name}  (exit ${r.code}, expected ${c.expect})`);
}

// Clean-tree sanity after restoring everything. Run from the repo root: the
// subdirectory case above proves the *guard* is cwd-independent, but restoring a
// file with a repo-root-relative path is not.
const final = run(ROOT, GUARD);
const finalOk = final.code === 0;
if (!finalOk) {
  failures++;
  console.log(`FAIL  tree restored -> clean (exit ${final.code})\n${final.out}`);
} else {
  console.log('PASS  tree restored -> clean (exit 0)');
}

console.log(failures === 0 ? '\nALL GUARD RULES CAN FAIL' : `\n${failures} GUARD RULE(S) BROKEN`);
process.exit(failures === 0 ? 0 : 1);

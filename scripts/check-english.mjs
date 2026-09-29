#!/usr/bin/env node
// Fails when Vietnamese text survives outside the i18n catalog, the vendored skill
// trees, and the explicitly allowed files below. Safe to run from any directory:
//   node scripts/check-english.mjs
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolve paths against the repo root rather than the cwd. The per-package
// AGENTS.md files tell agents to run this from their own directory, and `git
// ls-files` from a subdirectory only lists that subdirectory — the guard would
// silently scan almost nothing.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Vietnamese uses specific precomposed letters that ordinary English never uses.
// This is an ALLOW-list of Vietnamese-only characters, not a range: a range such
// as [\u00C0-\u1EF9] also matches × (U+00D7), ÷, ·, and every Greek/Cyrillic
// letter, and a wider Latin range matches —, → and café, which flags clean
// English. Both failure modes bit this script during development.
const VI_RE = /[ăâđêôơưĂÂĐÊÔƠƯạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹị]/;

// Vendored upstream skill packages are not ours to translate.
const SKIP_PREFIX = ['.agents/', 'backend/.agents/', 'node_modules/', 'dist/'];

// The catalog is the one source file that must contain Vietnamese: it is the
// definition of the vi locale, not prose we forgot to translate.
const SKIP_EXACT = new Set(['extension/src/shared/i18n/messages.ts']);

// The guard's own two files are exempt: VI_RE is a character class built from
// Vietnamese letters, and the self-test's negative fixtures are Vietnamese on
// purpose. These two files are therefore the one place where a stray
// Vietnamese comment would not be caught — the cost of keeping VI_RE readable as
// literal letters instead of ~50 \u escapes. Keep prose in them English by hand.
// Never add another file here: a path exemption is a hole, an entry in
// ALLOW_LINES (below) is a targeted one.
SKIP_EXACT.add('scripts/check-english.mjs');
SKIP_EXACT.add('scripts/check-english.test.mjs');

// Vietnamese that is deliberate. A whole-file entry silences the file, which lets
// a NEW untranslated comment hide behind an old legitimate one — so prefer
// line-scoped entries, and use a path prefix only where every line is exempt.
const ALLOWLIST = new Map([
  // Historical plan/spec archive. The Vietnamese that remains here is subject
  // matter, not missed prose: quoted UI strings under discussion, Vietnamese
  // test names and vi-catalog values quoted as data, `git commit -m`
  // transcripts from real history, and captured output. Verified line by line
  // in the Task 10 review (209 lines, 0 missed prose).
  ['docs/superpowers/', 'historical record: quoted strings, test names, commit transcripts'],

  // The Vietnamese tokenizer stop-word list. Translating it would change what the
  // clusterer does: these tokens must be recognised as Vietnamese to be stripped.
  ['ai-service/services/clustering.py', 'tokenizer stop-word list — must stay Vietnamese'],
  ['ai-service/tests/test_clustering.py', 'tokenizer test data — must be Vietnamese to be tokenized'],

  // Runtime error text the API returns, plus the tests that assert on it. These
  // are user-facing product strings served over HTTP, not comments; they get
  // translated through the i18n catalog in a follow-up, not by a comment sweep.
  // Both sides of each assertion pair are Vietnamese, so the assertions still match.
  ['backend/src/backfill/backfill.cli.ts', 'user-facing CLI error text, asserted in backfill.cli.spec.ts'],
  ['backend/src/groups/groups.service.ts', 'user-facing API error text'],
  ['backend/src/search/search.controller.ts', 'user-facing validation message'],
  ['ai-service/routers/embed.py', 'user-facing validation error text'],
  ['ai-service/services/embedding.py', 'user-facing error text and operator guidance'],
  ['ai-service/worker.py', 'log and CLI help text'],
  ['ai-service/tests/integration_smoke.py', 'smoke-test fixture strings and failure output'],
  ['ai-service/tests/test_worker_callback.py', 'test fixture strings'],
]);

// Line-scoped exemptions: `file::substring of the legitimate line`. A new
// untranslated comment elsewhere in the same file is still caught.
const ALLOW_LINES = new Map([
  // "Tach N" is the fallback group name the code actually emits (see the
  // messages.ts group.splitName fallback), quoted here as the expected value.
  ['backend/src/groups/groups.service.spec.ts::Tach N', 'asserts the "Tach N" fallback name the code emits'],
]);

const isTestFile = (f) =>
  /\.test\.tsx?$/.test(f) || /\.spec\.tsx?$/.test(f) || /\.e2e-spec\.tsx?$/.test(f);

const skipAllowed = (f) => {
  for (const [prefix, reason] of ALLOWLIST) {
    if (f.startsWith(prefix)) return reason;
  }
  return null;
};

// A whole-file allowlist entry silences the file. A line-scoped entry silences
// only lines containing that exact substring, so a new untranslated comment
// elsewhere in the same file is still caught.
const allowedLine = (file, line) => {
  const prefix = file + '::';
  for (const [key, reason] of ALLOW_LINES) {
    if (key.startsWith(prefix) && line.includes(key.slice(prefix.length))) return reason;
  }
  return null;
};

// Always list from ROOT: `git ls-files` run from a subdirectory only returns that
// subdirectory, which would turn the guard into a near no-op.
const files = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\n')
  .filter(Boolean)
  .filter((f) => !SKIP_PREFIX.some((p) => f.startsWith(p)))
  .filter((f) => !SKIP_EXACT.has(f))
  .filter((f) => skipAllowed(f) === null)
  .filter((f) => !/\.(png|jpe?g|gif|ico|lock|woff2?)$/i.test(f));
const offenders = [];

// Vietnamese test files are mostly legitimate: they assert vi-locale output. But a
// Vietnamese *test name* or comment is always wrong, and a diacritic scan cannot
// see a romanized name (`theo`, `khi` carry no diacritics). So test files are
// scanned at test-name and comment positions only, plus this word list as a
// second net. Assertion data (the expected Vietnamese output) stays untouched.
const TEST_NAME_RE = /\b(?:it|test|describe)(?:\.\w+)*\s*\(\s*(['"`])/;

// A line that opens or sits inside a comment. `#` covers Python, `//` and `/*`
// cover TS/JS/Markdown. Anchoring `#` to line start avoids matching a `#` that is
// really part of an expected string.
const COMMENT_RE = /^\s*(?:\/\/|\/\*|\*|#)/;
const ROMANIZED_VI = [
  'theo', 'khi', 'khong', 'duoc', 'chua', 'nay', 'voi', 'vao', 'cua', 'them', 'xoa',
  'luu', 'mo', 'dong', 'giu', 'moi', 'chon', 'nhom', 'phien', 'cap', 'nhat', 'tach',
  'hoan', 'tat', 'hien', 'huong', 'dung', 'nhan', 'ten', 'hang', 'muc', 'danh', 'sach',
  'bam', 'thay', 'doi', 'chuyen', 'ghi', 'nho', 'phuc', 'hoi', 'ket', 'qua', 'canh',
  'bao', 'thanh', 'cong', 'xac', 'huy', 'may', 'giay', 'goi', 'tu', 'tim',
  'tien', 'hanh', 'chay', 'chinh', 'tao', 'ra', 'bi', 'loi', 'can', 'gap', 'neu',
];

for (const file of files) {
  let text;
  try {
    text = readFileSync(join(ROOT, file), 'utf8');
  } catch {
    continue; // binary or unreadable
  }

  const lines = text.split('\n');
  let hits;

  if (isTestFile(file)) {
    hits = lines
      .map((line, i) => [i + 1, line])
      .filter(([, line]) => {
        if (allowedLine(file, line) !== null) return false;
        if (COMMENT_RE.test(line)) return VI_RE.test(line);
        if (TEST_NAME_RE.test(line)) {
          if (VI_RE.test(line)) return true;
          const lower = line.toLowerCase();
          return ROMANIZED_VI.some((w) => new RegExp(`\\b${w}\\b`).test(lower));
        }
        return false;
      });
  } else {
    hits = lines
      .map((line, i) => [i + 1, line])
      .filter(([, line]) => VI_RE.test(line) && allowedLine(file, line) === null);
  }

  if (hits.length) offenders.push({ file, hits });
}

if (offenders.length === 0) {
  console.log(`check-english: clean (${files.length} files scanned)`);
  process.exit(0);
}

for (const { file, hits } of offenders) {
  console.error(`\n${file}`);
  for (const [n, line] of hits.slice(0, 5)) console.error(`  ${n}: ${line.trim()}`);
  if (hits.length > 5) console.error(`  ... and ${hits.length - 5} more`);
}
console.error(`\ncheck-english: ${offenders.length} file(s) still contain Vietnamese.`);
process.exit(1);

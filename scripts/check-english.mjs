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

// Vietnamese that is deliberate in EVERY line of the file. Only 3 files qualify;
// everything else must use a line-scoped ALLOW_LINES entry below, because a
// whole-file entry silences the file and lets a NEW untranslated comment hide
// behind an old legitimate one.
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
]);

// Line-scoped exemptions: `file::substring of the legitimate line`. This is the
// correct tool for "one runtime string in a source file" — the file stays scanned,
// so a new Vietnamese comment in it is still caught. The self-test proves it.
const ALLOW_LINES = new Map([
  // Runtime error text the API returns, plus the tests that assert on it. These
  // are user-facing product strings served over HTTP, not comments; they get
  // translated through the i18n catalog in a follow-up, not by a comment sweep.
  // Both sides of each assertion pair are Vietnamese, so the assertions still match.
  ['backend/src/backfill/backfill.cli.ts::cần giá trị số', 'user-facing CLI error text, asserted in backfill.cli.spec.ts'],
  ['backend/src/backfill/backfill.cli.ts::flag không biết', 'user-facing CLI error text, asserted in backfill.cli.spec.ts'],
  ['backend/src/groups/groups.service.ts::cluster trả dữ liệu', 'user-facing API error text'],
  ['backend/src/groups/groups.service.ts::cluster trả names', 'user-facing API error text'],
  ['backend/src/groups/groups.service.ts::Không đủ tab để tách', 'user-facing API error text'],
  ['backend/src/search/search.controller.ts::q không được rỗng', 'user-facing validation message'],
  ['ai-service/routers/embed.py::text không được rỗng', 'user-facing validation error text'],
  ['ai-service/services/embedding.py::text không được rỗng', 'user-facing error text'],
  ['ai-service/services/embedding.py::đổi EMBEDDING_DIM', 'operator guidance in the config error'],
  ['ai-service/worker.py::callback backend lỗi tab', 'log text'],
  ['ai-service/worker.py::Xử lý tối đa N job', 'CLI help text'],
  ['ai-service/tests/integration_smoke.py::search không trả tab', 'smoke-test failure output'],
  ['ai-service/tests/test_worker_callback.py::backend đang restart', 'test fixture string'],
  // test_clustering.py is NOT recognised as a test file by isTestFile (that matches
  // `.test.ts`/`.spec.ts` only), so it is scanned line by line. These are the
  // tokenizer fixtures: the Vietnamese IS the input under test, since the point of
  // these tests is accented-Vietnamese tokenization. One entry per line, deliberately
  // - an empty or shared substring here would exempt the whole file, which is the bug
  // the previous round of this file shipped.
  ['ai-service/tests/test_clustering.py::tokenize("Hướng dẫn NestJS guard")', 'tokenizer fixture input'],
  ['ai-service/tests/test_clustering.py::assert "hướng" in toks', 'tokenizer fixture assertion'],
  ['ai-service/tests/test_clustering.py::assert "dẫn" in toks', 'tokenizer fixture assertion'],
  ['ai-service/tests/test_clustering.py::tokenize("cách học NestJS cho người mới")', 'stopword tokenizer fixture input'],
  ['ai-service/tests/test_clustering.py::assert "cách" not in toks', 'stopword fixture assertion'],
  ['ai-service/tests/test_clustering.py::assert "người" not in toks', 'stopword fixture assertion'],
  ['ai-service/tests/test_clustering.py::assert "mới" not in toks', 'stopword fixture assertion'],
  ['ai-service/tests/test_clustering.py::assert "học" in toks', 'stopword fixture assertion'],
  ['ai-service/tests/test_clustering.py::"Công nghệ mới", "Công nghệ AI"', 'suggest_names fixture titles'],
  ['ai-service/tests/test_clustering.py::assert "hướng" in names[0]', 'suggest_names fixture assertion'],
  ['ai-service/tests/test_clustering.py::assert "công" in names[1]', 'suggest_names fixture assertion'],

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
//
// `--others --exclude-standard` adds untracked-but-not-ignored files. Without it
// the guard is blind to exactly the moment it matters most: AGENTS.md tells an
// agent to run the guard *before reporting done*, at which point the files it
// just created are still untracked.
const listFiles = (args) =>
  execSync(`git ${args}`, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n')
    .filter(Boolean);

const files = [...new Set([...listFiles('ls-files'), ...listFiles('ls-files --others --exclude-standard')])]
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
// really part of an expected string. Trailing comments (`expect(x); // note`) are
// caught by the quote-stripping fallback in `isComment` below.
const COMMENT_RE = /^\s*(?:\/\/|\/\*|\*|#)/;

// A line is a comment position if it opens a comment, or if it has a comment
// marker outside every string literal - that is what catches a trailing comment
// on a line of code.
//
// The previous version searched after the LAST quote on the line, so any quote
// character inside the comment defeated it: `// don't touch`, `// see 'x'`,
// `// mark as "pending"` and backtick-quoted identifiers were all invisible. This
// walks the line once tracking quote state instead, so the marker is only honoured
// when it is genuinely outside a literal.
const isComment = (line) => {
  if (COMMENT_RE.test(line)) return true;
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      quote = c;
      continue;
    }
    if (c === '/' && line[i + 1] === '/') return true;
    if (c === '#') return true;
  }
  return false;
};

// Romanized Vietnamese that no English test name is likely to contain.
//
// `can`, `may`, `ten`, `cap` and `gap` were REMOVED: all five are ordinary English
// words, and the final review showed 4 of 6 realistic English test names were being
// rejected ("can delete a session", "keeps ten tabs", "may restore a closed tab",
// "bridges the gap between sessions"). A guard that blocks clean English trains
// people to reach for the allowlist, which is worse than missing a romanized name.
//
// The positive-control cases in check-english.test.mjs keep this honest in the
// other direction: they assert these must still be caught, and that clean English
// must still pass.
const ROMANIZED_VI = [
  'theo', 'khi', 'khong', 'duoc', 'chua', 'nay', 'voi', 'vao', 'cua', 'them', 'xoa',
  'luu', 'mo', 'dong', 'giu', 'moi', 'chon', 'nhom', 'phien', 'nhat', 'tach',
  'hoan', 'tat', 'hien', 'huong', 'dung', 'nhan', 'hang', 'muc', 'danh', 'sach',
  'bam', 'thay', 'doi', 'chuyen', 'ghi', 'nho', 'phuc', 'hoi', 'ket', 'qua', 'canh',
  'bao', 'thanh', 'cong', 'xac', 'huy', 'giay', 'goi', 'tu', 'tim',
  'tien', 'hanh', 'chay', 'chinh', 'tao', 'ra', 'bi', 'loi', 'neu',
];

for (const file of files) {
  let buf;
  try {
    buf = readFileSync(join(ROOT, file));
  } catch {
    continue; // binary or unreadable
  }
  // Decoding a binary file as UTF-8 never throws, it produces U+FFFD, and one of those
  // can match VI_RE by chance. This matters now that untracked files are scanned: a
  // local model file, .sqlite, or .zip that is not gitignored would be decoded and
  // flagged. A NUL byte in the first 8 KiB is the cheapest reliable "not text" test.
  const head = buf.subarray(0, 8192);
  if (head.includes(0)) continue;
  const text = buf.toString('utf8');

  const lines = text.split('\n');
  let hits;

  // Which lines hold a test name. Three shapes cover the real formats, and none of
  // them needs paren counting:
  //
  //   1. `it('name', ...)` / `test('name'` / `describe('name'`  - a string right
  //      after the opening paren. This is TEST_NAME_RE.
  //   2. `it.each([...])(\n  'name', ...)` - the opener's paren is still open, so the
  //      name starts one of the next few lines.
  //   3. `])('name', ...)` - a table form whose closing bracket and the name share a
  //      line. NOTE this line contains no `it`/`test`/`describe`, so TEST_NAME_RE
  //      cannot match it; it is matched on shape alone.
  //
  // A paren-balance walk was tried for (2) and is wrong in both directions. Walking
  // forward from `it.each([['a']])('name', () => {` never sees the closer on that
  // line, so it marks the whole test body as name lines and a vi-locale it.each
  // false-positives. Walking from a table line holding `)` - `['smile :)', 1]` - drives
  // the depth to zero early and stops BEFORE the name, so the name is never checked.
  // Both were reproduced. Matching by shape has no such failure mode.
  const OPENER_RE = /\b(?:it|test|describe)(?:\.\w+)*\s*\(/;
  // A name that follows a call rather than an opener: `])(`, `)('`, the single-line
  // `it.each([...])('name')` form, and the table form's own closing line.
  const CALL_NAME_RE = /\)\s*\(\s*['"`]/;
  const nameLines = new Set();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (TEST_NAME_RE.test(line) || CALL_NAME_RE.test(line)) {
      nameLines.add(i);
      continue;
    }
    if (!OPENER_RE.test(line)) continue;
    for (let j = i + 1; j < lines.length && j <= i + 6; j++) {
      if (!lines[j].trim()) continue;
      if (/^\s*['"`]/.test(lines[j]) || CALL_NAME_RE.test(lines[j])) nameLines.add(j);
      break;
    }
  }

  if (isTestFile(file)) {
    hits = lines
      .map((line, i) => [i + 1, line, i])
      .filter(([, line, i]) => {
        if (allowedLine(file, line) !== null) return false;
        if (isComment(line)) return VI_RE.test(line);
        if (nameLines.has(i)) {
          if (VI_RE.test(line)) return true;
          const lower = line.toLowerCase();
          return ROMANIZED_VI.some((w) => new RegExp(`\\b${w}\\b`).test(lower));
        }
        return false;
      })
      .map(([n, line]) => [n, line]);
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

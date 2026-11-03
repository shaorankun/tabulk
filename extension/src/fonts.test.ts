import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import path from 'path';

/**
 * The extension ships its own fonts: no network at runtime, and the Vietnamese glyphs must be in
 * the file, not left to the system. This guard pins the three things that can rot silently:
 * the sheet losing the Vietnamese unicode-range, a face pointing at a remote URL, and the woff2
 * files disappearing from a fresh checkout.
 */
const SRC = __dirname;
const FONTS_CSS = path.join(SRC, 'fonts.css');
const FONT_DIR = path.resolve(SRC, '..', 'public', 'fonts');

const css = existsSync(FONTS_CSS) ? readFileSync(FONTS_CSS, 'utf8') : '';
const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);

test('the shipping sheet declares the three self-hosted faces at the weights the UI uses', () => {
  expect(faces.length).toBeGreaterThan(0);
  const families = faces.map((b) => /font-family:\s*'([^']+)'/.exec(b)?.[1]);
  expect([...new Set(families)].sort()).toEqual(['Archivo', 'Barlow Condensed', 'Roboto Mono']);

  const weights = (name: string) =>
    [...new Set(faces.filter((b) => b.includes(`'${name}'`)).map((b) => Number(/font-weight:\s*(\d+)/.exec(b)?.[1])))].sort();
  expect(weights('Barlow Condensed')).toEqual([500, 600]);
  expect(weights('Archivo')).toEqual([400, 500, 600]);
  expect(weights('Roboto Mono')).toEqual([400, 500]);
});

test('every face is local and covers Vietnamese', () => {
  // A URL is what "we self-host" looks like in the sheet; an http(s) source is the regression.
  expect(faces.filter((b) => /url\(\s*['"]?https?:/i.test(b)).map((b) => b.slice(0, 60))).toEqual([]);
  expect(faces.filter((b) => !/url\(\s*['"]?\/fonts\//.test(b))).toEqual([]);
  // 1EA0-1EF9 is the Vietnamese block proper (U+1EC7, U+1EEF and their neighbours). Without it
  // the browser falls back to a
  // system face for exactly the language the product ships by default. The latin subset covers the
  // ASCII part, so the requirement is per family: one face must carry the Vietnamese block.
  expect(faces.filter((b) => !/unicode-range:/.test(b))).toEqual([]);
  const families = ['Archivo', 'Barlow Condensed', 'Roboto Mono'];
  const lacking = families.filter(
    (name) => !faces.some((b) => b.includes(`'${name}'`) && /U\+1EA0-1EF9/.test(b)),
  );
  expect(lacking).toEqual([]);
});

test('the woff2 files are present, real, and inside the size budget', () => {
  const refs = [...css.matchAll(/url\(\s*['"]?\/fonts\/([^'")]+)['"]?\s*\)/g)].map((m) => m[1]);
  expect(refs.length).toBe(faces.length);
  const missing = refs.filter((f) => !existsSync(path.join(FONT_DIR, f)));
  expect(missing).toEqual([]);

  const bytes = refs.reduce((sum, f) => sum + statSync(path.join(FONT_DIR, f)).size, 0);
  // 14 subsets at ~10-25 KB. 400 KB leaves room for a weight change without hiding a stray file.
  expect(bytes).toBeLessThanOrEqual(400 * 1024);

  const notWoff2 = refs.filter((f) => {
    const head = readFileSync(path.join(FONT_DIR, f)).subarray(0, 4).toString('latin1');
    return head !== 'wOF2';
  });
  expect(notWoff2).toEqual([]);

  // Nothing in the folder is unreferenced: a stale download inflates the extension for nothing.
  const onDisk = readdirSync(FONT_DIR).filter((f) => f.endsWith('.woff2')).sort();
  expect(onDisk).toEqual([...refs].sort());
});

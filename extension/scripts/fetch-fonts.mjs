// Downloads the three faces the UI uses, Vietnamese and latin subsets only, and writes
// src/fonts.css with local sources. Google Fonts is a build-time dependency only: the woff2 files
// and the sheet are committed, so the extension never fetches a font at runtime.
//
// Usage: node scripts/fetch-fonts.mjs   (from extension/)
import { mkdir, readdir, rm, writeFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_CSS = path.join(HERE, '..', 'src', 'fonts.css');
const OUT_DIR = path.join(HERE, '..', 'public', 'fonts');
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const FAMILIES = [
  { query: 'Barlow+Condensed', name: 'Barlow Condensed', weights: [500, 600] },
  { query: 'Archivo', name: 'Archivo', weights: [400, 500, 600] },
  { query: 'Roboto Mono', name: 'Roboto Mono', weights: [400, 500] },
];
const SUBSETS = new Set(['vietnamese', 'latin']);

const slug = (name) => name.toLowerCase().replace(/\s+/g, '-');
const url = `https://fonts.googleapis.com/css2?${FAMILIES.map(
  (f) => `family=${f.query}:wght@${f.weights.join(';')}`,
).join('&')}&display=swap`;

const res = await fetch(url, { headers: { 'User-Agent': UA } });
if (!res.ok) throw new Error(`Google Fonts CSS returned ${res.status}`);
const css = await res.text();

const blocks = [...css.matchAll(/\/\*\s*([\w-]+)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g)].map((m) => ({
  subset: m[1],
  body: m[2],
}));

const kept = [];
for (const { subset, body } of blocks) {
  if (!SUBSETS.has(subset)) continue;
  const family = /font-family:\s*'([^']+)'/.exec(body)?.[1];
  const weight = Number(/font-weight:\s*(\d+)/.exec(body)?.[1]);
  const stretch = /font-stretch:\s*([^;]+);/.exec(body)?.[1];
  const remote = /url\((https:[^)]+\.woff2)\)/.exec(body)?.[1];
  const range = /unicode-range:\s*([^;]+);/.exec(body)?.[1];
  if (!family || !weight || !remote || !range) throw new Error(`Unparsed @font-face: ${body}`);
  kept.push({ family, weight, stretch, remote, range, subset });
}

if (kept.length !== FAMILIES.reduce((n, f) => n + f.weights.length * SUBSETS.size, 0)) {
  throw new Error(`Expected ${FAMILIES.length} families x subsets, parsed ${kept.length} faces`);
}

await mkdir(OUT_DIR, { recursive: true });
const written = new Set();
for (const face of kept) {
  const file = `${slug(face.family)}-${face.weight}-${face.subset}.woff2`;
  const bytes = Buffer.from(await (await fetch(face.remote, { headers: { 'User-Agent': UA } })).arrayBuffer());
  if (bytes.subarray(0, 4).toString('latin1') !== 'wOF2') throw new Error(`${file} is not woff2`);
  await writeFile(path.join(OUT_DIR, file), bytes);
  written.add(file);
}

// Idempotent: drop anything this run did not produce, so a removed weight cannot linger.
for (const file of await readdir(OUT_DIR)) {
  if (file.endsWith('.woff2') && !written.has(file)) await rm(path.join(OUT_DIR, file));
}

const order = (f) =>
  FAMILIES.findIndex((x) => x.name === f.family) * 100 + f.weight + (f.subset === 'latin' ? 50 : 0);
const sheet = kept
  .sort((a, b) => order(a) - order(b))
  .map(
    (f) => `/* ${f.family} ${f.weight} ${f.subset} */
@font-face {
  font-family: '${f.family}';
  font-style: normal;
  font-weight: ${f.weight};${f.stretch ? `\n  font-stretch: ${f.stretch};` : ''}
  font-display: swap;
  src: url('/fonts/${slug(f.family)}-${f.weight}-${f.subset}.woff2') format('woff2');
  unicode-range: ${f.range};
}`,
  )
  .join('\n\n');

await writeFile(OUT_CSS, `${sheet}\n`);
console.log(`Wrote ${kept.length} faces to src/fonts.css and public/fonts (${written.size} files)`);

import { render } from '@testing-library/react';
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { LogoMark } from './Logo';

/**
 * The mark is pinned as geometry, not as a picture, for two reasons.
 *
 * The old one was the letter "T" drawn in Segoe UI Bold by scripts/gen-icons.ps1. That made the
 * icon unreproducible (it depended on the font being installed) and unreadable at 16px, where a
 * bold system-font T is four blurred pixels. The in-app mark was a second, different thing - a
 * near-black tile with a near-white T - so the toolbar icon and the app header did not match.
 *
 * These assertions exist so that a later "let's just use a letter" or "let's just tweak the
 * padding" cannot land silently: the three bars and their numbers are the design.
 */
test('the mark is three left-aligned bars, descending, on the accent tile', () => {
  const { container } = render(<LogoMark />);
  const svg = container.querySelector('svg')!;
  expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');

  const bars = [...container.querySelectorAll('rect')].filter((r) => r.getAttribute('width') !== '24');
  expect(bars.map((r) => r.getAttribute('width'))).toEqual(['14', '11', '7']);
  expect(bars.map((r) => r.getAttribute('y'))).toEqual(['4.5', '9.9', '15.3']);
  // Left-aligned on one x, and vertically centred: 4.5 of space above the first bar and
  // 24 - (15.3 + 4.2) = 4.5 below the last one.
  expect(new Set(bars.map((r) => r.getAttribute('x')))).toEqual(new Set(['5']));
  expect(bars.every((r) => r.getAttribute('height') === '4.2')).toBe(true);

  // It carries no text, and it is hidden from the accessibility tree because the wordmark sits
  // right next to it - announcing "Tabulk" twice is worse than not announcing the tile at all.
  expect(container.textContent).toBe('');
  expect(svg.getAttribute('aria-hidden')).toBe('true');

  // The colours are the reason the old white-on-orange glyph was weak: the bars are ink on the
  // accent tile, which is 10.82:1, where white was 3.58:1 at 16px.
  expect(container.querySelector('rect')!.getAttribute('fill')).toBe('#f0c000');
  expect(bars[0].getAttribute('fill')).toBe('#1c1f1d');
});

test('the manifest icons point at real files, so the tile and the mark cannot drift apart', () => {
  const root = path.resolve(__dirname, '../..');
  const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.config.json'), 'utf8'));
  const icons = manifest.icons as Record<string, string>;
  // 16/48/128 are the three sizes Chrome asks for; the manifest must not quietly drop one.
  expect(Object.keys(icons).sort()).toEqual(['128', '16', '48']);
  // Reported as arrays rather than one assertion per size, so a failure names the size.
  expect(
    Object.entries(icons).filter(([, rel]) => !existsSync(path.join(root, rel))).map(([size, rel]) => `${size} -> ${rel}`),
  ).toEqual([]);
  // A zero-byte or stale placeholder is what "the icon is missing" looks like in practice.
  expect(
    Object.entries(icons)
      .filter(([, rel]) => existsSync(path.join(root, rel)) && readFileSync(path.join(root, rel)).length <= 100)
      .map(([size, rel]) => `${size} -> ${rel}`),
  ).toEqual([]);
  // The declared size and the real IHDR size have to agree, or Chrome silently scales a stale
  // asset. IHDR is at a fixed offset: 8 signature + 4 length + 4 type, then width and height.
  expect(
    Object.entries(icons).map(([size, rel]) => {
      const png = readFileSync(path.join(root, rel));
      const notPng = png.subarray(1, 4).toString('latin1') !== 'PNG';
      const w = png.readUInt32BE(16);
      const h = png.readUInt32BE(20);
      return notPng || w !== Number(size) || h !== Number(size) ? `${rel}: ${w}x${h}` : null;
    }).filter(Boolean),
  ).toEqual([]);
});

test('the icon generator draws the mark with the same two colours as the component', () => {
  // The PNGs are generated outside TypeScript, so a colour change applied only to Logo.tsx would
  // ship a toolbar tile that no longer matches the in-app mark. The manifest test can see sizes
  // but not pixels; this is the pin that ties the script to the component.
  const script = readFileSync(path.resolve(__dirname, '../../scripts/gen-icons.ps1'), 'utf8');
  expect(script).toContain('#f0c000');
  expect(script).toContain('#1c1f1d');
  expect(script).toMatch(/FromArgb\(240,\s*192,\s*0\)/);
  expect(script).toMatch(/FromArgb\(28,\s*31,\s*29\)/);
});

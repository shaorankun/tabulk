import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync } from 'fs';
import { groupColorIndex, groupSwatchVar, CHROME_GROUP_COLORS } from '../src/shared/tabGroupColor';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API = 'http://localhost:3000';

async function api(p: string, init?: RequestInit) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers ?? {}) };
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body };
}

const setTheme = (page: Page, theme: 'light' | 'dark') =>
  page.evaluate(async (t) => {
    const cur = ((await chrome.storage.sync.get('settings')).settings ?? {}) as Record<string, unknown>;
    await chrome.storage.sync.set({ settings: { ...cur, theme: t } });
  }, theme);

/** The bare custom-property name, which is what getPropertyValue wants. groupSwatchVar hands back
 *  the whole `var(...)` reference, and asking the cascade for that name yields an empty string. */
const tokenName = (index: number) => groupSwatchVar(index).replace(/^var\(|\)$/g, '');

/** Every one of the nine tokens as the cascade currently resolves it. */
const readAllTokens = (page: Page) =>
  page.evaluate((names) => {
    const root = getComputedStyle(document.documentElement);
    return Object.fromEntries(names.map((n) => [n, root.getPropertyValue(n).trim()]));
  }, CHROME_GROUP_COLORS.map((_, i) => tokenName(i)));

/**
 * The group swatch is the only place the manager shows which Chrome colour a group will get.
 *
 * It was a hardcoded accent hex inside the JSX, so it was wrong twice over: every group wore the
 * same colour no matter what its id hashed to, and being an inline constant it could not follow the
 * theme. The value is now `var(--swatch-*)`, taken from the same shared rule the restore engine
 * hands to `chrome.tabGroups.update`.
 *
 * None of that is provable in jsdom, for a specific reason worth recording: cssstyle 16.7 drops a
 * `var()` reference from every colour property it parses, so `element.style.background` comes back
 * as an empty string and the assertion is green against nothing. A real browser is the only place
 * the chain can be checked end to end - inline reference, cascade, dark override.
 *
 * The assertions are pinned on what actually regressed:
 *
 *  1. Each swatch equals its own token, not merely *a* colour - read back from the cascade for that
 *     specific `--swatch-*` name, so a swatch wired to the wrong group's token fails too.
 *  2. Two different group ids give two different colours, which is the whole point of hashing the id
 *     rather than using one accent.
 *  3. The same group changes colour when the theme changes. This is the assertion that fails on the
 *     old inline hex, and it is why the test switches theme instead of stopping at "it is a colour".
 */
test('each group paints its own Chrome colour, and follows the theme', async () => {
  test.setTimeout(180_000);

  const uid = Date.now();
  const email = `swatch_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };
  const created = await api('/sessions', { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Swatches' }) });
  expect(created.status).toBe(201);
  const sid = (created.body as { id: string }).id;

  // The group ids are minted by the backend, so which colours they resolve to cannot be predicted -
  // only observed. Keep adding groups until two of them land on different colours, otherwise the
  // "two groups differ" assertion below would be testing the hash's luck rather than its behaviour.
  const picked: { id: string; index: number; name: string }[] = [];
  for (let i = 0; picked.length < 2 && i < 12; i += 1) {
    const grp = await api(`/sessions/${sid}/groups`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ name: `Group ${i}` }),
    });
    expect(grp.status).toBe(201);
    const id = (grp.body as { id: string }).id;
    const index = groupColorIndex(id);
    if (picked.some((g) => g.index === index)) continue;
    picked.push({ id, index, name: `Group ${i}` });
  }
  expect(picked, 'could not find two groups that resolve to different colours').toHaveLength(2);

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-swatch-'));
  const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: false,
    reducedMotion: 'reduce',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 1280, height: 800 },
  });

  try {
    const [sw] = context.serviceWorkers();
    const worker = sw ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }));
    const extId = new URL(worker.url()).host;

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extId}/src/popup/index.html`);
    const login = await popup.evaluate(
      async ({ email, password }) =>
        new Promise<any>((r) => chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, r)),
      { email, password },
    );
    expect(login).toMatchObject({ ok: true });

    const manager = await context.newPage();
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.group-title', { timeout: 20_000 });

    // The two groups on screen only ever exercise two of the nine tokens, so the other seven are
    // audited straight off the cascade. Doing it here rather than in styles.test.ts is the point:
    // that guard reads the stylesheet as text, this one sees what a browser actually computes.
    // A missing dark override once made this whole section pass with a duplicate value - the check
    // only bites if it insists on all nine changing, not on the nine merely existing.
    const lightTokens = await readAllTokens(manager);
    for (const [name, value] of Object.entries(lightTokens)) {
      expect(value, `${name} resolves to nothing in the light theme`).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(new Set(Object.values(lightTokens)).size, 'the light theme has two tokens with one value').toBe(9);

    /** Read every swatch together with the token value the cascade resolved for it. */
    const readSwatches = () =>
      manager.evaluate((names) => {
        const root = getComputedStyle(document.documentElement);
        return [...document.querySelectorAll('.group-row')].map((row) => {
          const swatch = row.querySelector<HTMLElement>('.swatch')!;
          const rect = swatch.getBoundingClientRect();
          return {
            name: (row.querySelector('.name')?.textContent ?? '').trim(),
            background: getComputedStyle(swatch).backgroundColor,
            inline: swatch.getAttribute('style'),
            w: Math.round(rect.width),
            h: Math.round(rect.height),
            tokens: Object.fromEntries(names.map((n) => [n, root.getPropertyValue(n).trim()])),
          };
        });
      }, picked.map((g) => tokenName(g.index)));

    const swatches = await readSwatches();
    const rows = picked.map((g) => {
      const row = swatches.find((s) => s.name === g.name);
      expect(row, `group ${g.name} is not on screen: ${JSON.stringify(swatches)}`).toBeTruthy();
      return row!;
    });

    for (const [i, row] of rows.entries()) {
      const reference = groupSwatchVar(picked[i].index);
      // Each swatch must equal its own token. Comparing to the token the cascade resolved for that
      // exact name is what catches a swatch wired to another group's token.
      expect(row.background, `${row.name} is not its own token ${reference}: ${JSON.stringify(row)}`).toBe(
        toRgb(row.tokens[tokenName(picked[i].index)]),
      );
      expect(row.inline, `${row.name} does not reference its token`).toContain(reference);
      // A graphical object rather than text, so 3:1 is the bar - but a transparent or zero-sized
      // swatch is not a swatch at all.
      expect(row.w, `${row.name} has no width: ${JSON.stringify(row)}`).toBeGreaterThan(0);
      expect(row.h, `${row.name} has no height: ${JSON.stringify(row)}`).toBeGreaterThan(0);
    }

    const [a, b] = rows.map((r) => r.background);
    expect(a, 'two different group ids painted the same colour').not.toBe(b);

    // The assertion the old hardcoded hex cannot survive.
    await setTheme(manager, 'dark');
    // The theme lands asynchronously: storage.sync -> React state -> data-theme attribute -> cascade.
    // Neither sampling once nor polling the DOM's *first* .swatch against picked[0]'s light value
    // works: the group rows come back from the backend without an ORDER BY, so the first .swatch is
    // not necessarily the picked group, and a mismatch makes the wait return on the very first tick
    // while the theme is still light. Poll instead until every picked swatch has reached its own
    // dark token - background and the cascade read together, so the condition cannot self-confirm on
    // a light sample.
    await expect
      .poll(
        async () => {
          const s = await readSwatches();
          return picked.map((g, gi) => {
            const row = s.find((r) => r.name === g.name);
            return (
              !!row &&
              row.background === toRgb(row.tokens[tokenName(g.index)]) &&
              row.background !== rows[gi].background
            );
          });
        },
        { timeout: 10_000 },
      )
      .toEqual([true, true]);
    const dark = await readSwatches();
    const darkRows = picked.map((g) => dark.find((s) => s.name === g.name)!);
    for (const [i, row] of darkRows.entries()) {
      expect(row.background, `${row.name} did not follow the dark theme: ${JSON.stringify(row)}`).toBe(
        toRgb(row.tokens[tokenName(picked[i].index)]),
      );
      expect(row.background, `${row.name} kept its light colour in dark mode`).not.toBe(rows[i].background);
    }

    const darkTokens = await readAllTokens(manager);
    for (const [name, value] of Object.entries(darkTokens)) {
      expect(value, `${name} resolves to nothing in the dark theme`).toMatch(/^#[0-9a-f]{6}$/i);
      expect(value, `${name} is the light value, so the dark override was never written`).not.toBe(
        lightTokens[name],
      );
    }
    expect(new Set(Object.values(darkTokens)).size, 'the dark theme has two tokens with one value').toBe(9);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

/** `#aabbcc` as the cascade reports it, `rgb(r, g, b)`. */
function toRgb(hex: string): string {
  const m = hex.trim().replace(/^#/, '');
  const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
}

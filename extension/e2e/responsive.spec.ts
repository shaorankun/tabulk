import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync } from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API = 'http://localhost:3000';

async function api(p: string, init?: RequestInit) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers ?? {}) };
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body };
}

/**
 * The manager shipped a layout that could not be used in a narrow window.
 *
 * Measured on the built extension at a 400px viewport: 605px of content in a 385px client
 * width, so the page scrolled sideways and the right-hand part of the topbar (Sync now, the two
 * icon buttons) was simply off-screen. Two causes, both independent:
 *   - `.session-rail` was a fixed 236px flex column, never mind how little width was left;
 *   - `.topbar .meta` had no `min-width: 0`, so its min-content width (count + Sync now + two
 *     icon buttons = 251px) refused to shrink and pushed the topbar wider than the window.
 *
 * jsdom cannot lay anything out, so the unit tests cover the drawer state machine and only a
 * real browser can prove the geometry. Hence: real Chromium, real built extension, real
 * measurements - and the same spec checks that the wide layout was not collateral damage.
 */
test('a narrow window has no sideways scroll, and the rail becomes a drawer', async () => {
  test.setTimeout(180_000);

  const uid = Date.now();
  const email = `responsive_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) });
  const token = (reg.body as { accessToken: string }).accessToken;
  const auth = { Authorization: `Bearer ${token}` };
  // Two sessions, so the rail has a row to select and the manager is not EmptyState.
  for (const name of ['Rail one', 'Rail two']) {
    const created = await api('/sessions', { method: 'POST', headers: auth, body: JSON.stringify({ name }) });
    expect(created.status).toBe(201);
  }

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-responsive-'));
  const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: false,
    // Reduced motion, not a style choice: the drawer slides over 160ms, and a snapshot taken
    // mid-slide measures a half-open rail. The project already honours this preference by
    // killing every transition, which makes each state observable the instant it is set. The
    // animation itself is not what this spec is about - the geometry is.
    reducedMotion: 'reduce',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 1280, height: 800 },
  });

  // The one number this whole spec exists to defend.
  const overflow = (page: Page) =>
    page.evaluate(() => {
      const de = document.documentElement;
      const offenders: string[] = [];
      document.querySelectorAll<HTMLElement>('body *').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.right > de.clientWidth + 1) {
          offenders.push(`${el.tagName}.${el.className || '-'} right=${Math.round(r.right)} w=${Math.round(r.width)}`);
        }
      });
      return {
        scroll: de.scrollWidth,
        client: de.clientWidth,
        fonts: document.fonts.status,
        offenders: offenders.slice(0, 8),
      };
    });

  const railBox = (page: Page) =>
    page.evaluate(() => {
      const rail = document.querySelector('.session-rail') as HTMLElement;
      const r = rail.getBoundingClientRect();
      return { x: Math.round(r.x), width: Math.round(r.width), visibility: getComputedStyle(rail).visibility };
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
    const pageErrors: string[] = [];
    manager.on('pageerror', (e) => pageErrors.push(e.message));
    manager.on('console', (m) => {
      if (m.type() === 'error') pageErrors.push(m.text());
    });
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.session-rail', { timeout: 20_000 });

    // --- wide: the drawer must not have touched the normal two-column layout -------------
    expect(await overflow(manager)).toMatchObject({ scroll: 1280 });
    expect(await railBox(manager)).toMatchObject({ x: 0, width: 264, visibility: 'visible' });
    await expect(manager.locator('.rail-toggle')).toBeHidden();

    // --- the crib shell, measured rather than read off the sheet ------------------------
    // jsdom resolves no fonts and no colours, so the design tokens are pinned in styles.test.ts
    // and the bundled families are pinned here: a woff2 that 404s falls back silently to a
    // system face, which would leave every unit test green.
    // Under six parallel workers the fonts are still decoding when the rail first paints, so the
    // measurement waits for the session name and for the font set instead of sampling the gap.
    await manager.waitForSelector('.pick-strip h1', { timeout: 20_000 });
    await manager.evaluate(() => document.fonts.ready);
    await manager
      .waitForFunction(() => document.fonts.check('16px "Barlow Condensed"'), null, { timeout: 10_000 })
      .catch(() => undefined);
    const shell = await manager.evaluate(() => {
      const rail = getComputedStyle(document.querySelector('.session-rail')!);
      const title = document.querySelector('.pick-strip h1');
      const icon = getComputedStyle(document.querySelector('.icon-btn')!);
      return {
        rail: rail.backgroundColor,
        titleFont: title ? getComputedStyle(title).fontFamily : '',
        iconRadius: icon.borderRadius,
        // `check` is the question that matters: is the family actually available, not merely
        // declared. A 404 on the woff2 still leaves the @font-face rule in the sheet.
        hasDisplayFont: document.fonts.check('16px "Barlow Condensed"'),
        hasUiFont: document.fonts.check('16px "Archivo"'),
      };
    });
    expect(shell.rail, 'the rail must be the kraft board').toBe('rgb(201, 169, 122)');
    expect(shell.titleFont).toContain('Barlow Condensed');
    expect(shell.iconRadius, 'the world is square').toBe('0px');
    expect(shell.hasDisplayFont, 'the bundled display face did not load').toBe(true);
    expect(shell.hasUiFont, 'the bundled ui face did not load').toBe(true);

    // --- 520px: the old layout overflowed by ~100px here too ----------------------------
    await manager.setViewportSize({ width: 520, height: 800 });
    const at520 = await overflow(manager);
    expect(at520.scroll).toBeLessThanOrEqual(at520.client + 1);
    // Off-screen, and out of the tab order, not merely invisible.
    expect(await railBox(manager)).toMatchObject({ visibility: 'hidden' });
    await expect(manager.locator('.rail-toggle')).toBeVisible();

    // --- 400px: the width that actually broke ------------------------------------------
    await manager.setViewportSize({ width: 400, height: 800 });
    const at400 = await overflow(manager);
    expect(
      at400.scroll,
      `the page must not scroll sideways at 400px: ${JSON.stringify(at400)}`,
    ).toBeLessThanOrEqual(at400.client + 1);
    expect((await railBox(manager)).visibility).toBe('hidden');

    // The toggle brings the list in over the content, at full rail width and on screen.
    await manager.locator('.rail-toggle').click();
    await expect(manager.locator('.session-rail')).toBeVisible();
    expect(await railBox(manager)).toMatchObject({ x: 0, width: 264, visibility: 'visible' });
    await expect(manager.locator('.rail-scrim')).toBeVisible();

    // Escape puts it away again.
    await manager.keyboard.press('Escape');
    expect((await railBox(manager)).visibility).toBe('hidden');

    // Choosing a session closes the drawer, so the list the user asked for is not covered.
    await manager.locator('.rail-toggle').click();
    await manager.locator('.session-rail li button.rail-select', { hasText: 'Rail two' }).click();
    expect((await railBox(manager)).visibility).toBe('hidden');
    await expect(manager.locator('.rail-scrim')).toHaveCount(0);
    // Still no sideways scroll with the rail's width given back to the content.
    const afterSelect = await overflow(manager);
    expect(afterSelect.scroll).toBeLessThanOrEqual(afterSelect.client + 1);

    // Back to wide: the rail is a column again and the toggle is gone.
    await manager.setViewportSize({ width: 1280, height: 800 });
    expect(await railBox(manager)).toMatchObject({ x: 0, width: 264, visibility: 'visible' });
    await expect(manager.locator('.rail-toggle')).toBeHidden();
    await expect(manager.locator('.rail-scrim')).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

/**
 * A wide window is where this layout fell apart in the other direction: at 1280px the tab title
 * measured 781px wide, so a single line of text ran the full width of the window and the right
 * third of every row was empty. The search field was already capped at 420px, so the page also
 * contradicted itself - a narrow control sitting above an unbounded list.
 *
 * The fix was the row, not a cap on the column. The url is pushed to the right end, so the row
 * reads title...url with two anchored ends instead of a title followed by a gap and then nothing.
 * The actions keep their space at all times (they only lose their opacity), so the url sits to the
 * left of them.
 *
 * The column was capped at 864px as well, and that turned out to be the wrong half of the fix: on
 * a 1920px screen it left the group bars 832px wide inside 1684px of space, which reads as a
 * broken layout rather than as a comfortable measure. So there is no cap, and the first assertion
 * below exists to stop one coming back - the long title is handled by the ellipsis, not by
 * shrinking the column.
 */
test('a group bar uses the width it is given, and a tab row is anchored at both ends', async () => {
  test.setTimeout(180_000);

  const uid = Date.now();
  const email = `measure_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) });
  const token = (reg.body as { accessToken: string }).accessToken;
  const auth = { Authorization: `Bearer ${token}` };
  const created = await api('/sessions', { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Measure' }) });
  expect(created.status).toBe(201);
  const sid = (created.body as { id: string }).id;
  const grouped = await api(`/sessions/${sid}/groups`, { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Backend' }) });
  const gid = (grouped.body as { id: string }).id;
  for (const [title, url] of [
    ['A tab title long enough to need the whole measure', 'https://example.com/a/fairly/long/path'],
    ['Second', 'https://example.com/b'],
  ]) {
    const tab = await api(`/groups/${gid}/tabs`, { method: 'POST', headers: auth, body: JSON.stringify({ title, url }) });
    expect(tab.status).toBe(201);
  }

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-measure-'));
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
    await manager.locator('.group-title').first().click();
    await manager.waitForSelector('.tab-row', { timeout: 10_000 });
    await manager.waitForTimeout(400);

    const box = (sel: string) =>
      manager.evaluate((s) => {
        const r = document.querySelector(s)!.getBoundingClientRect();
        return { x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width) };
      }, sel);

    // No cap on the column: the group bar has to use the width the window hands it, otherwise a
    // wide screen shows a bar that stops halfway across. 1280 - 236 (rail) - 32 (padding) = 1012
    // for the column and 980 for the bar inside it, so anything under 950 means a cap came back.
    // Both boxes are measured border-box, so the bar is the column minus its 16px padding twice.
    const detail = await box('.session-detail');
    const group = await box('.group-row');
    expect(detail.w, 'the detail column is capped again').toBeGreaterThan(950);
    expect(group.w, 'the group bar is not full width').toBeGreaterThan(950);
    // It still has to line up with the content above it, not centred into the void. Both boxes
    // carry the same 16px padding, so the comparison is between the group row's edge (the first
    // thing actually drawn) and the search field's edge.
    const search = await box('.topbar .search');
    expect(group.x).toBe(search.x);

    // The two ends: the url is not hugging the title, it is sitting at the right of the row.
    // The rows come back from the backend without an ORDER BY, so "the first" tab-row is whatever
    // Postgres happened to return, and twice the flake in this round was the spec measuring a row
    // it did not mean to. Every row measurement below is scoped to the long-title row itself, which
    // is the row the column-cap prohibition is actually about.
    const longRow = manager.locator('.tab-row').filter({ hasText: 'long enough to need the whole measure' });
    const boxLoc = (loc: ReturnType<typeof manager.locator>) =>
      loc.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width) };
      });
    const row = await boxLoc(longRow);
    const title = await boxLoc(longRow.locator('.tab-title'));
    const url = await boxLoc(longRow.locator('.url'));
    const gap = url.x - title.right;
    expect(
      gap,
      `the url sits ${gap}px from the title, so the row is still one left-anchored line: ${JSON.stringify({ row, title, url })}`,
    ).toBeGreaterThan(40);
    // And it is anchored to the right, not floating in the middle of the row.
    expect(url.right).toBeGreaterThan(row.right - 320);

    // The narrow window still has to work: the title must not be squeezed to nothing by the url.
    await manager.setViewportSize({ width: 400, height: 800 });
    await manager.waitForTimeout(300);
    const narrow = await longRow.evaluate((rowEl) => {
      const r = rowEl.querySelector<HTMLElement>('.tab-title')!.getBoundingClientRect();
      const de = document.documentElement;
      return { title: Math.round(r.width), scroll: de.scrollWidth, client: de.clientWidth };
    });
    expect(narrow.title, 'the title is unusable in a narrow window').toBeGreaterThan(80);
    expect(narrow.scroll, 'the measure must not reintroduce sideways scroll').toBeLessThanOrEqual(narrow.client + 1);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

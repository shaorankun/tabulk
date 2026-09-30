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
    expect(await railBox(manager)).toMatchObject({ x: 0, width: 236, visibility: 'visible' });
    await expect(manager.locator('.rail-toggle')).toBeHidden();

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
    expect(await railBox(manager)).toMatchObject({ x: 0, width: 236, visibility: 'visible' });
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
    expect(await railBox(manager)).toMatchObject({ x: 0, width: 236, visibility: 'visible' });
    await expect(manager.locator('.rail-toggle')).toBeHidden();
    await expect(manager.locator('.rail-scrim')).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync } from 'fs';
import { loadSession } from './support';
import { translate } from '../src/shared/i18n/translate';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API = 'http://localhost:3000';

async function api(p: string, init?: RequestInit) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers ?? {}) };
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body };
}

/**
 * The P4 chain in one real browser against the real backend. Two real sessions are seeded
 * through the sync endpoint - the active one (two tabs) and a second one the user is not
 * looking at (one tab). The spec then proves, in order:
 *  1. the default scope searches only the active session (no cross-session result);
 *  2. toggling to All sessions surfaces the other session's tab, with its session-name chip;
 *  3. the 24h range hides a tab that was last accessed 40 days ago but keeps a recent one;
 *  4. clicking the cross-session result switches the active session and reveals (scrolls+flashes) the row.
 * No result is planted in storage or mocked in the browser: the sequence only passes if the
 * real service worker, real backend and real pgvector search agree.
 *
 * Seeding note: GET /sessions orders by updatedAt desc, nothing writes session.updatedAt
 * after creation (sync does not touch it), and the manager makes sessions[0] active - so
 * creation order decides: "Research notes" is created FIRST and "Main" LAST, making Main the
 * active one. The h1 assertion below pins that before the first search, so a backend
 * ordering change fails loudly here instead of somewhere further down.
 */
test('cross-session search: scope switch, time filter, and switch-then-reveal', async () => {
  test.setTimeout(180_000);

  const uid = Date.now();
  const email = `search_up_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };

  const sessB = await api('/sessions', { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Research notes' }) });
  expect(sessB.status).toBe(201);
  const sidB = (sessB.body as { id: string }).id;

  const sessA = await api('/sessions', { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Main' }) });
  expect(sessA.status).toBe(201);
  const sidA = (sessA.body as { id: string }).id;

  const nowIso = new Date().toISOString();
  const fortyDaysAgo = new Date(Date.now() - 40 * 86_400_000).toISOString();
  const syncB = await api(`/sessions/${sidB}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      tabs: [{ title: 'Cornerstone research', url: 'https://research.example.com/cornerstone', lastAccessedAt: nowIso }],
    }),
  });
  expect(syncB.status).toBe(200);
  const syncA = await api(`/sessions/${sidA}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      tabs: [
        { title: 'Recent article', url: 'https://example.com/recent-article', lastAccessedAt: nowIso },
        { title: 'Aged article', url: 'https://example.com/aged-article', lastAccessedAt: fortyDaysAgo },
      ],
    }),
  });
  expect(syncA.status).toBe(200);

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-search-'));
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

    // Load the active session (Main) for real so its rows are the live ones in this window:
    // the cross-session reveal in step 4 then has a bound window to leave, which is the
    // W2/W17 swap - the dormant session opens the LoadDialog and the load runs first.
    await loadSession(popup, sidA, 'merge');

    const manager = await context.newPage();
    const pageErrors: string[] = [];
    manager.on('pageerror', (e) => pageErrors.push(e.message));
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });
    // Pin the active session before anything else: the whole spec reads from it.
    await expect(manager.locator('h1')).toHaveText('Main', { timeout: 15_000 });

    const search = manager.locator('.search-bar input');

    // 1. Default scope: the current session only. "article" exists only in session A, so the
    // other session's tab must never appear in the results. 30s, not 15s: the first search of
    // a cold ai-service embeds the query with a model that may still be loading, which made
    // the very first run of this spec miss a 15s window.
    await search.fill('article');
    await manager.locator('.search-results').waitFor({ timeout: 30_000 });
    await expect(manager.locator('.search-results li', { hasText: 'Recent article' })).toBeVisible();
    await expect(manager.locator('.search-results li', { hasText: 'Cornerstone research' })).toHaveCount(0);

    // 2. Switch to All sessions (debounced re-search), then the other session appears with
    // its session-name chip.
    await manager.getByRole('button', { name: 'Tất cả phiên' }).click();
    await search.fill('cornerstone');
    const hit = manager.locator('.search-results li', { hasText: 'Cornerstone research' });
    await expect(hit).toBeVisible({ timeout: 15_000 });
    await expect(hit.locator('.search-session')).toContainText('Research notes');

    // 3. The 24h range hides the 40-day-old tab and keeps the recent one (scope stays All).
    await manager.getByRole('combobox', { name: 'Lọc theo thời gian' }).selectOption('24h');
    await search.fill('article');
    await manager.locator('.search-results').waitFor({ timeout: 15_000 });
    await expect(manager.locator('.search-results li', { hasText: 'Recent article' })).toBeVisible();
    await expect(manager.locator('.search-results li', { hasText: 'Aged article' })).toHaveCount(0);

    // 4. Back to Any time, search the other session's tab and click its title button: the
    // active session switches and the row is revealed. The other session is dormant (only Main
    // is loaded here), so W17 makes this a two-step: the click opens the load dialog and the
    // reveal is armed until the load confirms. The flash class only lives 1500 ms (GroupRow
    // clears it), so existence and flash are one poll - a visible-then-flash pair can lose the
    // race against that timer.
    await manager.getByRole('combobox', { name: 'Lọc theo thời gian' }).selectOption('none');
    await search.fill('cornerstone');
    await expect(manager.locator('.search-results li', { hasText: 'Cornerstone research' })).toBeVisible({ timeout: 15_000 });
    await manager.locator('.search-results li', { hasText: 'Cornerstone research' }).locator('.search-title').click();
    await expect(manager.getByRole('dialog')).toBeVisible({ timeout: 10_000 });
    // Scoped to the dialog and exact: the Vietnamese confirm label is a substring of the rail's
    // load-hint labels, so an unscoped name match resolves to four buttons.
    await manager
      .getByRole('dialog')
      .getByRole('button', { name: translate('vi', 'load.confirm'), exact: true })
      .click();

    const row = manager.locator('[data-tab-id]', { hasText: 'Cornerstone research' });
    await expect(row).toHaveClass(/flash/, { timeout: 15_000 });
    await expect(row).toBeVisible();

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

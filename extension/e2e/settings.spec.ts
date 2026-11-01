import { test, expect, chromium, type BrowserContext } from '@playwright/test';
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
 * Regression test for a settings panel that shipped broken.
 *
 * The panel's selects are controlled, so they are driven by whatever GET_STATE returns. When
 * the background handler threw, the value never changed and every dropdown snapped straight
 * back to its old value - with no message, because the panel swallowed the rejection. The
 * unit test only asserted that a message was *sent*, which a rejected message also satisfies,
 * so the suite was green while the feature was dead in the browser.
 *
 * This test exists because only a real extension can see it. The handler used a runtime
 * dynamic import, which a service worker forbids, and `chrome.storage.onChanged` never fired.
 * Assert the round trip: the value the user picks is the value the UI keeps AND the value in
 * storage - not merely that a message left the page.
 *
 * The language switch is asserted end to end too, because that is the setting whose visible
 * effect the user wanted to see: it has to survive the same round trip and repaint the UI.
 */
test('a chosen setting sticks, and switching to English repaints the UI (not just the request)', async () => {
  test.setTimeout(180_000);

  const uid = Date.now();
  const email = `settings_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) });
  const token = (reg.body as { accessToken: string }).accessToken;
  const auth = { Authorization: `Bearer ${token}` };
  // The manager renders EmptyState with no session, so the panel would never be reachable.
  const sess = await api('/sessions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Settings spec' }),
  });
  expect(sess.status).toBe(201);

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-settings-'));
  const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: false,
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
    const pageErrors: string[] = [];
    manager.on('pageerror', (e) => pageErrors.push(e.message));
    manager.on('console', (m) => {
      if (m.type() === 'error') pageErrors.push(m.text());
    });
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });

    // Open settings by the gear's accessible name, not by index: the topbar meta grew a
    // maintenance wrench (P3) before the gear, so a positional selector broke once already.
    // `exact` because the session is literally named "Settings spec" and substring matching
    // would offer its rail buttons too.
    await manager.getByRole('button', { name: 'Settings', exact: true }).click();
    await manager.waitForSelector('.settings-panel', { timeout: 5_000 });

    const readStored = () =>
      manager.evaluate(async () =>
        (await chrome.storage.sync.get('settings')).settings as Record<string, unknown>,
      );
    // The Settings title is owned by the modal header, not by the form.
    const title = manager.locator('.modal .modal-title');
    const selects = manager.locator('.settings-panel select');

    // The two boolean options must read as "tick beside its own text": the panel's other labels
    // are columns (heading above control), and a checkbox inheriting that column landed in an
    // empty cell. jsdom cannot lay anything out, so the row alignment is measured here.
    const toggleRows = await manager.locator('.settings-panel label.toggle').evaluateAll((labels) =>
      labels.map((label) => {
        const box = label.querySelector('input')!.getBoundingClientRect();
        const text = label.querySelector('span')!.getBoundingClientRect();
        return {
          centreDy: Math.abs(box.top + box.height / 2 - (text.top + text.height / 2)),
          gap: text.left - box.right,
        };
      }),
    );
    expect(toggleRows).toHaveLength(2);
    for (const row of toggleRows) {
      expect(row.centreDy, 'the checkbox and its text must sit on one line').toBeLessThanOrEqual(2);
      expect(row.gap, 'the checkbox must be beside its text').toBeGreaterThanOrEqual(0);
      expect(row.gap).toBeLessThanOrEqual(24);
    }

    // Pin the select order, so a reorder fails loudly here instead of silently asserting the
    // wrong field. 0 captureMode, 1 restoreStyle, 2 theme, 3 language, 4 stale threshold.
    expect(selects).toHaveCount(5);
    await expect(selects.nth(0)).toHaveAttribute('aria-label', /capture|ch/i);
    await expect(selects.nth(3)).toHaveAttribute('aria-label', /ngôn ngữ|language/i);
    await expect(selects.nth(4)).toHaveAttribute('aria-label', /ngưỡng|stale/i);

    // Vietnamese is the default locale.
    await expect(title).toHaveText('Cài đặt');

    // Change a value in the UI, not via sendMessage, and require that it STAYS changed.
    await selects.nth(0).selectOption('manual');
    await expect(selects.nth(0)).toHaveValue('manual');
    await expect.poll(async () => (await readStored()).captureMode).toBe('manual');

    // And the language, which must repaint the subtree through I18nProvider.
    await selects.nth(3).selectOption('en');
    await expect(title).toHaveText('Settings');
    await expect.poll(async () => (await readStored()).lang).toBe('en');

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

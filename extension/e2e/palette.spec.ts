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
 * Ctrl+P only exists in a real browser. jsdom can assert that a keydown handler ran and that the
 * matcher folds, but neither is what a user depends on: the chord has to reach a document
 * listener on an extension page (a manager tab is not focused the way a web app is), the palette
 * has to survive the real Modal's focus move, and a command that hands focus to the topbar search
 * has to keep it.
 *
 * One launch covers all three, because the sequence is a single focus story: Ctrl K focuses the
 * search, Ctrl P takes that focus, Escape gives it back, and a command that moves focus elsewhere
 * keeps it there. Splitting it across two launches would duplicate the whole harness to prove
 * less - the second test would start from body focus, where the restore bug is invisible.
 */
test('Ctrl+P opens the palette, a folded query finds the command, and focus moves where the command says', async () => {
  test.setTimeout(180_000);

  const uid = Date.now();
  const email = `palette_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) });
  const token = (reg.body as { accessToken: string }).accessToken;
  const auth = { Authorization: `Bearer ${token}` };
  const created = await api('/sessions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Main' }),
  });
  expect(created.status).toBe(201);

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-palette-'));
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
    const pageErrors: string[] = [];
    manager.on('pageerror', (e) => pageErrors.push(e.message));
    manager.on('console', (m) => {
      if (m.type() === 'error') pageErrors.push(m.text());
    });
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.session-rail', { timeout: 20_000 });

    // The chord P1 added did not take the chord that was already there.
    await manager.keyboard.press('Control+K');
    await expect(manager.locator('.topbar .search input')).toBeFocused();

    // Nothing before the chord: the palette is not in the page at all until Ctrl+P.
    expect(await manager.locator('.palette-input').count()).toBe(0);

    // The palette claims the input from the Modal that just focused its own panel.
    // `.palette-input`, not getByRole('combobox'): P4's time-filter <select> is a combobox too,
    // so the bare role is ambiguous now (same repair App.test.tsx needed).
    await manager.keyboard.press('Control+P');
    await expect(manager.locator('.palette-input')).toBeFocused();
    // Scoped to the palette's own list: P4's time-filter <select> contributes four <option>s of
    // its own, so the bare role('option') counts them too (same trap as the combobox above).
    expect(
      await manager.locator('.palette-list [role="option"]').count(),
      'an empty query lists every action but the destructive one',
    ).toBeGreaterThan(5);

    // Escape closes it and hands the focus back to wherever the chord was opened from.
    await manager.keyboard.press('Escape');
    await expect(manager.locator('.palette-input')).toHaveCount(0);
    await expect(manager.locator('.topbar .search input')).toBeFocused();

    // The interesting half. Focus is parked on a rail row first, so "the Modal gave the focus
    // back" and "the command moved the focus" cannot both be true: with an unconditional restore
    // the focus would land back on this row and the assertion below would fail.
    await manager.locator('.session-rail li button.rail-select').first().click();
    await manager.keyboard.press('Control+P');
    await expect(manager.locator('.palette-input')).toBeFocused();
    // Typed with no diacritics at all, and it still has to reach the accented catalog copy.
    await manager.locator('.palette-input').fill('tim trong phien');
    await expect(manager.locator('.palette-list [role="option"]')).toHaveCount(1);
    await manager.keyboard.press('Enter');
    await expect(manager.locator('.palette-input')).toHaveCount(0);
    await expect(manager.locator('.topbar .search input')).toBeFocused();

    // The same folding, on the command whose label is deliberately English in every locale and
    // is therefore only findable through its keyword. One row, and it is that command.
    await manager.locator('.session-rail li button.rail-select').first().click();
    await manager.keyboard.press('Control+P');
    await manager.locator('.palette-input').fill('cai dat');
    await expect(manager.locator('.palette-list [role="option"]')).toHaveCount(1);
    await expect(manager.locator('.palette-list [role="option"]').first()).toHaveText('Settings');
    await manager.keyboard.press('Enter');
    // Exactly one dialog: the palette unmounted instead of stacking behind the settings one.
    await expect(manager.locator('.modal-title')).toHaveCount(1);
    await expect(manager.locator('.modal-title')).toHaveText('Cài đặt');

    // And the chord is reusable from a clean document.
    await manager.keyboard.press('Escape');
    await expect(manager.locator('.modal')).toHaveCount(0);
    await manager.keyboard.press('Control+P');
    await expect(manager.locator('.palette-input')).toBeVisible();

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});
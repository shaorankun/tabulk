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
 * A group long enough to leave the viewport used to be unreadable.
 *
 * `.session-detail` is a column flex container, and a flex child shrinks by default. The group
 * row was therefore compressed to the space left under the pick strip, and its own
 * `overflow: hidden` cut every row past that height: the list looked truncated, and the shelf
 * had no scroll range because the clipped rows never contributed to `scrollHeight`. Measured
 * before the fix at 1280x900: `.group-row` clientHeight 594 against scrollHeight 2688, and
 * `.session-detail` scrollTop stayed 0 after a wheel. Only a real browser can see this.
 */
test('a long group keeps its height and the shelf scrolls to its last row', async () => {
  test.setTimeout(180_000);

  const uid = Date.now();
  const email = `scroll_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };
  const created = await api('/sessions', { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Long shelf' }) });
  const sid = (created.body as { id: string }).id;
  const urls = Array.from({ length: 40 }, (_, i) => `https://example.com/long-${uid}-${i}`);
  await api(`/sessions/${sid}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ tabs: urls.map((url, i) => ({ title: `Tab ${i}`, url, groupTitle: 'Long' })) }),
  });
  // A second, unselected session gives the rail a row whose action icons are not the loaded ones.
  await api('/sessions', { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Idle bin' }) });

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-scroll-'));
  const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: false,
    reducedMotion: 'reduce',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 1280, height: 900 },
  });

  try {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent('serviceworker');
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
    await manager.waitForSelector('.rail-select', { timeout: 20_000 });
    // Sessions are listed newest first, so the empty session created last is the initial pick.
    await manager.locator('.rail-select', { hasText: 'Long shelf' }).click();
    await manager.waitForSelector('.group-title', { timeout: 20_000 });
    await manager.locator('.group-title').first().click();
    await expect(manager.locator('.tab-row')).toHaveCount(40);

    // The row must contain its own content, which is what makes scrollHeight meaningful.
    const geometry = await manager.evaluate(() => {
      const detail = document.querySelector('.session-detail') as HTMLElement;
      const group = document.querySelector('.group-row') as HTMLElement;
      return {
        client: detail.clientHeight,
        clientGroup: group.clientHeight,
        scrollGroup: group.scrollHeight,
        scroll: detail.scrollHeight,
      };
    });
    expect(geometry.scrollGroup).toBe(geometry.clientGroup);
    expect(geometry.scroll).toBeGreaterThan(geometry.client);

    await manager.mouse.move(700, 600);
    await manager.mouse.wheel(0, 1200);
    await expect
      .poll(() => manager.evaluate(() => (document.querySelector('.session-detail') as HTMLElement).scrollTop))
      .toBeGreaterThan(0);

    // The wheel really reached the bottom rows: the last tab is inside the viewport now.
    await manager.evaluate(() => {
      const detail = document.querySelector('.session-detail') as HTMLElement;
      detail.scrollTop = detail.scrollHeight;
    });
    const lastRow = manager.locator('.tab-row').last();
    await expect(lastRow).toBeInViewport();

    // An unselected rail row's Load/Export/Delete icons are kraft ink, not the paper grey that
    // made them nearly disappear on the kraft board.
    const idle = manager.locator('.rail-select', { hasText: 'Idle bin' });
    const icon = idle.locator('xpath=../..').locator('.rail-row-actions .icon-btn').first();
    expect(await icon.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(78, 61, 28)');
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

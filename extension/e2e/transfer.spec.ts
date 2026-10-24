import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'fs';
import { translate } from '../src/shared/i18n/translate';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API = 'http://localhost:3000';

async function api(p: string, init?: RequestInit) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers ?? {}) };
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body };
}

test('a session exports to a file and imports back with its structure', async () => {
  test.setTimeout(240_000);
  const uid = Date.now();
  const email = `transfer_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };
  const sess = await api('/sessions', {
    method: 'POST', headers: auth, body: JSON.stringify({ name: 'Transfer' }),
  });
  const sid = (sess.body as { id: string }).id;
  await api(`/sessions/${sid}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      tabs: [
        { title: 'Beta one', url: 'https://example.com/tr-b1', groupTitle: 'Beta' },
        { title: 'Alpha one', url: 'https://example.com/tr-a1', groupTitle: 'Alpha' },
        { title: 'Alpha two', url: 'https://example.com/tr-a2', groupTitle: 'Alpha' },
      ],
    }),
  });

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-transfer-'));
  const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: false,
    reducedMotion: 'reduce',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 1280, height: 900 },
    acceptDownloads: true,
  });

  try {
    const [sw] = context.serviceWorkers();
    const worker = sw ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }));
    const extId = new URL(worker.url()).host;

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extId}/src/popup/index.html`);
    const login = await popup.evaluate(
      async ({ email, password }) =>
        new Promise<any>((r) =>
          chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, r)),
      { email, password },
    );
    expect(login).toMatchObject({ ok: true });

    const manager = await context.newPage();
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });
    await manager.getByText('Transfer', { exact: true }).first().waitFor();

    // Export the row through the real download pipeline, then read the file back.
    const downloadPromise = manager.waitForEvent('download');
    const row = manager.locator('.session-rail li', { hasText: 'Transfer' });
    // The row actions are display:none until the row is hovered, and Playwright checks
    // visibility before it moves the mouse, so the hover has to be explicit.
    await row.hover();
    await row.getByRole('button', { name: translate('vi', 'session.export') }).click();
    const download = await downloadPromise;
    const exportedPath = await download.path();
    expect(download.suggestedFilename()).toMatch(/^transfer-\d{4}-\d{2}-\d{2}\.json$/);
    const doc = JSON.parse(readFileSync(exportedPath!, 'utf8'));
    expect(doc.session).toEqual({ name: 'Transfer' });
    expect(doc.groups.map((g: any) => g.name)).toEqual(['Beta', 'Alpha']);
    expect(doc.groups[1].tabs.map((t: any) => t.title)).toEqual(['Alpha one', 'Alpha two']);

    // Hand-edit: rename and put Alpha first, keeping the tab order.
    doc.session.name = 'Transfer copy';
    doc.groups.reverse();
    const edited = path.join(profileDir, 'edited.json');
    writeFileSync(edited, JSON.stringify(doc), 'utf8');

    await manager.setInputFiles('.import-input', edited);
    await expect(manager.getByText(translate('vi', 'import.done', { tabs: 3 }))).toBeVisible();
    await manager.locator('.session-rail li', { hasText: 'Transfer copy' }).first().click();
    const groupTitles = manager.locator('.group-title .name');
    await expect(groupTitles).toHaveText(['Alpha', 'Beta']);
    await manager.locator('.group-title').first().click();
    await expect(manager.locator('.tab-row .tab-title')).toHaveText(['Alpha one', 'Alpha two']);

    // A file that is not ours adds nothing and says so.
    const rowsBefore = await manager.locator('.session-rail li').count();
    await manager.setInputFiles('.import-input', {
      name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"nope"}'),
    });
    await expect(manager.getByText(translate('vi', 'error.invalidExport'))).toBeVisible();
    expect(await manager.locator('.session-rail li').count()).toBe(rowsBefore);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

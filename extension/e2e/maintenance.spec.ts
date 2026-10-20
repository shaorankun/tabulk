import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync } from 'fs';
import { seedBinding } from './support';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API = 'http://localhost:3000';

async function api(p: string, init?: RequestInit) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers ?? {}) };
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body };
}

/**
 * The whole P3 chain in one real browser, against the real backend.
 *
 * jsdom can prove the panel renders a report it is handed; it cannot prove that opening the
 * manager makes the service worker actually build that report from backend data. So this test
 * seeds three real tabs through the sync endpoint - two that normalise to the same URL, one last
 * touched 60 days ago - and lets the ordinary GET_SESSION the manager fires on mount run the
 * sweep. Nothing here plants a report in storage: the assertion below only passes if the real
 * sweep wrote one.
 *
 * Then the action chain a user would click: "remove all duplicates" must delete the real tab
 * through TAB_DELETE, bounce off sessionTouchedAt, refetch the session and come back with a
 * report that no longer has a cluster. Finally the live path - a storage update while the modal
 * is open repaints the panel without a reopen.
 *
 * The assertions deliberately avoid Vietnamese literals: titles and URLs are ASCII and the date
 * is matched as a shape. The wrench is the one exception - it is clicked by its default-locale
 * name, which carries no English gloss since decisions.md L1.
 */
test('the maintenance panel: real sweep on open, real duplicate removal, live storage repaint', async () => {
  test.setTimeout(180_000);

  const uid = Date.now();
  const email = `maint_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };
  const sess = await api('/sessions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Maintenance spec' }),
  });
  expect(sess.status).toBe(201);
  const sid = (sess.body as { id: string }).id;

  const nowIso = new Date().toISOString();
  const sevenDaysAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const sixtyDaysAgo = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const sync = await api(`/sessions/${sid}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      tabs: [
        // Same normalised URL, different raw strings, so the merge keeps both: the sweep is
        // what has to notice they are duplicates.
        { title: 'Duplicate keep', url: 'https://youtube.com/watch?v=x', lastAccessedAt: nowIso },
        {
          title: 'Duplicate copy',
          url: 'https://youtube.com/watch?v=x&utm_source=mail',
          lastAccessedAt: sevenDaysAgo,
        },
        { title: 'Old article', url: 'https://example.com/old-article', lastAccessedAt: sixtyDaysAgo },
      ],
    }),
  });
  expect(sync.status).toBe(200);

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-maint-'));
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

    // Seed the binding directly instead of loading the session: a real load would close the
    // window's other pages and open the fixture URLs, which changes what the live sweep sees.
    // The subject here is the sweep the mount-time GET_SESSION runs for the bound window.
    await seedBinding(popup, sid);

    const manager = await context.newPage();
    const pageErrors: string[] = [];
    manager.on('pageerror', (e) => pageErrors.push(e.message));
    manager.on('console', (m) => {
      if (m.type() === 'error') pageErrors.push(m.text());
    });
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });

    // The sweep runs inside the GET_SESSION the manager fires on mount, before it even answers -
    // so a report must exist by the time the page is interactive. Poll anyway: this is the
    // assertion that distinguishes "the chain ran" from "the panel renders what it is handed".
    await expect
      .poll(
        async () =>
          manager.evaluate(async (sessionId) => {
            const map = (await chrome.storage.local.get('maintenanceBySession')).maintenanceBySession as
              | Record<string, { duplicates?: unknown[]; staleTabs?: unknown[] }>
              | undefined;
            const r = map?.[sessionId];
            return Array.isArray(r?.duplicates) && Array.isArray(r?.staleTabs);
          }, sid),
        { timeout: 20_000 },
      )
      .toBe(true);

    // The wrench's accessible name is the catalog's default-locale maintenance title.
    await manager.getByRole('button', { name: /bảo trì/i }).click();
    const panel = manager.locator('.maintenance-panel');
    await expect(panel).toBeVisible({ timeout: 10_000 });

    // Real content from the real sweep: the cluster under its normalised URL, both titles, and
    // the stale row with a date that is a date.
    await expect(manager.locator('.maintenance-cluster-url')).toHaveText('https://youtube.com/watch?v=x');
    await expect(manager.locator('.maintenance-tab--keep .maintenance-tab-title')).toHaveText('Duplicate keep');
    await expect(manager.locator('.maintenance-tab--dup .maintenance-tab-title')).toHaveText('Duplicate copy');
    await expect(manager.locator('.maintenance-badge')).toBeVisible();
    await expect(manager.locator('.maintenance-tab--stale .maintenance-tab-title')).toHaveText('Old article');
    await expect(manager.locator('.maintenance-tab-date')).toHaveText(/\d{4}-\d{2}-\d{2}/);

    // Remove every duplicate for real: TAB_DELETE on the backend row, then the touched-session
    // listener refetches and the sweep runs again. The cluster must disappear from the still-open
    // modal; the stale row has not been touched and must stay.
    await manager.locator('.maintenance-section').first().locator('.maintenance-section-head button').click();
    await expect(manager.locator('.maintenance-cluster')).toHaveCount(0, { timeout: 20_000 });
    await expect(manager.locator('.maintenance-tab--stale .maintenance-tab-title')).toHaveText('Old article');

    // The live path: a report written while the modal is open repaints it in place.
    await worker.evaluate((sessionId) => {
      chrome.storage.local.set({
        maintenanceBySession: {
          [sessionId]: { duplicates: [], staleTabs: [], staleThresholdDays: 30, generatedAt: Date.now() },
        },
      });
    }, sid);
    await expect(manager.locator('.maintenance-empty')).toHaveCount(2, { timeout: 10_000 });
    await expect(manager.locator('.maintenance-cluster')).toHaveCount(0);
    await expect(panel).toBeVisible();

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

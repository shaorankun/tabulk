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
 * The live half of the maintenance round in one real browser, against the real backend.
 *
 * Two backend rows are seeded through the sync endpoint - one last touched 60 days ago
 * (the auto-archive candidate, also opened as a real tab) and one that is never opened
 * (a ghost: it must stay in the stale list, because only a row with an ungrouped live copy
 * may be archived). Then three real tabs: two on one URL (live duplicates) and one on the
 * stale row's URL.
 *
 * The assertions deliberately avoid Vietnamese literals: the group title 'Archived', the
 * URLs and the tab titles are ASCII, and the panel is located by class. The wrench is the
 * one exception - it is clicked by its default-locale name (decoded here as a regexp).
 */
test('live duplicates close for real and a stale ungrouped tab lands in the Archived group', async () => {
  test.setTimeout(240_000);

  const uid = Date.now();
  const email = `arch_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };
  const sess = await api('/sessions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Archive spec' }),
  });
  expect(sess.status).toBe(201);
  const sid = (sess.body as { id: string }).id;

  const sixtyDaysAgo = new Date(Date.now() - 60 * 86_400_000).toISOString();
  // example.com like restore.spec's FIXTURE: the backend's sync DTO is @IsUrl() with
  // class-validator's default require_tld, so the plan's http://localhost:3000/... rows
  // were rejected with 400 ("tabs.0.url must be a URL address") before any browser opened.
  const staleUrl = 'https://example.com/arch-stale-live';
  const ghostUrl = 'https://example.com/arch-ghost-row';
  const dupUrl = 'https://example.com/arch-dup-live';
  const sync = await api(`/sessions/${sid}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      tabs: [
        { title: 'Stale live row', url: staleUrl, lastAccessedAt: sixtyDaysAgo },
        { title: 'Ghost row', url: ghostUrl, lastAccessedAt: sixtyDaysAgo },
      ],
    }),
  });
  expect(sync.status).toBe(200);

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-arch-'));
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

    // Seed the binding directly: a real load would open the stale row's URL (that is fine) but
    // would also save or close the window's other pages, changing which live copies the sweep
    // sees. The subject here is the sweep, not the load.
    await seedBinding(popup, sid);

    // Three real tabs: a duplicate pair and the stale row's live copy.
    const dup1 = await context.newPage();
    await dup1.goto(dupUrl);
    const dup2 = await context.newPage();
    await dup2.goto(dupUrl);
    const staleTab = await context.newPage();
    await staleTab.goto(staleUrl);

    const manager = await context.newPage();
    const pageErrors: string[] = [];
    manager.on('pageerror', (e) => pageErrors.push(e.message));
    manager.on('console', (m) => {
      if (m.type() === 'error') pageErrors.push(m.text());
    });
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });

    // The mount-time sweep really archived: a Chrome group titled 'Archived' holds the
    // stale live tab. Poll - the sweep runs inside the mount GET_SESSION.
    await expect
      .poll(
        async () =>
          manager.evaluate(async (url) => {
            const groups = await chrome.tabGroups.query({});
            const g = groups.find((x) => x.title === 'Archived');
            if (!g) return false;
            const inGroup = await chrome.tabs.query({ groupId: g.id });
            return inGroup.some((t) => t.url === url);
          }, staleUrl),
        { timeout: 30_000 },
      )
      .toBe(true);

    // The report the real sweep wrote: ghost row still listed, archived row gone,
    // exactly one live cluster (the duplicate pair - a singleton never clusters).
    // The report the real sweep wrote: ghost row still listed, archived row gone,
    // exactly one live cluster (the duplicate pair - a singleton never clusters).
    await expect
      .poll(
        async () =>
          manager.evaluate(async (sessionId) => {
            const map = (await chrome.storage.local.get('maintenanceBySession')).maintenanceBySession as
              | Record<string, { staleTabs?: { url: string }[]; liveDuplicates?: { url: string }[] }>
              | undefined;
            const r = map?.[sessionId];
            if (!Array.isArray(r?.staleTabs) || !Array.isArray(r?.liveDuplicates)) return false;
            return (
              r.staleTabs.length === 1 &&
              r.staleTabs[0].url.endsWith('/arch-ghost-row') &&
              r.liveDuplicates.length === 1
            );
          }, sid),
        { timeout: 30_000 },
      )
      .toBe(true);

    // Archiving moves, it never closes: the stale tab is still open and grouped.
    expect(
      await manager.evaluate(
        async (url) => (await chrome.tabs.query({ url })).length,
        staleUrl,
      ),
    ).toBe(1);
    await expect
      .poll(
        async () =>
          manager.evaluate(async (url) => {
            const [t] = await chrome.tabs.query({ url });
            return t ? (t.groupId ?? -2) : -2;
          }, staleUrl),
        { timeout: 10_000 },
      )
      .toBeGreaterThan(-1);

    // Open the panel: live block carries the duplicate pair, the stale list only the ghost.
    await manager.getByRole('button', { name: /bảo trì/i }).click();
    const panel = manager.locator('.maintenance-panel');
    await expect(panel).toBeVisible({ timeout: 10_000 });
    await expect(manager.locator('.maintenance-live .maintenance-cluster-url')).toHaveText(dupUrl);
    await expect(manager.locator('.maintenance-tab--stale .maintenance-tab-title')).toHaveText(
      'Ghost row',
    );
    await expect(manager.locator('.maintenance-tab--stale')).toHaveCount(1);

    // Close the extras for real: one copy survives, the block disappears once the
    // touched-session refetch reruns the sweep, the ghost row is untouched.
    await manager.locator('.maintenance-live .maintenance-cluster button').click();
    await expect
      .poll(
        async () =>
          manager.evaluate(
            (url) => chrome.tabs.query({ url }).then((ts) => ts.length),
            dupUrl,
          ),
        { timeout: 20_000 },
      )
      .toBe(1);
    await expect(manager.locator('.maintenance-live')).toHaveCount(0, { timeout: 20_000 });
    await expect(manager.locator('.maintenance-tab--stale')).toHaveCount(1, { timeout: 20_000 });

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

/**
 * The manual half: with auto-archive off the sweep leaves the stale row alone, and the panel's
 * Archive button moves the open tab into the Archived group (W18: archive never deletes the row).
 */
test('the panel Archive button moves an open stale tab into Archived and keeps its row', async () => {
  test.setTimeout(240_000);

  const uid = Date.now();
  const email = `arch_manual_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };
  const sess = await api('/sessions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Manual archive spec' }),
  });
  const sid = (sess.body as { id: string }).id;

  const sixtyDaysAgo = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const staleUrl = 'https://example.com/arch-manual-stale';
  const ghostUrl = 'https://example.com/arch-manual-ghost';
  const sync = await api(`/sessions/${sid}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      tabs: [
        { title: 'Manual stale row', url: staleUrl, lastAccessedAt: sixtyDaysAgo },
        { title: 'Manual ghost row', url: ghostUrl, lastAccessedAt: sixtyDaysAgo },
      ],
    }),
  });
  expect(sync.status).toBe(200);

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-arch-manual-'));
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

    // Off BEFORE the manager mounts: the sweep runs inside its mount-time GET_SESSION.
    const disabled = await popup.evaluate(
      async () =>
        new Promise<any>((r) =>
          chrome.runtime.sendMessage({ type: 'SET_SETTING', key: 'autoArchiveStale', value: false } as any, r),
        ),
    );
    expect(disabled).toMatchObject({ ok: true });
    await seedBinding(popup, sid);

    const staleTab = await context.newPage();
    await staleTab.goto(staleUrl);

    const manager = await context.newPage();
    const pageErrors: string[] = [];
    manager.on('pageerror', (e) => pageErrors.push(e.message));
    manager.on('console', (m) => {
      if (m.type() === 'error') pageErrors.push(m.text());
    });
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });

    await manager.getByRole('button', { name: /bảo trì/i }).click();
    const panel = manager.locator('.maintenance-panel');
    await expect(panel).toBeVisible({ timeout: 10_000 });
    // Both stale rows are listed and nothing was auto-archived.
    await expect(manager.locator('.maintenance-tab--stale')).toHaveCount(2, { timeout: 20_000 });
    expect(await manager.evaluate(() => chrome.tabGroups.query({}))).toEqual(
      expect.not.arrayContaining([expect.objectContaining({ title: 'Archived' })]),
    );

    // The live row archives, the ghost's button is disabled (there is nothing to move).
    const staleRow = manager
      .locator('.maintenance-tab--stale')
      .filter({ hasText: 'Manual stale row' });
    await expect(staleRow.getByRole('button')).toBeEnabled();
    const ghostRow = manager
      .locator('.maintenance-tab--stale')
      .filter({ hasText: 'Manual ghost row' });
    await expect(ghostRow.getByRole('button')).toBeDisabled();

    await staleRow.getByRole('button').click();
    await expect
      .poll(
        async () =>
          manager.evaluate(async (url) => {
            const groups = await chrome.tabGroups.query({});
            const g = groups.find((x) => x.title === 'Archived');
            if (!g) return false;
            const inGroup = await chrome.tabs.query({ groupId: g.id });
            return inGroup.some((t) => t.url === url);
          }, staleUrl),
        { timeout: 30_000 },
      )
      .toBe(true);

    // Moved, not closed - and the row survives the sweep that follows.
    expect(
      await manager.evaluate(
        async (url) => (await chrome.tabs.query({ url })).length,
        staleUrl,
      ),
    ).toBe(1);
    await expect
      .poll(
        async () =>
          manager.evaluate(async (sessionId) => {
            const map = (await chrome.storage.local.get('maintenanceBySession')).maintenanceBySession as
              | Record<string, { staleTabs?: { url: string; live?: boolean }[] }>
              | undefined;
            const rows = map?.[sessionId]?.staleTabs;
            if (!Array.isArray(rows)) return false;
            const row = rows.find((r) => r.url.endsWith('/arch-manual-stale'));
            return Boolean(row) && row?.live !== false && row?.archivable === false && row?.archived === true;
          }, sid),
        { timeout: 30_000 },
      )
      .toBe(true);

    // Already archived: the sweep re-listed the row, but the panel must not offer the action
    // again and a second click must never create a second 'Archived' group.
    await expect(staleRow.getByRole('button')).toBeDisabled();
    await expect
      .poll(
        async () =>
          manager.evaluate(
            async () => (await chrome.tabGroups.query({ title: 'Archived' })).length,
          ),
        { timeout: 10_000 },
      )
      .toBe(1);

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

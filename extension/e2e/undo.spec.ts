import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync } from 'fs';
import { loadSession, seedBinding } from './support';
import { translate } from '../src/shared/i18n/translate';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API = 'http://localhost:3000';

async function api(p: string, init?: RequestInit) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers ?? {}) };
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body };
}

/** Registers a fresh user, creates one session and seeds tabs through the sync endpoint. */
async function seed(
  email: string,
  sessionName: string,
  tabs: { title: string; url: string; lastAccessedAt?: string }[],
) {
  const password = 'password123';
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };
  const sess = await api('/sessions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: sessionName }),
  });
  expect(sess.status).toBe(201);
  const sid = (sess.body as { id: string }).id;
  const nowIso = new Date().toISOString();
  // Real TLD on purpose: the sync DTO is @IsUrl() with class-validator's default require_tld,
  // so a localhost/.local host is rejected with 400 before any browser opens.
  const sync = await api(`/sessions/${sid}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ tabs: tabs.map((t) => ({ ...t, lastAccessedAt: t.lastAccessedAt ?? nowIso })) }),
  });
  expect(sync.status).toBe(200);
  return { email, password, sid };
}

/** Boots a fresh profile with the built extension and logs the popup into the backend. */
async function openManager(email: string, password: string, sessionId: string) {
  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-undo-'));
  const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: false,
    reducedMotion: 'reduce',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 1280, height: 800 },
  });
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

  // The seeded tabs are not open yet, so the load opens them into this window and they become
  // the live rows the UI acts on. Without a binding the live actions answer session-not-loaded.
  await loadSession(popup, sessionId);

  const manager = await context.newPage();
  const pageErrors: string[] = [];
  manager.on('pageerror', (e) => pageErrors.push(e.message));
  await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
  await manager.waitForSelector('.manager', { timeout: 20_000 });
  // Groups render collapsed, so the rows to click only exist after the first accordion is open.
  await manager.waitForSelector('.group-title', { timeout: 20_000 });
  await manager.locator('.group-title').first().click();
  await manager.waitForSelector('.tab-row', { timeout: 20_000 });

  return { context, profileDir, manager, pageErrors };
}

/**
 * The P5 Phase 2 undo round in one real browser against the real backend and the real service
 * worker - no mocks. Two independent paths into `POST /operations/:id/undo` are exercised:
 * the Remove button's success toast action, and the History panel's per-row Undo button.
 *
 * Each test owns a fresh user, so the operation log and the History panel only ever see that
 * test's own action. Both tests seed TWO tabs in one group and remove only one: the group must
 * survive the delete, otherwise the undo restores into a freshly created group that renders
 * collapsed and the "row is back" poll would be racy for the wrong reason.
 *
 * Labels are read from the catalog at runtime (translate) rather than hand-written Vietnamese,
 * so this spec cannot go stale if the default-locale copy changes.
 */
const REMOVE = translate('vi', 'tab.removeAria'); // "Remove tab" in both locales
const HISTORY_OPEN = translate('vi', 'history.openAria'); // default-locale name of the topbar clock button
const UNDO = translate('vi', 'history.undo'); // default-locale label of both Undo affordances
const REDO = translate('vi', 'history.redo'); // default-locale label of the server redo affordance
const MAINTENANCE = translate('vi', 'maintenance.title'); // accessible name of the topbar wrench button
const GROUP_DELETE = translate('vi', 'group.deleteAria'); // "Delete group" in both locales
const GROUP_DELETE_CONFIRM = translate('vi', 'group.deleteConfirmLabel'); // default-locale confirm label
const SESSION_DELETE_CONFIRM = translate('vi', 'common.delete'); // default-locale confirm label

test('removing a tab offers Undo and restores it', async () => {
  test.setTimeout(180_000);

  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const { email, password, sid } = await seed(`undo_toast_${uid}@test.com`, 'Undo toast', [
    { title: 'Undo probe', url: 'https://example.com/undo-toast-probe' },
    { title: 'Undo keeper', url: 'https://example.com/undo-toast-keeper' },
  ]);

  const { context, profileDir, manager, pageErrors } = await openManager(email, password, sid);
  try {
    await expect(manager.locator('h1')).toHaveText('Undo toast', { timeout: 15_000 });

    const probeRow = manager.locator('[data-tab-id]', { hasText: 'Undo probe' });
    await expect(probeRow).toBeVisible({ timeout: 15_000 });

    await probeRow.getByRole('button', { name: REMOVE }).click();
    // Let the delete land (the row leaves) before undoing. Without this the final visibility
    // poll can be satisfied by the pre-delete DOM that has not been refetched away yet, and the
    // test passes even when undo does nothing - exactly the race the mutation check exposed.
    await expect(manager.locator('[data-tab-id]', { hasText: 'Undo probe' })).toHaveCount(0, {
      timeout: 15_000,
    });

    // W18: the row was open in the loaded window, so removing it closes the tab too. Without
    // that, the next auto-capture would re-add the row a sync later.
    const probePages = () => context.pages().filter((p) => p.url().endsWith('/undo-toast-probe'));
    await expect.poll(() => probePages().length, { timeout: 15_000 }).toBe(0);

    // The borrowed operation id turns the success toast into an actionable Undo toast. Waiting
    // for the action button (not just any toast) is the assertion that the borrow worked.
    const toastAction = manager.locator('.toast-action');
    await expect(toastAction).toBeVisible({ timeout: 15_000 });
    await expect(toastAction).toHaveText(UNDO);
    await toastAction.click();

    // The undo writes sessionTouchedAt, the manager listener refetches, and the row returns.
    await expect(manager.locator('[data-tab-id]', { hasText: 'Undo probe' })).toBeVisible({
      timeout: 15_000,
    });
    // ...and the tab the delete closed is opened again (W18), not just its row.
    await expect.poll(() => probePages().length, { timeout: 15_000 }).toBe(1);

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test('undoes a delete from the History panel', async () => {
  test.setTimeout(180_000);

  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const { email, password, sid } = await seed(`undo_history_${uid}@test.com`, 'Undo history', [
    { title: 'History probe', url: 'https://example.com/undo-history-probe' },
    { title: 'History keeper', url: 'https://example.com/undo-history-keeper' },
  ]);

  const { context, profileDir, manager, pageErrors } = await openManager(email, password, sid);
  try {
    await expect(manager.locator('h1')).toHaveText('Undo history', { timeout: 15_000 });

    const probeRow = manager.locator('[data-tab-id]', { hasText: 'History probe' });
    await expect(probeRow).toBeVisible({ timeout: 15_000 });
    await probeRow.getByRole('button', { name: REMOVE }).click();
    // Let the delete land (the row leaves) before opening the panel that lists it.
    await expect(manager.locator('[data-tab-id]', { hasText: 'History probe' })).toHaveCount(0, {
      timeout: 15_000,
    });

    await manager.getByRole('button', { name: HISTORY_OPEN }).click();
    const panel = manager.getByRole('dialog');
    await expect(panel).toBeVisible({ timeout: 10_000 });

    // The tab-delete row's description is the removed tab's title, so the right row is
    // unambiguous even if other operations existed.
    const historyRow = panel.locator('.history-row', { hasText: 'History probe' });
    await expect(historyRow).toBeVisible({ timeout: 10_000 });
    await expect(historyRow.locator('.history-undo')).toHaveText(UNDO);
    await historyRow.locator('.history-undo').click();

    // Same refresh chain as the toast path: the row comes back behind the still-open modal.
    await expect(manager.locator('[data-tab-id]', { hasText: 'History probe' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(historyRow.locator('.history-badge')).toBeVisible();

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

/** Boots a fresh profile with the extension, logs in, opens the given urls, then the manager. */
async function openWithTabs(email: string, password: string, sessionId: string, urls: string[]) {
  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-undo-b-'));
  const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: false,
    reducedMotion: 'reduce',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 1280, height: 800 },
  });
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

  for (const url of urls) {
    const p = await context.newPage();
    await p.goto(url);
  }

  // The opened urls are strays for this unbound window: 'merge' saves them into the seeded
  // session (a duplicate pair stays two copies - extras of a target url are never closed) and
  // binds the window, so the live rows and the sweep have a window to work with.
  await loadSession(popup, sessionId);

  const manager = await context.newPage();
  const pageErrors: string[] = [];
  manager.on('pageerror', (e) => pageErrors.push(e.message));
  await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
  await manager.waitForSelector('.manager', { timeout: 20_000 });
  return { context, profileDir, manager, pageErrors };
}

test('closing duplicate tabs offers Undo and reopens them', async () => {
  test.setTimeout(240_000);
  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const dupUrl = 'https://example.com/round-b-dup-live';
  const { email, password, sid } = await seed(`undo_dup_${uid}@test.com`, 'Undo dupes', [
    { title: 'Dup seed', url: dupUrl },
  ]);

  const { context, profileDir, manager, pageErrors } = await openWithTabs(email, password, sid, [
    dupUrl,
    dupUrl,
  ]);
  try {
    await expect(manager.locator('h1')).toHaveText('Undo dupes', { timeout: 15_000 });
    await manager.getByRole('button', { name: MAINTENANCE }).click();
    await expect(manager.locator('.maintenance-live .maintenance-cluster-url')).toHaveText(
      dupUrl,
      { timeout: 30_000 },
    );

    await manager.locator('.maintenance-live .maintenance-cluster button').click();
    await expect
      .poll(
        () => manager.evaluate((url) => chrome.tabs.query({ url }).then((ts) => ts.length), dupUrl),
        { timeout: 20_000 },
      )
      .toBe(1);

    const undo = manager.locator('.toast-action');
    await expect(undo).toHaveText(translate('vi', 'history.undo'), { timeout: 15_000 });
    await undo.click();

    await expect
      .poll(
        () => manager.evaluate((url) => chrome.tabs.query({ url }).then((ts) => ts.length), dupUrl),
        { timeout: 20_000 },
      )
      .toBe(2);

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test('auto-archiving a stale tab offers Undo and ungroups it', async () => {
  test.setTimeout(240_000);
  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const staleUrl = 'https://example.com/round-b-stale-live';
  const { email, password, sid } = await seed(`undo_stale_${uid}@test.com`, 'Undo stale', [
    {
      title: 'Stale live',
      url: staleUrl,
      // Plan fix authorised by the controller: the default staleThresholdDays is 30, so a
      // 60-day-old lastAccessedAt is safely stale and the mount sweep will auto-archive it.
      lastAccessedAt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString(),
    },
  ]);

  const { context, profileDir, manager, pageErrors } = await openWithTabs(email, password, sid, [staleUrl]);
  try {
    await expect(manager.locator('h1')).toHaveText('Undo stale', { timeout: 15_000 });

    // The mount sweep archived the live copy into a Chrome group titled 'Archived'.
    await expect
      .poll(
        () =>
          manager.evaluate(async (url) => {
            const [t] = await chrome.tabs.query({ url });
            return t ? (t.groupId ?? -2) : -2;
          }, staleUrl),
        { timeout: 30_000 },
      )
      .toBeGreaterThan(-1);

    const undo = manager.locator('.toast-action');
    await expect(undo).toHaveText(translate('vi', 'history.undo'), { timeout: 15_000 });
    await undo.click();

    // The undo ungroups; it must NOT write sessionTouchedAt, or the refetch sweep would
    // immediately re-archive the copy this just released (Spec correction 2).
    await expect
      .poll(
        () =>
          manager.evaluate(async (url) => {
            const [t] = await chrome.tabs.query({ url });
            return t ? (t.groupId ?? -2) : -2;
          }, staleUrl),
        { timeout: 15_000 },
      )
      .toBe(-1);

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test('redoes a reopened duplicate from the History panel', async () => {
  test.setTimeout(240_000);
  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const dupUrl = 'https://example.com/round-c-redo-dup';
  const { email, password, sid } = await seed(`undo_redo_${uid}@test.com`, 'Undo redo', [
    { title: 'Redo seed', url: dupUrl },
  ]);

  const { context, profileDir, manager, pageErrors } = await openWithTabs(email, password, sid, [
    dupUrl,
    dupUrl,
  ]);
  try {
    await expect(manager.locator('h1')).toHaveText('Undo redo', { timeout: 15_000 });
    await manager.getByRole('button', { name: MAINTENANCE }).click();
    await expect(manager.locator('.maintenance-live .maintenance-cluster-url')).toHaveText(dupUrl, {
      timeout: 30_000,
    });
    await manager.locator('.maintenance-live .maintenance-cluster button').click();
    const count = () =>
      manager.evaluate((url) => chrome.tabs.query({ url }).then((ts) => ts.length), dupUrl);
    await expect.poll(count, { timeout: 20_000 }).toBe(1);

    // Undo reopens the closed copy from the toast.
    await manager.locator('.toast-action').click();
    await expect.poll(count, { timeout: 20_000 }).toBe(2);

    // The maintenance modal is still open and its overlay covers the topbar, so it must be
    // dismissed before the History button behind it can be clicked.
    await manager.keyboard.press('Escape');
    await expect(manager.locator('.modal-overlay')).toHaveCount(0);

    // The history lists the dedupe-close entry as redoable; redo closes it again.
    await manager.getByRole('button', { name: HISTORY_OPEN }).click();
    const row = manager.locator('.history-row', {
      has: manager.locator('.history-kind', { hasText: translate('vi', 'history.kind.dedupeClose') }),
    });
    await expect(row).toBeVisible({ timeout: 10_000 });
    await row.getByRole('button', { name: translate('vi', 'history.redo') }).click();
    await expect.poll(count, { timeout: 20_000 }).toBe(1);

    // Undo it once more, from the panel this time.
    await expect
      .poll(async () => row.getByRole('button', { name: translate('vi', 'history.undo') }).isVisible(), {
        timeout: 10_000,
      })
      .toBe(true);
    await row.getByRole('button', { name: translate('vi', 'history.undo') }).click();
    await expect.poll(count, { timeout: 20_000 }).toBe(2);

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test('redoes a server undo from the History panel', async () => {
  test.setTimeout(180_000);

  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const { email, password, sid } = await seed(`undo_server_redo_${uid}@test.com`, 'Server redo', [
    { title: 'Redo probe', url: 'https://example.com/server-redo-probe' },
    { title: 'Redo keeper', url: 'https://example.com/server-redo-keeper' },
  ]);

  const { context, profileDir, manager, pageErrors } = await openManager(email, password, sid);
  try {
    await expect(manager.locator('h1')).toHaveText('Server redo', { timeout: 15_000 });

    const probeRow = manager.locator('[data-tab-id]', { hasText: 'Redo probe' });
    await expect(probeRow).toBeVisible({ timeout: 15_000 });
    await probeRow.getByRole('button', { name: REMOVE }).click();
    await expect(manager.locator('[data-tab-id]', { hasText: 'Redo probe' })).toHaveCount(0, {
      timeout: 15_000,
    });

    await manager.getByRole('button', { name: HISTORY_OPEN }).click();
    const panel = manager.getByRole('dialog');
    await expect(panel).toBeVisible({ timeout: 10_000 });

    // Undo the tab-delete: the row returns and the panel gains an `undo` row above it.
    const deleteRow = panel.locator('.history-row', { hasText: 'Redo probe' });
    await expect(deleteRow.locator('.history-undo')).toHaveText(UNDO);
    await deleteRow.locator('.history-undo').click();
    await expect(manager.locator('[data-tab-id]', { hasText: 'Redo probe' })).toBeVisible({
      timeout: 15_000,
    });

    // The `undo` row is the server redo target (P5e-D1): clicking Redo re-applies the delete.
    const undoRow = panel.locator('.history-row', {
      hasText: translate('vi', 'history.undoDesc', { kind: translate('vi', 'history.kind.tabDelete') }),
    });
    await expect(undoRow.locator('.history-undo')).toHaveText(REDO);
    await undoRow.locator('.history-undo').click();
    await expect(manager.locator('[data-tab-id]', { hasText: 'Redo probe' })).toHaveCount(0, {
      timeout: 15_000,
    });

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test('client history survives a restart and a dedupe-close undoes by url', async () => {
  test.setTimeout(300_000);
  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const dupUrl = 'https://example.com/round-f-restart-dup';
  const { email, password, sid } = await seed(`undo_restart_${uid}@test.com`, 'Undo restart', [
    { title: 'Restart seed', url: dupUrl },
  ]);
  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-undo-f-'));

  const launch = async () => {
    const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
      channel: 'chromium',
      headless: false,
      reducedMotion: 'reduce',
      args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
      viewport: { width: 1280, height: 800 },
    });
    const [sw] = context.serviceWorkers();
    const worker = sw ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }));
    return { context, extId: new URL(worker.url()).host };
  };

  // First launch: sign in and create a real dedupe-close entry.
  const first = await launch();
  {
    const popup = await first.context.newPage();
    await popup.goto(`chrome-extension://${first.extId}/src/popup/index.html`);
    const login = await popup.evaluate(
      async ({ email, password }) =>
        new Promise<any>((r) => chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, r)),
      { email, password },
    );
    expect(login).toMatchObject({ ok: true });
    // Seeded rather than loaded: the two copies below are created by hand and the sweep only
    // clusters live tabs of a bound window. A load would also open the seeded row, making three
    // copies instead of the pair this test's relative count is written against.
    await seedBinding(popup, sid);
    const a = await first.context.newPage();
    await a.goto(dupUrl);
    const b = await first.context.newPage();
    await b.goto(dupUrl);
    const manager = await first.context.newPage();
    await manager.goto(`chrome-extension://${first.extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });
    await expect(manager.locator('h1')).toHaveText('Undo restart', { timeout: 15_000 });
    await manager.getByRole('button', { name: MAINTENANCE }).click();
    await expect(manager.locator('.maintenance-live .maintenance-cluster-url')).toHaveText(dupUrl, {
      timeout: 30_000,
    });
    await manager.locator('.maintenance-live .maintenance-cluster button').click();
    const count = () =>
      manager.evaluate((url) => chrome.tabs.query({ url }).then((ts) => ts.length), dupUrl);
    await expect.poll(count, { timeout: 20_000 }).toBe(1);
  }
  await first.context.close();

  // Second launch, same profile: the entry must be listed and undo must reopen the copy by url.
  const second = await launch();
  try {
    // onStartup clears the bindings, so the session is dormant again and W11 hides the row's
    // actions (needsLoad). Loading it is also what the user would do, and the undo itself is
    // url-based: the tab the load opens is the copy the entry reopens next to.
    const popup = await second.context.newPage();
    await popup.goto(`chrome-extension://${second.extId}/src/popup/index.html`);
    await loadSession(popup, sid);
    const manager = await second.context.newPage();
    const pageErrors: string[] = [];
    manager.on('pageerror', (e) => pageErrors.push(e.message));
    await manager.goto(`chrome-extension://${second.extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });
    const count = () =>
      manager.evaluate((url) => chrome.tabs.query({ url }).then((ts) => ts.length), dupUrl);
    const before = await count();
    await manager.getByRole('button', { name: HISTORY_OPEN }).click();
    const row = manager.locator('.history-row', {
      has: manager.locator('.history-kind', { hasText: translate('vi', 'history.kind.dedupeClose') }),
    });
    await expect(row).toBeVisible({ timeout: 10_000 });
    await row.getByRole('button', { name: translate('vi', 'history.undo') }).click();
    // A relative assertion: the exact count after a restart depends on Chrome's session restore.
    await expect.poll(count, { timeout: 20_000 }).toBe(before + 1);

    expect(pageErrors).toEqual([]);
  } finally {
    await second.context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

/**
 * The P5g round's two server-side deletes: GROUP_DELETE and SESSION_DELETE log an operation the
 * same way a tab-delete does, and the borrowed operation id turns the success toast into an
 * actionable Undo that calls the existing `POST /operations/:id/undo`. Every label is read from
 * the catalog at runtime and each test owns a fresh user, so the log only ever holds that test's
 * own delete.
 */
test('deleting a group offers Undo and restores the group and its tabs', async () => {
  test.setTimeout(180_000);

  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const { email, password, sid } = await seed(`undo_group_delete_${uid}@test.com`, 'Undo group delete', [
    { title: 'Group probe one', url: 'https://example.com/undo-group-probe-one' },
    { title: 'Group probe two', url: 'https://example.com/undo-group-probe-two' },
  ]);

  const { context, profileDir, manager, pageErrors } = await openManager(email, password, sid);
  try {
    await expect(manager.locator('h1')).toHaveText('Undo group delete', { timeout: 15_000 });

    // Seeded tabs carry no groupTitle, so the backend files both into its default 'Synced'
    // group - the one `openManager` expands. The delete button lives in the row's `.actions`;
    // scoping to it avoids matching the group-title, which is itself a role="button".
    const groupTitle = manager.locator('.group-title', { hasText: 'Synced' });
    await expect(groupTitle).toBeVisible({ timeout: 15_000 });
    await expect(manager.locator('[data-tab-id]', { hasText: 'Group probe one' })).toBeVisible({
      timeout: 15_000,
    });

    await manager.locator('.group-row').first().locator('.actions').getByRole('button', { name: GROUP_DELETE, exact: true }).click();
    await manager.getByRole('button', { name: GROUP_DELETE_CONFIRM, exact: true }).click();

    // Let the delete land (the group leaves) before undoing, so the final visibility poll cannot
    // be satisfied by the pre-delete DOM and pass while undo does nothing.
    await expect(manager.locator('.group-title', { hasText: 'Synced' })).toHaveCount(0, {
      timeout: 15_000,
    });
    await expect(manager.locator('[data-tab-id]', { hasText: 'Group probe one' })).toHaveCount(0, {
      timeout: 15_000,
    });
    await expect(manager.locator('[data-tab-id]', { hasText: 'Group probe two' })).toHaveCount(0, {
      timeout: 15_000,
    });

    const toastAction = manager.locator('.toast-action');
    await expect(toastAction).toBeVisible({ timeout: 15_000 });
    await expect(toastAction).toHaveText(UNDO);
    await toastAction.click();

    // The undo writes sessionTouchedAt, the manager refetches, and the group returns. A restored
    // group mounts collapsed, so expand it before polling for its rows.
    const restored = manager.locator('.group-title', { hasText: 'Synced' });
    await expect(restored).toBeVisible({ timeout: 15_000 });
    if ((await restored.getAttribute('aria-expanded')) !== 'true') await restored.click();
    await expect(manager.locator('[data-tab-id]', { hasText: 'Group probe one' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(manager.locator('[data-tab-id]', { hasText: 'Group probe two' })).toBeVisible({
      timeout: 15_000,
    });

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test('deleting a session offers Undo and restores it', async () => {
  test.setTimeout(180_000);

  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const sessionName = 'Undo session delete';
  const { email, password, sid } = await seed(`undo_session_delete_${uid}@test.com`, sessionName, [
    { title: 'Session probe', url: 'https://example.com/undo-session-probe' },
  ]);

  const { context, profileDir, manager, pageErrors } = await openManager(email, password, sid);
  try {
    await expect(manager.locator('h1')).toHaveText(sessionName, { timeout: 15_000 });

    // The rail row actions are display:none until the row is hovered, so the delete button is
    // not in the accessibility tree (and getByRole cannot see it) before the hover.
    const railRow = manager.locator('.session-rail li').filter({ hasText: sessionName });
    await railRow.hover();
    await railRow
      .getByRole('button', { name: translate('vi', 'manager.deleteSessionAria', { name: sessionName }), exact: true })
      .click();
    await manager.getByRole('button', { name: SESSION_DELETE_CONFIRM, exact: true }).click();

    // The only session leaves the rail, so the rail itself drops out and the empty state shows;
    // the toast is appended to the body, so the Undo action is still reachable.
    await expect(manager.locator('.rail-name-label', { hasText: sessionName })).toHaveCount(0, {
      timeout: 15_000,
    });

    const toastAction = manager.locator('.toast-action');
    await expect(toastAction).toBeVisible({ timeout: 15_000 });
    await expect(toastAction).toHaveText(UNDO);
    await toastAction.click();

    // sessionTouchedAt brings the session back to the rail (and the refetch re-derives the
    // active session), so the same name returns to the rail. 25s: under the full six-worker
    // suite this refetch once took longer than the 15s used elsewhere in this file.
    await expect(manager.locator('.rail-name-label', { hasText: sessionName })).toBeVisible({
      timeout: 25_000,
    });

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

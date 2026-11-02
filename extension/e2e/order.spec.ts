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
 * The ordering feature in one real browser: the DOM order follows Sort and a real drag, the
 * backend really stored it (read back through GET_SESSION), and a real load opens the window
 * in that saved order. The cross-group drop is covered by the GroupRow unit test and the
 * backend move e2e - repeating it here would drive the same wiring twice.
 */
test('drag, sort and load all follow the saved order', async () => {
  test.setTimeout(240_000);
  const uid = Date.now();
  const email = `order_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };
  const sess = await api('/sessions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Order spec' }),
  });
  const sid = (sess.body as { id: string }).id;

  // Three tabs on two sites, in an order that is neither alphabetical nor domain-grouped.
  const urls = [
    'https://example.com/ord-b1',
    'https://example.org/ord-a1',
    'https://example.com/ord-b2',
  ];
  const sync = await api(`/sessions/${sid}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      tabs: urls.map((url, i) => ({ title: `Tab ${i}`, url, groupTitle: 'Order' })),
    }),
  });
  expect(sync.status).toBe(200);

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-order-'));
  const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: false,
    reducedMotion: 'reduce',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 1280, height: 900 },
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
          chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, r),
        ),
      { email, password },
    );
    expect(login).toMatchObject({ ok: true });

    const manager = await context.newPage();
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });
    // The spec's session is the only one, so the manager opens it by default; open the group.
    await manager.locator('.group-title').first().click();
    const titles = manager.locator('.tab-row .tab-title');
    await expect(titles).toHaveText(['Tab 0', 'Tab 1', 'Tab 2']);

    // Sort: the example.com tabs become adjacent, in their original relative order. The locator
    // is scoped to the action row on purpose: the accordion header is itself role=button and its
    // accessible name includes its controls' labels, so an unscoped name lookup resolves the
    // header and clicks it - which collapses the group instead of sorting it.
    await manager
      .locator('.group-title .actions')
      .getByRole('button', { name: translate('vi', 'group.sortAria'), exact: true })
      .click();
    await expect(titles).toHaveText(['Tab 0', 'Tab 2', 'Tab 1']);

    // Read the persisted order back from the service worker, not only the DOM.
    const persisted = async () =>
      popup.evaluate(
        async (id) =>
          new Promise<any>((resolve) =>
            chrome.runtime.sendMessage({ type: 'GET_SESSION', sessionId: id } as any, (r: any) =>
              resolve(
                r.data.groups
                  .find((g: any) => g.name === 'Order')
                  .tabs.map((t: any) => t.title),
              ),
            ),
          ),
        sid,
      );
    expect(await persisted()).toEqual(['Tab 0', 'Tab 2', 'Tab 1']);

    // Drag the last tab above the first: a real HTML5 drag driven by the browser's own DnD
    // input pipeline (`dragTo`), not synthetic drag events.
    const rowLast = manager.locator('[data-tab-id]').nth(2);
    const handle = rowLast.locator('.drag-handle');
    const rowFirst = manager.locator('[data-tab-id]').first();
    await handle.dragTo(rowFirst, { targetPosition: { x: 10, y: 2 } });
    await expect(titles).toHaveText(['Tab 1', 'Tab 0', 'Tab 2']);
    expect(await persisted()).toEqual(['Tab 1', 'Tab 0', 'Tab 2']);

    // Load the session into a REAL second window. The window holds only an extension page,
    // and `planLoad` treats only http(s) tabs as strays/close targets, so that page is never
    // closed by the load (the reply would otherwise be lost mid-call).
    const winPageUrl = `chrome-extension://${extId}/src/popup/index.html`;
    const before = new Set(context.pages());
    const windowId = await worker.evaluate(
      async (url) => (await chrome.windows.create({ url })).id as number,
      winPageUrl,
    );
    let winPage: import('@playwright/test').Page | undefined;
    await expect
      .poll(() => {
        winPage = context.pages().find((p) => !before.has(p) && p.url() === winPageUrl);
        return Boolean(winPage);
      })
      .toBe(true);
    await winPage!.waitForLoadState('domcontentloaded');

    await loadSession(winPage!, sid);
    await expect
      .poll(
        () =>
          worker.evaluate(
            (wid) =>
              chrome.tabs.query({ windowId: wid }).then((ts) =>
                ts
                  .slice()
                  .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
                  .map((t) => t.url ?? '')
                  .filter((u) => u.includes('/ord-')),
              ),
            windowId,
          ),
        { timeout: 30_000 },
      )
      .toEqual([
        'https://example.org/ord-a1',
        'https://example.com/ord-b1',
        'https://example.com/ord-b2',
      ]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

/**
 * Flat sorting (the same choice Settings > Restore style makes): the window is ordered but no
 * group is created, and the backend's synthetic "Synced" bucket is let loose. A real user group
 * (Work) must survive untouched, because flat only drops the bucket nobody chose.
 */
test('flat restore style sorts the window and ungroups only the Synced bucket', async () => {
  test.setTimeout(240_000);
  const uid = Date.now();
  const email = `flat_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };
  const sess = await api('/sessions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Flat spec' }),
  });
  const sid = (sess.body as { id: string }).id;
  const urls = [
    'https://example.com/flat-w1',
    'https://example.com/flat-w2',
    'https://example.org/flat-s1',
  ];
  const sync = await api(`/sessions/${sid}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      tabs: [
        { title: 'W1', url: urls[0], groupTitle: 'Work' },
        { title: 'W2', url: urls[1], groupTitle: 'Work' },
        { title: 'S1', url: urls[2] },
      ],
    }),
  });
  expect(sync.status).toBe(200);

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-flat-'));
  const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: false,
    reducedMotion: 'reduce',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 1280, height: 900 },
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
          chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, r),
        ),
      { email, password },
    );
    expect(login).toMatchObject({ ok: true });

    const manager = await context.newPage();
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });

    const winPageUrl = `chrome-extension://${extId}/src/popup/index.html`;
    const before = new Set(context.pages());
    const windowId = await worker.evaluate(
      async (url) => (await chrome.windows.create({ url })).id as number,
      winPageUrl,
    );
    let winPage: import('@playwright/test').Page | undefined;
    await expect
      .poll(() => {
        winPage = context.pages().find((p) => !before.has(p) && p.url() === winPageUrl);
        return Boolean(winPage);
      })
      .toBe(true);
    await winPage!.waitForLoadState('domcontentloaded');
    await loadSession(winPage!, sid);

    const windowState = () =>
      worker.evaluate(
        async (wid) => {
          const tabs = (await chrome.tabs.query({ windowId: wid }))
            .slice()
            .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
          const groups = await chrome.tabGroups.query({ windowId: wid });
          return {
            urls: tabs.map((t) => t.url ?? '').filter((u) => u.includes('/flat-')),
            groups: groups.map((g) => (g.title ?? '').trim()),
          };
        },
        windowId,
      );
    await expect.poll(windowState, { timeout: 30_000 }).toMatchObject({
      urls,
      groups: expect.arrayContaining(['Work', 'Synced']),
    });

    // Move the Synced tab to the front, so the sort has real work to do.
    await worker.evaluate(
      async (wid) => {
        const tabs = await chrome.tabs.query({ windowId: wid });
        const s1 = tabs.find((t) => (t.url ?? '').includes('/flat-s1'));
        if (s1?.id != null) await chrome.tabs.move(s1.id, { windowId: wid, index: 1 });
      },
      windowId,
    );

    await worker.evaluate(async () => chrome.storage.sync.set({ settings: { restoreStyle: 'flat' } }));

    await manager.getByRole('button', { name: translate('vi', 'layout.aria'), exact: true }).click();
    await manager.getByRole('menuitem', { name: translate('vi', 'layout.sort'), exact: true }).click();
    const toast = manager.locator('.toast');
    await expect(toast).toContainText(translate('vi', 'sort.doneFlat', { tabs: 4 }));

    await expect.poll(windowState, { timeout: 30_000 }).toMatchObject({
      urls,
      groups: ['Work'],
    });
    const counts = await worker.evaluate(async (wid) => {
      const groups = await chrome.tabGroups.query({ windowId: wid });
      const work = groups.find((g) => (g.title ?? '').trim() === 'Work');
      if (!work) return 0;
      return (await chrome.tabs.query({ windowId: wid, groupId: work.id })).length;
    }, windowId);
    expect(counts).toBe(2);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test('the layout menu flattens the window and rebuilds the session groups', async () => {
  test.setTimeout(240_000);
  const uid = Date.now();
  const email = `layout_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };
  const sess = await api('/sessions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Layout spec' }),
  });
  const sid = (sess.body as { id: string }).id;
  const urls = [
    'https://example.com/grp-w1',
    'https://example.com/grp-w2',
    'https://example.org/grp-s1',
  ];
  const sync = await api(`/sessions/${sid}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      tabs: [
        { title: 'W1', url: urls[0], groupTitle: 'Work' },
        { title: 'W2', url: urls[1], groupTitle: 'Work' },
        { title: 'S1', url: urls[2] },
      ],
    }),
  });
  expect(sync.status).toBe(200);

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-layout-'));
  const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: false,
    reducedMotion: 'reduce',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 1280, height: 900 },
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
          chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, r),
        ),
      { email, password },
    );
    expect(login).toMatchObject({ ok: true });

    const manager = await context.newPage();
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });

    const winPageUrl = `chrome-extension://${extId}/src/popup/index.html`;
    const before = new Set(context.pages());
    const windowId = await worker.evaluate(
      async (url) => (await chrome.windows.create({ url })).id as number,
      winPageUrl,
    );
    let winPage: import('@playwright/test').Page | undefined;
    await expect
      .poll(() => {
        winPage = context.pages().find((p) => !before.has(p) && p.url() === winPageUrl);
        return Boolean(winPage);
      })
      .toBe(true);
    await winPage!.waitForLoadState('domcontentloaded');
    await loadSession(winPage!, sid);

    const windowState = () =>
      worker.evaluate(
        async (wid) => {
          const tabs = (await chrome.tabs.query({ windowId: wid }))
            .slice()
            .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
          const groups = await chrome.tabGroups.query({ windowId: wid });
          return {
            urls: tabs.map((t) => t.url ?? '').filter((u) => u.includes('/grp-')),
            grouped: tabs.filter((t) => (t.groupId ?? -1) !== -1).length,
            groupTitles: groups.map((g) => (g.title ?? '').trim()).sort(),
          };
        },
        windowId,
      );
    await expect.poll(windowState, { timeout: 30_000 }).toMatchObject({
      urls,
      groupTitles: ['Synced', 'Work'],
    });

    await manager.getByRole('button', { name: translate('vi', 'layout.aria'), exact: true }).click();
    await manager.getByRole('menuitem', { name: translate('vi', 'layout.ungroup'), exact: true }).click();
    await expect
      .poll(windowState, { timeout: 30_000 })
      .toMatchObject({ grouped: 0, groupTitles: [] });
    await expect(manager.locator('.toast')).toContainText(
      translate('vi', 'group.ungrouped', { tabs: 3 }),
    );

    await manager.getByRole('button', { name: translate('vi', 'layout.aria'), exact: true }).click();
    await manager.getByRole('menuitem', { name: translate('vi', 'layout.group'), exact: true }).click();
    await expect.poll(windowState, { timeout: 30_000 }).toMatchObject({
      urls,
      groupTitles: ['Synced', 'Work'],
    });
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

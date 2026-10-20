import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync } from 'fs';
import { loadSession } from './support';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API = 'http://localhost:3000';

async function api(p: string, init?: RequestInit) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers ?? {}) };
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body };
}

const EXT_MANAGER = (id: string) => `chrome-extension://${id}/src/manager/index.html`;

/** Sends a protocol message from an extension page in the window the message is about. */
function send(page: Page, msg: unknown) {
  return page.evaluate(
    (m) => new Promise<any>((r) => chrome.runtime.sendMessage(m as any, r)),
    msg,
  );
}

/**
 * W1-W13 in two real windows against the real backend. The point is the pair: every action in
 * window A is asserted to leave window B's session untouched, and the only cross-window effect is
 * the exclusivity refusal (`focused: true`), never a silent move.
 *
 * Nothing is mocked: the extension's real service worker, real Chrome windows and the real
 * backend rows are the evidence. The only planted state is the one aged `closedSince` entry -
 * the sweep's grace period is two minutes and a test cannot wait that long.
 */
test('two windows keep their own sessions: capture, cleanup, exclusivity, strays, restart', async () => {
  test.setTimeout(300_000);

  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const email = `workspace_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) });
  expect(reg.status).toBe(201);
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };

  const createSession = async (name: string) => {
    const res = await api('/sessions', { method: 'POST', headers: auth, body: JSON.stringify({ name }) });
    expect(res.status).toBe(201);
    return (res.body as { id: string }).id;
  };
  const syncTab = async (sid: string, title: string, url: string) => {
    const res = await api(`/sessions/${sid}/sync`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ tabs: [{ title, url, lastAccessedAt: new Date().toISOString() }] }),
    });
    expect(res.status).toBe(200);
  };
  const tabsOf = async (sid: string): Promise<string[]> => {
    const res = await api(`/sessions/${sid}`, { headers: auth });
    const groups = (res.body as { groups: { tabs: { url: string }[] }[] }).groups ?? [];
    return groups.flatMap((g) => g.tabs.map((t) => t.url)).sort();
  };
  const sorted = (...urls: string[]) => [...urls].sort();

  const a1 = 'https://example.com/workspace-a-one';
  const a2 = 'https://example.com/workspace-a-two';
  const a3 = 'https://example.com/workspace-a-three';
  const b1 = 'https://example.com/workspace-b-one';
  const closedUrl = 'https://example.com/workspace-closed';
  const strayUrl = 'https://example.com/workspace-stray';

  const sidA = await createSession('Workspace A');
  const sidB = await createSession('Workspace B');
  await syncTab(sidA, 'A one', a1);
  await syncTab(sidA, 'A two', a2);
  await syncTab(sidB, 'B one', b1);

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-workspace-'));
  const launch = async (dir: string): Promise<BrowserContext> =>
    chromium.launchPersistentContext(dir, {
      channel: 'chromium',
      headless: false,
      reducedMotion: 'reduce',
      args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
      viewport: { width: 1280, height: 800 },
    });

  const context = await launch(profileDir);
  const [sw] = context.serviceWorkers();
  const worker = sw ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }));
  const extId = new URL(worker.url()).host;

  /**
   * Resolves the page whose url is exactly `url`, created by `act`. Waiting for the next `page`
   * event instead is a race: loading a session opens tabs, and one of those events satisfies the
   * wait first (observed as a "manager" that was really an example.com tab).
   */
  const newPage = async (url: string, act: () => Promise<unknown>): Promise<Page> => {
    const before = new Set(context.pages());
    await act();
    let page: Page | undefined;
    await expect
      .poll(
        () => {
          page = context.pages().find((p) => !before.has(p) && p.url() === url);
          return Boolean(page);
        },
        { timeout: 20_000 },
      )
      .toBe(true);
    await page!.waitForLoadState('domcontentloaded');
    return page!;
  };
  const openWindow = (url: string): Promise<Page> =>
    newPage(url, () => worker.evaluate(async (u) => (await chrome.windows.create({ url: u })).id, url));
  /** Clicks nothing: the http tabs of a window, read through the same API the capture uses. */
  const httpTabs = (windowId: number, completeOnly = false) =>
    worker.evaluate(
      ({ windowId, completeOnly }) =>
        chrome.tabs.query({ windowId }).then((ts) =>
          ts
            .filter((t) => (t.url ?? '').startsWith('http'))
            .filter((t) => !completeOnly || t.status === 'complete')
            .map((t) => t.url as string),
        ),
      { windowId, completeOnly },
    );

  try {
    // 1. Two windows, two loads. A is the persistent context's first window; B is a real second
    //    chrome.windows window so each page reports its own sender.tab.windowId.
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extId}/src/popup/index.html`);
    const login = await popup.evaluate(
      async ({ email, password }) =>
        new Promise<any>((r) => chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, r)),
      { email, password },
    );
    expect(login).toMatchObject({ ok: true });

    const managerA = await context.newPage();
    await managerA.goto(EXT_MANAGER(extId));
    await managerA.waitForSelector('.manager', { timeout: 20_000 });
    const winA = (await managerA.evaluate(async () => (await chrome.windows.getCurrent()).id))!;
    await loadSession(managerA, sidA);

    const managerB = await openWindow(EXT_MANAGER(extId));
    await managerB.waitForSelector('.manager', { timeout: 20_000 });
    const winB = (await managerB.evaluate(async () => (await chrome.windows.getCurrent()).id))!;
    expect(winB).not.toBe(winA);
    await loadSession(managerB, sidB);

    expect(await tabsOf(sidA)).toEqual([a1, a2]);
    expect(await tabsOf(sidB)).toEqual([b1]);

    // 2. Independence: a tab opened in A is captured into A's session only.
    await managerA.evaluate(({ windowId, url }) => chrome.tabs.create({ windowId, url }), {
      windowId: winA,
      url: a3,
    });
    // tabs.create resolves before the navigation commits, and a capture reads the committed url.
    await expect.poll(() => httpTabs(winA, true)).toHaveLength(3);
    const captured = await send(managerA, { type: 'CAPTURE_NOW', windowId: winA });
    expect(captured).toMatchObject({ ok: true, data: { added: 1 } });
    expect(await tabsOf(sidA)).toContain(a3);
    expect(await tabsOf(sidB)).toEqual([b1]);

    // 3. Cleanup is per session: a row observed open, then closed and past the grace period, is
    //    deleted from A's session while B's rows are untouched (W5/W6).
    await managerA.evaluate(({ windowId, url }) => chrome.tabs.create({ windowId, url }), {
      windowId: winA,
      url: closedUrl,
    });
    await expect.poll(() => httpTabs(winA, true)).toHaveLength(4);
    expect(await send(managerA, { type: 'CAPTURE_NOW', windowId: winA })).toMatchObject({ ok: true });
    // This GET_SESSION observes the open window, which is what marks the row as "was open".
    await send(managerA, { type: 'GET_SESSION', sessionId: sidA });
    const closingId = await managerA.evaluate(
      (url) => chrome.tabs.query({ url }).then((ts) => ts[0]?.id as number),
      closedUrl,
    );
    await managerA.evaluate((id) => chrome.tabs.remove(id), closingId);
    await managerA.evaluate(
      async ({ sid, url }) => {
        const map = ((await chrome.storage.local.get('closedSinceBySession')).closedSinceBySession ??
          {}) as Record<string, Record<string, number>>;
        await chrome.storage.local.set({
          closedSinceBySession: { ...map, [sid]: { ...(map[sid] ?? {}), [url]: Date.now() - 200_000 } },
        });
      },
      { sid: sidA, url: closedUrl },
    );
    expect(await send(managerA, { type: 'GET_SESSION', sessionId: sidA })).toMatchObject({ ok: true });
    await expect.poll(() => tabsOf(sidA)).not.toContain(closedUrl);
    expect(await tabsOf(sidB)).toEqual([b1]);

    // 4. Exclusivity: loading A's session from another window does not steal it - the other
    //    window is focused and reports `focused: true`, and B keeps its own tabs and binding.
    const countInB = () => managerB.evaluate(() => chrome.tabs.query({ currentWindow: true }).then((ts) => ts.length));
    const beforeB = await countInB();
    const stolen = await send(managerB, { type: 'LOAD_SESSION', sessionId: sidA, strays: 'merge' });
    expect(stolen).toMatchObject({ ok: true, data: { focused: true } });
    expect(await countInB()).toBe(beforeB);
    expect(await tabsOf(sidA)).toEqual(sorted(a1, a2, a3));

    // 5. Loading the session that is already loaded is a no-op, not a reload (W3).
    expect(await loadSession(managerA, sidA)).toMatchObject({ closed: 0, opened: 0, reused: 0 });

    // 6. Close-to-save keeps the binding and the backend rows (W13), and leaves B alone.
    const saved = await send(managerA, { type: 'CLOSE_TO_SAVE' });
    expect(saved).toMatchObject({ ok: true });
    expect(saved.data.closed).toBeGreaterThan(0);
    const bindingsA = (await managerA.evaluate(
      async () => (await chrome.storage.local.get('windowBindings')).windowBindings,
    )) as { windowId: number; sessionId: string }[];
    expect(bindingsA.find((b) => b.windowId === winA)?.sessionId).toBe(sidA);
    expect(await tabsOf(sidA)).toEqual(sorted(a1, a2, a3));
    expect(await tabsOf(sidB)).toEqual([b1]);

    // Free session A before the strays step: a session can only be loaded in one window at a
    // time, so window A is closed (its binding goes with it, W10) instead of silently rebound.
    await worker.evaluate((id) => chrome.windows.remove(id), winA);
    await expect
      .poll(async () => {
        const b = (await worker.evaluate(
          async () => (await chrome.storage.local.get('windowBindings')).windowBindings,
        )) as { windowId: number }[];
        return b.some((x) => x.windowId === winA);
      })
      .toBe(false);

    // 7. Strays in an unbound window: 'new' saves them into a brand-new session and still binds
    //    the window to the requested one, so nothing the user had open is lost (W4).
    const strayPage = await openWindow(strayUrl);
    await strayPage.waitForURL(strayUrl, { timeout: 20_000 });
    // A plain web page has no chrome.* API, so the window id comes from the worker.
    const winC = (await worker.evaluate(
      (url) => chrome.tabs.query({ url }).then((ts) => ts[0]?.windowId as number),
      strayUrl,
    ))!;
    const managerC = await newPage(EXT_MANAGER(extId), () =>
      worker.evaluate(
        async ({ windowId, url }) => (await chrome.tabs.create({ windowId, url })).id,
        { windowId: winC, url: EXT_MANAGER(extId) },
      ),
    );
    await managerC.waitForSelector('.manager', { timeout: 20_000 });
    const stashed = await send(managerC, { type: 'LOAD_SESSION', sessionId: sidA, strays: 'new' });
    expect(stashed).toMatchObject({ ok: true });
    expect(stashed.data.savedSessionId).toBeTruthy();
    expect(stashed.data.savedSessionId).not.toBe(sidA);
    expect(await tabsOf(stashed.data.savedSessionId)).toEqual([strayUrl]);
    const bindingsC = (await managerC.evaluate(
      async () => (await chrome.storage.local.get('windowBindings')).windowBindings,
    )) as { windowId: number; sessionId: string }[];
    expect(bindingsC.find((b) => b.windowId === winC)?.sessionId).toBe(sidA);

    // 8. A restart clears every binding (W10) and opens nothing on its own: the tab count can
    //    only stay the same or shrink. Comparing before/after keeps Chrome's session restore out
    //    of the assertion, which is environment-dependent.
    const httpCount = (page: Page) =>
      page.evaluate(() =>
        chrome.tabs.query({}).then((ts) => ts.filter((t) => (t.url ?? '').startsWith('http')).length),
      );
    const beforeQuit = await httpCount(managerC);
    expect(beforeQuit).toBeGreaterThan(0);
    await context.close();

    const relaunched = await launch(profileDir);
    try {
      const [sw2] = relaunched.serviceWorkers();
      const worker2 = sw2 ?? (await relaunched.waitForEvent('serviceworker', { timeout: 30_000 }));
      const extId2 = new URL(worker2.url()).host;
      const manager = await relaunched.newPage();
      await manager.goto(EXT_MANAGER(extId2));
      await manager.waitForSelector('.manager', { timeout: 20_000 });
      const bindings = await manager.evaluate(
        async () => (await chrome.storage.local.get('windowBindings')).windowBindings,
      );
      expect(bindings).toEqual([]);
      expect(await httpCount(manager)).toBeLessThanOrEqual(beforeQuit);
    } finally {
      await relaunched.close();
    }
  } finally {
    await context.close().catch(() => undefined);
    rmSync(profileDir, { recursive: true, force: true });
  }
});

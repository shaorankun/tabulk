import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync } from 'fs';
import { loadSession } from './support';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const API = 'http://localhost:3000';
const FIXTURE = [
  { title: 'E2E A', url: 'https://example.com/e2e-a' },
  { title: 'E2E B', url: 'https://example.com/e2e-b' },
  { title: 'E2E C', url: 'https://example.com/e2e-c' },
];

async function api(path: string, init?: RequestInit) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers ?? {}) };
  const res = await fetch(`${API}${path}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body };
}

  test('capture/close/restore missing via real Chrome + local backend', async () => {
  const uid = Date.now();
  const email = `e2e_${uid}@test.com`;
  const password = 'password123';

  const reg = await api('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  expect(reg.status).toBe(201);
  const token = (reg.body as { accessToken: string }).accessToken;
  const auth = { Authorization: `Bearer ${token}` };

  const sess = await api('/sessions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'E2E session' }),
  });
  const sessionId = (sess.body as { id: string }).id;

  const grp = await api(`/sessions/${sessionId}/groups`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Synced' }),
  });
  const groupId = (grp.body as { id: string }).id;
  for (const t of FIXTURE) {
    await api(`/groups/${groupId}/tabs`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ title: t.title, url: t.url }),
    });
  }

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-e2e-'));
  const context: BrowserContext = await chromium.launchPersistentContext(
    profileDir,
    {
      channel: 'chromium',
      headless: false,
      args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
      viewport: { width: 1280, height: 800 },
    },
  );
  try {
    const [sw] = context.serviceWorkers();
    const worker = sw ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }));
    const extId = new URL(worker.url()).host;

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extId}/src/popup/index.html`);

    const loginRes = await popup.evaluate(async ({ email, password }) => {
      return await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, (res: any) =>
          resolve(res),
        );
      });
    }, { email, password });
    expect(loginRes).toMatchObject({ ok: true });

    const tabs: Awaited<ReturnType<typeof context.newPage>>[] = [];
    for (const t of FIXTURE) tabs.push(await context.newPage());

    for (let i = 0; i < FIXTURE.length; i++) {
      await tabs[i].goto(FIXTURE[i].url);
    }

    // Loading the session replaces the old `CAPTURE_NOW { sessionId }`: a load captures the
    // outgoing window and binds the session (W2/W3), and CAPTURE_NOW no longer takes a session
    // id. The three fixture URLs are already the session's rows, so the load keeps every tab,
    // closes none and opens none - it only binds and captures the window into the session.
    const load = await loadSession(popup, sessionId, 'merge');
    expect(load).toMatchObject({ closed: 0, opened: 0, reused: FIXTURE.length });

    const afterSave = (await api(`/sessions/${sessionId}`, { headers: auth })).body as {
      groups: { tabs: { url: string }[] }[];
    };
    const savedUrls = afterSave.groups.flatMap((g) => g.tabs.map((t) => t.url));
    for (const t of FIXTURE) expect(savedUrls).toContain(t.url);

    for (const p of tabs) await p.close();
    await new Promise((r) => setTimeout(r, 500));

    const popup2 = await context.newPage();
    await popup2.goto(`chrome-extension://${extId}/src/popup/index.html`);
    const restore = await popup2.evaluate(async ({ sessionId }) => {
      return await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'RESTORE', sessionId, mode: 'missing' } as any, (res: any) =>
          resolve(res),
        );
      });
    }, { sessionId });
    expect(restore).toMatchObject({ ok: true });

    await new Promise((r) => setTimeout(r, 3000));
    const pages = context.pages();
    const openUrls = pages.map((p) => p.url());
    for (const t of FIXTURE) expect(openUrls).toContain(t.url);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});
  test('a Chrome group survives capture into the backend session, and a move follows it', async () => {
    const uid = Date.now();
    const email = `e2e_group_${uid}@test.com`;
    const password = 'password123';

    const reg = await api('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    expect(reg.status).toBe(201);
    const token = (reg.body as { accessToken: string }).accessToken;
    const auth = { Authorization: `Bearer ${token}` };

    const sess = await api('/sessions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ name: 'E2E group session' }),
    });
    const sessionId = (sess.body as { id: string }).id;

    const dist = path.resolve(__dirname, '../dist');
    const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-e2e-grp-'));
    const context: BrowserContext = await chromium.launchPersistentContext(
      profileDir,
      {
        channel: 'chromium',
        headless: false,
        args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
        viewport: { width: 1280, height: 800 },
      },
    );
    try {
      const [sw] = context.serviceWorkers();
      const worker = sw ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }));
      const extId = new URL(worker.url()).host;

      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${extId}/src/popup/index.html`);
      const loginRes = await popup.evaluate(async ({ email, password }) => {
        return await new Promise((resolve) => {
          chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, (res: any) =>
            resolve(res),
          );
        });
      }, { email, password });
      expect(loginRes).toMatchObject({ ok: true });

      const tabs: Awaited<ReturnType<typeof context.newPage>>[] = [];
      for (const t of FIXTURE) tabs.push(await context.newPage());
      for (let i = 0; i < FIXTURE.length; i++) await tabs[i].goto(FIXTURE[i].url);

      // Real Chrome group ids, resolved from the window the pages live in.
      const { windowId, tabIds } = await popup.evaluate(async () => {
        const w = await chrome.windows.getCurrent();
        const t = await chrome.tabs.query({ windowId: w.id });
        return {
          windowId: w.id ?? -1,
          tabIds: t.filter((x) => x.url && x.url.includes('example.com')).map((x) => x.id!),
        };
      });
      expect(tabIds).toHaveLength(FIXTURE.length);

      // Reads Chrome's own view of the window: the groups it holds and the real
      // groupId on each fixture tab. Asserted before every capture, because without
      // it this test would also pass if Chrome had silently created no groups at all
      // and the backend assertions ran against an empty title map.
      const chromeState = async () =>
        popup.evaluate(async () => {
          const w = await chrome.windows.getCurrent();
          const [groups, t] = await Promise.all([
            chrome.tabGroups.query({ windowId: w.id }),
            chrome.tabs.query({ windowId: w.id }),
          ]);
          return {
            groups: groups.map((g) => ({ id: g.id, title: g.title })),
            tabs: t
              .filter((x) => x.url && x.url.includes('example.com'))
              .map((x) => ({ url: x.url, groupId: x.groupId, title: x.title })),
          };
        });

      // chrome.tabGroups has no create(): the API exposes only get/query/update/move,
      // and a group comes into existence by grouping tabs into it. Chrome also deletes
      // a group the moment its last tab leaves, so a group cannot be made empty first
      // and filled later - the second group has to be created out of the moved tab.
      const researchId = await popup.evaluate(async ({ tabId }) => {
        const g = await chrome.tabs.group({ tabIds: [tabId] });
        await chrome.tabGroups.update(g, { title: 'Research' });
        return g;
      }, { tabId: tabIds[0] });

      const before = await chromeState();
      const research = before.groups.find((g) => g.title === 'Research');
      expect(research, 'Chrome must really hold a group titled Research').toBeDefined();
      expect(research!.id).toBe(researchId);
      expect(
        before.tabs.find((t) => t.url === FIXTURE[0].url)!.groupId,
        'the tab must really be a member of that group in Chrome',
      ).toBe(researchId);
      expect(
        before.tabs.filter((t) => t.url !== FIXTURE[0].url).map((t) => t.groupId),
        'the other two tabs are ungrouped, so their groupId is TAB_GROUP_ID_NONE',
      ).toEqual([-1, -1]);

      // The empty session is bound and the outgoing window captured in one step: with no target
      // urls yet, all three tabs are strays and 'merge' saves them into this session (W3),
      // carrying each tab's Chrome group title. This replaces `CAPTURE_NOW { sessionId }`.
      const load = await loadSession(popup, sessionId, 'merge');
      expect(load).toMatchObject({ closed: 0, opened: 0 });

      // One read is enough, and this is why: CAPTURE_NOW awaits the backend's
      // transaction before it answers, and nothing after it can move a row between
      // groups. The embed worker that lands ~100ms later only writes the embedding
      // column, so polling would be waiting on a field this test never reads.
      const afterSync = (await api(`/sessions/${sessionId}`, { headers: auth })).body as {
        groups: { name: string; tabs: { url: string }[] }[];
      };
      const names = afterSync.groups.map((g) => g.name);
      expect(names, 'the Chrome group title must reach the backend').toContain('Research');
      expect(names, 'an ungrouped tab still lands in Synced').toContain('Synced');
      // Sorted on both sides: the backend reads the session with no orderBy on
      // groups or tabs, so row order inside a group is not part of the contract.
      // Membership is still pinned exactly.
      const urlsIn = (name: string) =>
        (afterSync.groups.find((g) => g.name === name)?.tabs ?? []).map((t) => t.url).sort();
      expect(urlsIn('Research')).toEqual([FIXTURE[0].url]);
      expect(urlsIn('Synced')).toEqual([FIXTURE[1].url, FIXTURE[2].url].sort());

      // Now drag the same tab to another Chrome group and sync again. This is the case
      // the title/favicon diff cannot see: nothing about the tab itself changed.
      const docsId = await popup.evaluate(async ({ tabId }) => {
        const g = await chrome.tabs.group({ tabIds: [tabId] });
        await chrome.tabGroups.update(g, { title: 'Docs' });
        return g;
      }, { tabId: tabIds[0] });

      const afterMoveInChrome = await chromeState();
      const docsInChrome = afterMoveInChrome.groups.find((g) => g.title === 'Docs');
      expect(docsInChrome, 'Chrome must really hold a group titled Docs').toBeDefined();
      expect(docsInChrome!.id).toBe(docsId);
      expect(
        afterMoveInChrome.tabs.find((t) => t.url === FIXTURE[0].url)!.groupId,
        'the tab must have left Research in Chrome, not just in the backend',
      ).toBe(docsId);
      expect(
        afterMoveInChrome.groups.map((g) => g.title),
        'Chrome destroys a group whose last tab left, so Research is gone there',
      ).not.toContain('Research');

      const captured2 = await popup.evaluate(async () => {
        return await new Promise((resolve) => {
          chrome.runtime.sendMessage({ type: 'CAPTURE_NOW' } as any, (res: any) => resolve(res));
        });
      });
      // added 0 proves all three URLs were already known, so the tab can only have
      // arrived at Docs through the move path and not by being re-added. The backend
      // answers duplicates = (known rows it was given) = exactly the one moved tab;
      // a dropped move sends an empty payload and would answer 0 here.
      expect(captured2).toMatchObject({
        ok: true,
        data: { added: 0, duplicates: 1, total: FIXTURE.length },
      });

      const afterMove = (await api(`/sessions/${sessionId}`, { headers: auth })).body as {
        groups: { name: string; tabs: { url: string }[] }[];
      };
      const urlsInAfter = (name: string) =>
        (afterMove.groups.find((g) => g.name === name)?.tabs ?? []).map((t) => t.url).sort();
      const docs = afterMove.groups.find((g) => g.name === 'Docs');
      expect(docs, 'the move must create the Docs group').toBeDefined();
      expect(urlsInAfter('Docs')).toEqual([FIXTURE[0].url]);
      expect(
        afterMove.groups.find((g) => g.name === 'Research')?.tabs,
        'the backend keeps the emptied group rather than deleting it',
      ).toHaveLength(0);
      // No groupTitle is no information, not a move to Synced: the two tabs that
      // were never grouped are known rows and must have stayed exactly where they were.
      expect(urlsInAfter('Synced')).toEqual([FIXTURE[1].url, FIXTURE[2].url].sort());

      // The real discriminator for that invariant, and the reason the line above is
      // not enough. Those two tabs were ALREADY in Synced, so "stayed put" and
      // "moved to Synced" are the same observable outcome there and every broken rule
      // passes. Only a KNOWN tab sitting in a named group tells them apart, so the tab
      // leaves Docs in Chrome and its title changes: the next capture then reports a
      // row whose groupTitle is absent while the backend still says Docs, and it does
      // reach the backend (a changed title forces a refresh) instead of being filtered
      // out client-side. That single arrangement discriminates both layers: the
      // extension must not synthesise a group, and the backend must not read an absent
      // group as Synced.
      await popup.evaluate(async ({ tabId }) => {
        await chrome.tabs.ungroup(tabId);
      }, { tabId: tabIds[0] });

      const afterUngroup = await chromeState();
      const ungrouped = afterUngroup.tabs.find((t) => t.url === FIXTURE[0].url)!;
      expect(
        ungrouped.groupId,
        'Chrome must really see the tab as ungrouped (TAB_GROUP_ID_NONE = -1)',
      ).toBe(-1);
      expect(
        afterUngroup.groups.map((g) => g.title),
        'Chrome destroys a group whose last tab left, so Docs is gone there too',
      ).not.toContain('Docs');

      const RENAMED = 'E2E A renamed';
      await tabs[0].evaluate((title) => {
        document.title = title;
      }, RENAMED);
      // Chrome feeds the tab title from the renderer, so wait for its own view rather
      // than hoping the next read already has it.
      await expect
        .poll(async () => {
          const state = await chromeState();
          return state.tabs.find((t) => t.url === FIXTURE[0].url)?.title ?? '';
        }, { timeout: 10_000, message: 'Chrome must report the renamed tab before capture' })
        .toBe(RENAMED);

      const captured3 = await popup.evaluate(async () => {
        return await new Promise((resolve) => {
          chrome.runtime.sendMessage({ type: 'CAPTURE_NOW' } as any, (res: any) => resolve(res));
        });
      });
      // The changed title makes this a known row being refreshed, not a no-op: it is
      // sent with the groupTitle key OMITTED (capture drops it for an ungrouped tab),
      // so `target` on the backend is genuinely undefined here.
      expect(captured3).toMatchObject({ ok: true, data: { added: 0, duplicates: 1 } });

      const afterUngroupSync = (await api(`/sessions/${sessionId}`, { headers: auth })).body as {
        groups: { name: string; tabs: { url: string; title: string }[] }[];
      };
      const tabsFinal = (name: string) => afterUngroupSync.groups.find((g) => g.name === name)?.tabs ?? [];
      const urlsFinal = (name: string) => tabsFinal(name).map((t) => t.url).sort();
      // An absent groupTitle is no information: the backend keeps the row where it was
      // instead of resetting it to Synced.
      expect(
        urlsFinal('Docs'),
        'an absent groupTitle is no information: the known row stays in Docs',
      ).toEqual([FIXTURE[0].url]);
      expect(
        tabsFinal('Docs').find((t) => t.url === FIXTURE[0].url)?.title,
        'the refresh itself must still land, so the row really did reach the backend',
      ).toBe(RENAMED);
      expect(
        urlsFinal('Synced'),
        'and the absent groupTitle never scatters the others back to Synced',
      ).toEqual([FIXTURE[1].url, FIXTURE[2].url].sort());
    } finally {
      await context.close();
      rmSync(profileDir, { recursive: true, force: true });
    }
  });
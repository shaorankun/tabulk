import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync } from 'fs';
import { loadSession } from './support';
import { CHROME_GROUP_COLORS, groupColorIndex } from '../src/shared/tabGroupColor';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API = 'http://localhost:3000';

const W1 = 'https://example.com/sort-work-1';
const W2 = 'https://example.com/sort-work-2';
const R1 = 'https://example.com/sort-read-1';
const R2 = 'https://example.com/sort-read-2';
const PINNED = 'https://example.com/sort-pinned';
const LOOSE = 'https://example.com/sort-loose';
const SESSION_URLS = [W1, W2, R1, R2];

async function api(p: string, init?: RequestInit) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers ?? {}) };
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body };
}

/** Registers a user and seeds two stored groups through the sync endpoint. */
async function seed(email: string) {
  const password = 'password123';
  const reg = await api('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };
  const sess = await api('/sessions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Sort spec' }),
  });
  expect(sess.status).toBe(201);
  const sid = (sess.body as { id: string }).id;
  const nowIso = new Date().toISOString();
  // Real TLD on purpose: the sync DTO is @IsUrl() with require_tld.
  const sync = await api(`/sessions/${sid}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      tabs: [
        { title: 'Work 1', url: W1, groupTitle: 'Work', lastAccessedAt: nowIso },
        { title: 'Work 2', url: W2, groupTitle: 'Work', lastAccessedAt: nowIso },
        { title: 'Read 1', url: R1, groupTitle: 'Reading', lastAccessedAt: nowIso },
        { title: 'Read 2', url: R2, groupTitle: 'Reading', lastAccessedAt: nowIso },
      ],
    }),
  });
  expect(sync.status).toBe(200);
  const detail = await api(`/sessions/${sid}`, { headers: auth });
  const groups = (detail.body as { groups: { id: string; name: string }[] }).groups;
  return { email, password, sid, groups };
}

/** Boots a fresh profile, logs the popup in and loads `sid` into the popup's window. */
async function boot(email: string, password: string, sid?: string) {
  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-sort-'));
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
      new Promise<any>((r) =>
        chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, r),
      ),
    { email, password },
  );
  expect(login).toMatchObject({ ok: true });
  if (sid) await loadSession(popup, sid);
  return { context, profileDir, popup };
}

const sort = (popup: any, sessionId: string) =>
  popup.evaluate(
    async (id: string) =>
      new Promise<any>((r) =>
        chrome.runtime.sendMessage({ type: 'SORT_SESSION', sessionId: id } as any, r),
      ),
    sessionId,
  );

test('sorts the open window to the session order without reloading', async () => {
  test.setTimeout(180_000);
  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const { email, password, sid, groups } = await seed(`sort_${uid}@test.com`);
  const { context, profileDir, popup } = await boot(email, password, sid);

  try {
    // Scramble: reading before work, w2 sitting in the Reading group, plus a pinned stray and a
    // stray in its own group - the state a long-lived window drifts into.
    await popup.evaluate(
      async ({ w2Url, r1Url, r2Url, pinnedUrl, looseUrl }) => {
        const tabs = await chrome.tabs.query({});
        const idOf = (u: string) => tabs.find((t) => t.url === u)!.id!;
        const reading = (await chrome.tabGroups.query({})).find((g) => g.title === 'Reading')!;
        await chrome.tabs.move([idOf(r1Url), idOf(r2Url)], { index: 0 });
        await chrome.tabs.group({ tabIds: [idOf(w2Url)], groupId: reading.id });
        const pinned = await chrome.tabs.create({ url: pinnedUrl, active: false });
        await chrome.tabs.update(pinned.id!, { pinned: true });
        const loose = await chrome.tabs.create({ url: looseUrl, active: false });
        const looseGroup = await chrome.tabs.group({
          tabIds: [loose.id!],
          createProperties: { windowId: pinned.windowId },
        });
        await chrome.tabGroups.update(looseGroup, { title: 'Loose', color: 'cyan' });
      },
      { w2Url: W2, r1Url: R1, r2Url: R2, pinnedUrl: PINNED, looseUrl: LOOSE },
    );

    // tabs.create resolves before the navigation commits, so wait for the real urls.
    await expect
      .poll(() =>
        popup.evaluate(
          async (url) => (await chrome.tabs.query({})).filter((t) => t.url === url).length,
          LOOSE,
        ),
      )
      .toBe(1);

    const before: { url: string; pinned: boolean; groupId: number }[] = await popup.evaluate(async () =>
      (await chrome.tabs.query({})).map((t) => ({
        url: t.url ?? '',
        pinned: t.pinned === true,
        groupId: t.groupId ?? -1,
      })),
    );
    const unpinnedBefore = before.filter((t) => !t.pinned);
    const expectedMoved = unpinnedBefore.length;
    // The engine counts every group block it reconciles, strays included (the Loose group is
    // re-titled/coloured with the values it already has), so read the count off the live window.
    const expectedGrouped = new Set(
      unpinnedBefore.filter((t) => t.groupId !== -1).map((t) => t.groupId),
    ).size;
    const expectedStrays = unpinnedBefore.filter((t) => !SESSION_URLS.includes(t.url)).length;
    const looseColor = await popup.evaluate(
      async () => (await chrome.tabGroups.query({})).find((g) => g.title === 'Loose')!.color,
    );

    const workPage = context.pages().find((p) => p.url() === W1)!;
    await workPage.evaluate(() => {
      (window as any).__sortProbe = 'kept';
    });

    const res = await sort(popup, sid);
    expect(res).toEqual({
      ok: true,
      data: { moved: expectedMoved, grouped: expectedGrouped, strays: expectedStrays, style: 'native' },
    });

    const tabs: { id: number; url: string; pinned: boolean; groupId: number }[] = await popup.evaluate(
      async () =>
        (await chrome.tabs.query({})).map((t) => ({
          id: t.id!,
          url: t.url ?? '',
          pinned: t.pinned === true,
          groupId: t.groupId ?? -1,
        })),
    );
    const urls = tabs.map((t) => t.url);
    expect(tabs[0]).toMatchObject({ pinned: true, url: PINNED });
    expect(urls.slice(1, 5)).toEqual([W1, W2, R1, R2]);
    // WS5: a stray group follows the session blocks (its tabs stay together), and the ungrouped
    // strays go last, keeping the relative order they had.
    expect(urls[5]).toBe(LOOSE);
    expect(urls.slice(6)).toEqual(
      unpinnedBefore
        .filter((t) => t.groupId === -1 && !SESSION_URLS.includes(t.url))
        .map((t) => t.url),
    );

    const chromeGroups: { id: number; title: string; color: string }[] = await popup.evaluate(
      async () =>
        (await chrome.tabGroups.query({})).map((g) => ({ id: g.id, title: g.title ?? '', color: g.color })),
    );
    const only = (title: string) => chromeGroups.filter((g) => g.title === title);
    expect(only('Work')).toHaveLength(1);
    expect(only('Reading')).toHaveLength(1);
    expect(only('Loose')).toHaveLength(1);
    const members = (gid: number) => tabs.filter((t) => t.groupId === gid).map((t) => t.url);
    expect(members(only('Work')[0].id)).toEqual([W1, W2]);
    expect(members(only('Reading')[0].id)).toEqual([R1, R2]);
    expect(members(only('Loose')[0].id)).toEqual([LOOSE]);
    expect(only('Loose')[0].color).toBe(looseColor);
    expect(only('Work')[0].color).toBe(
      CHROME_GROUP_COLORS[groupColorIndex(groups.find((g) => g.name === 'Work')!.id)],
    );
    expect(only('Reading')[0].color).toBe(
      CHROME_GROUP_COLORS[groupColorIndex(groups.find((g) => g.name === 'Reading')!.id)],
    );

    // Nothing was reloaded: the page variable survives, and so does the page.
    expect(workPage.url()).toBe(W1);
    expect(await workPage.evaluate(() => (window as any).__sortProbe)).toBe('kept');

    // A second sort is a no-op through the reuse path: order and group ids stay identical.
    const idsBefore = new Map(chromeGroups.map((g) => [g.title, g.id]));
    expect((await sort(popup, sid)).ok).toBe(true);
    const afterSecond: { url: string; groupId: number }[] = await popup.evaluate(async () =>
      (await chrome.tabs.query({})).map((t) => ({ url: t.url ?? '', groupId: t.groupId ?? -1 })),
    );
    expect(afterSecond.map((t) => t.url)).toEqual(urls);
    const chromeGroups2: { id: number; title: string }[] = await popup.evaluate(async () =>
      (await chrome.tabGroups.query({})).map((g) => ({ id: g.id, title: g.title ?? '' })),
    );
    for (const [title, id] of idsBefore) {
      expect(chromeGroups2.find((g) => g.title === title)?.id).toBe(id);
    }
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test('a dormant session is refused, not loaded', async () => {
  test.setTimeout(120_000);
  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const { email, password, sid } = await seed(`sort_dormant_${uid}@test.com`);
  const { context, profileDir, popup } = await boot(email, password);
  try {
    expect(await sort(popup, sid)).toEqual({ ok: false, error: 'session-not-loaded' });
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

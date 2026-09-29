import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync } from 'fs';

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

    const captured = await popup.evaluate(async ({ sessionId }) => {
      return await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'CAPTURE_NOW', sessionId } as any, (res: any) => resolve(res));
      });
    }, { sessionId });
    expect(captured).toMatchObject({ ok: true });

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
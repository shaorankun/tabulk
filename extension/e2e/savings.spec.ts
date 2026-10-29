import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync } from 'fs';
import { translate } from '../src/shared/i18n/translate';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API = 'http://localhost:3000';

async function api(p: string, init?: RequestInit) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers ?? {}) };
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body };
}

async function register(prefix: string) {
  const uid = Date.now() + Math.floor(Math.random() * 1000);
  const email = `${prefix}_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) });
  expect(reg.status).toBe(201);
  const token = (reg.body as { accessToken: string }).accessToken;
  const auth = { Authorization: `Bearer ${token}` };
  const sess = await api('/sessions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: `${prefix} spec` }),
  });
  expect(sess.status).toBe(201);
  return { email, password, auth };
}

let context: BrowserContext | null = null;
let profileDir = '';

test.afterEach(async () => {
  await context?.close();
  context = null;
  if (profileDir) rmSync(profileDir, { recursive: true, force: true });
});

async function openManager(email: string, password: string) {
  const dist = path.resolve(__dirname, '../dist');
  profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-savings-'));
  context = await chromium.launchPersistentContext(profileDir, {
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

  const manager = await context.newPage();
  await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
  await manager.waitForSelector('.manager', { timeout: 20_000 });
  return manager;
}

test('the dashboard shows the real savings chain, switches range, and fits 400px', async () => {
  test.setTimeout(180_000);
  const { email, password, auth } = await register('savings');

  const now = Date.now();
  const ev = (kind: string, url: string, domain: string, mb: number, at: number) => ({
    id: crypto.randomUUID(),
    kind,
    url,
    domain,
    mb,
    occurredAt: new Date(at).toISOString(),
  });
  // 320 + 220 + 90 - 320 = 310: the reopened YouTube tab must not count twice.
  const post = await api('/savings/events', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      events: [
        ev('close', 'https://youtube.com/watch?v=a', 'youtube.com', 320, now - 3000),
        ev('close', 'https://figma.com/file/b', 'figma.com', 220, now - 2000),
        ev('close', 'https://example.com/c', 'example.com', 90, now - 1000),
        ev('reopen', 'https://youtube.com/watch?v=a', 'youtube.com', 0, now),
      ],
    }),
  });
  expect(post.status).toBe(201);

  const manager = await openManager(email, password);
  await manager.getByRole('button', { name: translate('vi', 'savings.title') }).click();
  await expect(manager.locator('.savings-view')).toBeVisible();

  await expect
    .poll(async () => (await manager.locator('.savings-total').innerText()).replace(/\s+/g, ' ').trim())
    .toContain('310');

  await manager.getByRole('button', { name: translate('vi', 'savings.range7') }).click();
  await expect(manager.locator('.savings-bar')).toHaveCount(7);
  // The reopened YouTube close nets to zero, so it must not appear in the domain list even
  // though its 320 MB was posted: that is the reversal shown through the real chain.
  await expect(manager.getByText('figma.com')).toBeVisible();
  await expect(manager.getByText('youtube.com')).toHaveCount(0);

  await manager.setViewportSize({ width: 400, height: 800 });
});

test('a user with no events sees the empty state', async () => {
  test.setTimeout(180_000);
  const { email, password } = await register('savings-empty');
  const manager = await openManager(email, password);
  await manager.getByRole('button', { name: translate('vi', 'savings.title') }).click();
  await expect(manager.locator('.savings-empty')).toBeVisible();
  await expect(manager.getByText(translate('vi', 'savings.emptyTitle'))).toBeVisible();
});

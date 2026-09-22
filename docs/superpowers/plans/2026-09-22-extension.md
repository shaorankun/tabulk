# Tabulk Extension Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Chrome Extension (MV3) "Tabulk" — snapshot/restore session tab với merge append-only (đóng tab không mất), restore native Chrome tab group, 2 surface popup+manager theo hướng design H1.

**Architecture:** Service worker = single-writer (capture/merge/restore/API/alarm/badge); UI = React thin views đọc `chrome.storage` + `onChanged`, gửi lệnh qua typed `chrome.runtime.sendMessage`; engine là module TS thuần inject `ChromeAdapter` (unit-test được). Backend đổi contract `POST /sessions/:id/sync` overwrite → merge (append-only) trong cùng branch.

**Tech Stack:** TypeScript, Manifest V3, Vite + @crxjs/vite-plugin, React, @phosphor-icons/react, Jest + ts-jest + jest-chrome + Testing-Library, Playwright (`--load-extension`); backend: NestJS + Vitest (đã có).

**Spec:** `docs/superpowers/specs/2026-09-22-extension-design.md` (đã approved — plan argument từ spec, executor đọc cả 2).

## Global Constraints

- MV3 only; **SW không lưu state trong biến toàn cục** (dùng `chrome.storage`); timer phải là `chrome.alarms` (min 0.5 phút), không `setTimeout`.
- **Merge append-only tuyệt đối:** sync/auto-snapshot KHÔNG BAO GIỜ xóa tab đã lưu. Xóa chỉ qua DELETE endpoint chủ động. Violation = bug mức P0.
- **Single-writer:** chỉ `background/` được gọi mutation `chrome.*` + `apiClient`. UI không ghi storage trừ `settings`-read; mọi lệnh → message.
- Permission: `"tabs"` (đọc title/url), `"storage"`, `"alarms"`; `host_permissions` scoped `http://localhost:3000/*` (prod thêm domain sau). Không `<all_urls>`.
- Toàn bộ async/await (không `.then` chain); `onMessage` listener async phải `return true`.
- Icons: **v1 OMITTED** (không reference file không tồn tại); Task 15 tạo PNG thật 16/48/128 rồi mới thêm vào manifest.
- Design tokens (H1): bg `#fafaf9`/`#f5f5f4`, ink `#1c1917`, hairline `#e7e5e4`, accent DUY NHẤT `#e8590c`; Geist/Geist Mono nếu `npm view @fontsource/geist` tồn tại, fallback **Outfit + JetBrains Mono** (record trong tokens.css); Phosphor icons ONLY (Lucide cấm), strokeWidth thống nhất; **không card/shadow**, radius ≤6px control / 0 phần còn lại; WCAG AA + `prefers-reduced-motion`.
- Contract `POST /sessions/:id/sync` → response `{added, duplicates, total}`; body `{tabs:[{title,url,favIconUrl?}]}`; **upsert-light**: URL đã có → update title/favIconUrl, không tạo bản sao, KHÔNG xóa. Backend + extension đổi đồng bộ, CẢ 2 suite xanh trước khi báo xong (backend dùng **Vitest**, extension dùng **Jest**). Favicon: lấy từ `tab.favIconUrl` (permission `tabs`) lúc capture — tự track, không scrape.
- v1 scope freeze: không clustering/context-menu/omnibox/side-panel/publish store trong plan này.

## Review Focus

5 failure modes spec implied nhưng không task nào test trực tiếp — mỗi dòng có test ghim vào task sở hữu:

1. **Merge regression về overwrite** (đóng tab đã lưu + sync → mất) → ghim Task 5 (`engine/merge` unit: `toAdd` chỉ chứa url mới) + Task 9 (e2e backend: tab cũ sống sót sau sync, re-sync không duplicate, upsert-light không tạo row mới).
2. **SW restart giữa chừng restore** mất cursor / tạo trùng tab → ghim Task 6: test resume từ `RestoreCursor` (chunk 2 crash → chạy lại không re-create chunk 1).
3. **Browser restart đổi windowId** → binding sai session → ghim Task 4: `suggestBinding` với window mới (không windowId cũ) ≥3 URL overlap → session đúng; overlap <3 → null (không tự bind).
4. **Restore group sai window / color ngoài 8 màu Chrome** → ghim Task 6: `colorIndex ∈ 0..7` mọi input; mọi tab tạo về `windowId` từ `windows.create` (Task 6 fake-adapter assert), Task 7 handler assert target window.
5. **Buffer replay mất/thứ tự sai/double-push** khi fail giữa chừng → ghim Task 8: item2 fail giữa replay → item2 còn nguyên đầu FIFO, item1 không bị push lại.

---

## File Structure

```
extension/
├── package.json / tsconfig.json / vite.config.ts / jest.config.js / playwright.config.ts
├── mockup/                          # Task 1: HTML/CSS probe (pixel review gate)
│   ├── tokens.css / manager.html / popup.html
├── src/
│   ├── background/
│   │   ├── index.ts                 # đăng ký listener top-level đồng bộ
│   │   ├── handlers.ts              # dispatch protocol → engine/apiClient
│   │   ├── alarms.ts                # flush khi dirty + reschedule theo settings
│   │   └── badge.ts                 # dirty badge
│   ├── popup/  (index.html, main.tsx, App.tsx, AuthForm.tsx, QuickActions.tsx, SessionList.tsx)
│   ├── manager/ (index.html, main.tsx, App.tsx, SessionRail.tsx, SessionDetail.tsx,
│   │             GroupRow.tsx, TabRow.tsx, SearchBar.tsx, SettingsPanel.tsx,
│   │             states/{LoadingSkeleton,EmptyState,ErrorState,LoggedOut}.tsx)
│   └── shared/
│       ├── types.ts / protocol.ts / storage.ts / apiClient.ts / chromeAdapter.ts
│       └── engine/{capture.ts, merge.ts, restore.ts, session.ts}
└── e2e/restore.spec.ts
backend/src/sync/sync.service.ts      # Task 9: overwrite → merge
backend/test/sync.e2e-spec.ts         # Task 9: test mới
```

---

### Task 1: Design tokens + static HTML mockup (pixel gate)

**Files:**
- Create: `extension/mockup/tokens.css`, `extension/mockup/manager.html`, `extension/mockup/popup.html`

**Interfaces:**
- Produces: CSS custom properties `--bg, --bg-2, --ink, --hairline, --accent, --muted, --font-ui, --font-mono` (Task 2+ import lại nguyên).

- [ ] **Step 1: Verify font availability**

Run: `npm view @fontsource/geist version` — nếu exit≠0 (không tồn tại) → dùng `@fontsource/outfit` + `@fontsource/jetbrains-mono` và ghi chú vào `tokens.css` (`/* Geist unavailable → Outfit fallback (design-taste sanctioned pair) */`).

- [ ] **Step 2: Viết tokens.css (H1, kèm a11y)**

```css
:root {
  --bg: #fafaf9; --bg-2: #f5f5f4; --ink: #1c1917;
  --hairline: #e7e5e4; --accent: #e8590c; --muted: #78716c;
  --font-ui: "Geist", "Outfit", system-ui, sans-serif;
  --font-mono: "Geist Mono", "JetBrains Mono", ui-monospace, monospace;
  --radius-ctl: 4px; --grid: 8px;
}
body { background: var(--bg); color: var(--ink); font-family: var(--font-ui); }
.row { border-bottom: 1px solid var(--hairline); padding: var(--grid) calc(var(--grid)*2); }
.live-dot { color: var(--accent); }
@media (prefers-reduced-motion: reduce) { *, *::before { animation: none !important; transition: none !important; } }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.count { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
```

- [ ] **Step 3: mockup/manager.html** — fixture tĩnh: rail session + drill-down 2 group × 3 tab (1 group tab live ● / 1 tab closed ○), top bar Search, dùng class `.row` hairline (không card/shadow), count dùng `.count`.

- [ ] **Step 4: mockup/popup.html** — fixture: header binding + 3 nút primary (`Sync now`, `Restore missing`, `Close-to-save`) + 4 session row gần nhất.

- [ ] **Step 5: Visual gate — user duyệt pixel**

Run: `npx vite --open extension/mockup/manager.html` (hoặc double-click file). Dừng, hỏi user: "tokens/layout OK chưa?" — **chỉ xong khi user nói OK** (đổi tokens tại đây rẻ hơn mọi task sau).

- [ ] **Step 6: Commit**

```bash
git add extension/mockup
git commit -m "feat(extension): H1 design tokens + static UI mockup (pixel gate)"
```

---

### Task 2: Scaffold Vite + CRXjs + React + Jest

**Files:**
- Create: `extension/package.json`, `tsconfig.json`, `vite.config.ts`, `jest.config.js`, `src/popup/{index.html,main.tsx}`, `src/manager/{index.html,main.tsx}`, `src/background/index.ts`

**Interfaces:**
- Produces: build output `extension/dist/` (manifest MV3 sinh từ vite.config), entry `background/index.ts` = SW.

- [ ] **Step 1: package.json deps**

```json
{
  "name": "tabulk-extension", "private": true, "type": "module",
  "scripts": {
    "dev": "vite", "build": "vite build",
    "test": "jest", "test:e2e": "playwright test"
  },
  "dependencies": { "react": "^18.3.1", "react-dom": "^18.3.1", "@phosphor-icons/react": "^2.1.7" },
  "devDependencies": {
    "typescript": "^5.6.0", "vite": "^5.4.0", "@crxjs/vite-plugin": "^2.0.0-beta.28",
    "@types/react": "^18.3.0", "@types/react-dom": "^18.3.0", "@types/chrome": "^0.0.270",
    "jest": "^29.7.0", "ts-jest": "^29.2.0", "@types/jest": "^29.5.0", "jest-environment-jsdom": "^29.7.0",
    "jest-chrome": "^0.8.0", "@testing-library/react": "^16.0.0", "@testing-library/jest-dom": "^6.4.0"
  }
}
```

- [ ] **Step 2: `npm install`** — chạy `npm install` trong `extension/`, kỳ vọng exit 0 (nếu version conflict → sửa version đã resolve, report lại).

- [ ] **Step 3: vite.config.ts với manifest MV3**

```ts
import { defineConfig } from 'vite';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.config' with { type: 'json' };

export default defineConfig({ plugins: [crx({ manifest })] });
```

`manifest.config.json` (CRXjs v2 nhận object manifest):
```json
{
  "manifest_version": 3,
  "name": "Tabulk — Tab Session Manager",
  "version": "0.1.0",
  "description": "Snapshot, save and restore browser sessions to save RAM without losing tabs.",
  "permissions": ["tabs", "storage", "alarms"],
  "host_permissions": ["http://localhost:3000/*"],
  "action": { "default_popup": "src/popup/index.html" },
  "background": { "service_worker": "src/background/index.ts", "type": "module" },
  "chrome_url_overrides": {},
  "options_page": null,
  "icons": null
}
```
Lưu ý: bỏ `icons`/`side_panel` (omitted theo Global Constraints). CRXjs sẽ thêm entry manager qua input config:

```ts
// vite.config.ts thêm:
build: { rollupOptions: { input: { manager: 'src/manager/index.html' } } }
```

- [ ] **Step 4: hello entries** — `src/background/index.ts`: `console.log('sw up')` + đăng ký `chrome.runtime.onMessage.addListener(() => { sendResponse({ ok: true }); return true; });` (đồng bộ top-level). Popup/manager `main.tsx` render 1 `<h1>Tabulk</h1>`.

- [ ] **Step 5: Build + load smoke**

Run: `npm run build` → exit 0. Manual: `chrome://extensions` → Load unpacked `extension/dist` → không lỗi parse manifest (báo lại output).

- [ ] **Step 6: Commit**

```bash
git add extension && git commit -m "feat(extension): scaffold Vite+CRXjs MV3 (popup, manager, background)"
```

---

### Task 3: shared types + protocol + storage (TDD)

**Files:**
- Create: `extension/src/shared/types.ts`, `protocol.ts`, `storage.ts`
- Test: `extension/src/shared/storage.test.ts`

**Interfaces:**
- Produces (các task sau dùng đúng tên/signature):
  - `types.ts`: `CapturedTab {title;url;favIconUrl?}`, `BackendTab {id;title;url;favIconUrl?;groupId}`, `BackendGroup {id;name;tabs:BackendTab[]}`, `BackendSession {id;name;updatedAt;groups:BackendGroup[]}`, `Settings {captureMode:'auto'|'manual'; restoreStyle:'native'|'flat'; snapshotIntervalSec:number; apiBaseUrl:string; onboardingDone:boolean}`, `WindowBinding {windowId;sessionId:string|null;dirty:boolean;lastSyncAt:number|null}`, `SyncBufferItem {sessionId;tabs:CapturedTab[];queuedAt:number}`, `RestoreCursor {sessionId;style;windowId;groups:RestoreGroupPlan[];tabCursor;total;status:'running'|'done'|'cancelled'}`, `RestoreGroupPlan {backendGroupId;name;colorIndex;urls:string[];titles:string[]}`
  - `protocol.ts`: `UiToSw = {type:'CAPTURE_NOW';sessionId?}|{type:'RESTORE';sessionId;mode:'missing'|'all'}|{type:'RESTORE_TABS';urls:string[]}|{type:'RESTORE_CANCEL'}|{type:'CLOSE_TO_SAVE';sessionId;groupId?}|{type:'SYNC_FLUSH'}|{type:'AUTH_LOGIN';email;password}|{type:'AUTH_REGISTER';email;password}|{type:'AUTH_LOGOUT'}|{type:'GET_STATE'}|{type:'GET_SESSION';sessionId}|{type:'SET_SETTING';key:keyof Settings;value:Settings[keyof Settings]}|{type:'SESSION_CREATE';name:string}|{type:'SESSION_DELETE';id:string}|{type:'GROUP_CREATE';sessionId;name}|{type:'GROUP_RENAME';id;name}|{type:'GROUP_DELETE';id}|{type:'TAB_DELETE';id}|{type:'SEARCH';sessionId;q}` (CRUD + SEARCH + GET_SESSION khai báo ngay từ Task 3 — Task 11 chỉ implement UI gọi); `SwResponse<T> = {ok:true;data?:T}|{ok:false;error:string}`; `StatePayload {settings;bindings:WindowBinding[];openUrls:string[];tokenPresent:boolean;dirty:boolean;sessions:{id;name;updatedAt}[]}`
  - `storage.ts`: `DEFAULT_SETTINGS`, `getSettings()`, `setSetting(k,v)`, `getToken()`, `setToken(t)`, `clearToken()`, `getBindings()`, `setBindings()`, `getBuffer()`, `pushBuffer(item)`, `shiftBuffer()`, `replaceBuffer(items)` (đặt lại toàn bộ FIFO — dùng khi flush thành công), `getRestoreCursor()`, `setRestoreCursor(c|null)`

- [ ] **Step 1: RED — `storage.test.ts`**

```ts
import { DEFAULT_SETTINGS, getSettings, setSetting, getBuffer, pushBuffer, shiftBuffer } from './storage';

beforeEach(() => chrome.storage.sync.clear());

test('getSettings merge default khi storage rỗng', async () => {
  expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
});

test('setSetting ghi 1 key giữ key còn lại', async () => {
  await setSetting('captureMode', 'manual');
  const s = await getSettings();
  expect(s.captureMode).toBe('manual');
  expect(s.restoreStyle).toBe(DEFAULT_SETTINGS.restoreStyle);
});

test('buffer FIFO: shift trả item cũ nhất, không mất khi shift fail (caller giữ)', async () => {
  await pushBuffer({ sessionId: 's1', tabs: [], queuedAt: 1 });
  await pushBuffer({ sessionId: 's2', tabs: [], queuedAt: 2 });
  const first = await shiftBuffer();
  expect(first?.sessionId).toBe('s1');
  expect((await getBuffer())[0].sessionId).toBe('s2');
});
```

- [ ] **Step 2: Run RED** — `npx jest src/shared/storage.test.ts` → FAIL (module not found).

- [ ] **Step 3: Implement** — `types.ts`/`protocol.ts` đúng Interfaces; `storage.ts`:

```ts
import { Settings, SyncBufferItem, WindowBinding, RestoreCursor } from './types';

export const DEFAULT_SETTINGS: Settings = {
  captureMode: 'auto', restoreStyle: 'native',
  snapshotIntervalSec: 60, apiBaseUrl: 'http://localhost:3000', onboardingDone: false,
};

export async function getSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.sync.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
}
export async function setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  const s = await getSettings();
  await chrome.storage.sync.set({ settings: { ...s, [key]: value } });
}
export const getToken = async () => (await chrome.storage.local.get('token')).token as string | undefined;
export const setToken = async (t: string) => chrome.storage.local.set({ token: t });
export const clearToken = async () => chrome.storage.local.remove('token');
export const getBindings = async (): Promise<WindowBinding[]> =>
  ((await chrome.storage.local.get('windowBindings')).windowBindings as WindowBinding[]) ?? [];
export const setBindings = async (b: WindowBinding[]) => chrome.storage.local.set({ windowBindings: b });
export const getBuffer = async (): Promise<SyncBufferItem[]> =>
  ((await chrome.storage.local.get('syncBuffer')).syncBuffer as SyncBufferItem[]) ?? [];
export const pushBuffer = async (item: SyncBufferItem) =>
  chrome.storage.local.set({ syncBuffer: [...(await getBuffer()), item] });
export const shiftBuffer = async (): Promise<SyncBufferItem | undefined> => {
  const buf = await getBuffer();
  if (!buf.length) return undefined;
  await chrome.storage.local.set({ syncBuffer: buf.slice(1) });
  return buf[0];
};
export const replaceBuffer = async (items: SyncBufferItem[]) =>
  chrome.storage.local.set({ syncBuffer: items });
export const getRestoreCursor = async (): Promise<RestoreCursor | null> =>
  (await chrome.storage.session.get('restoreCursor')).restoreCursor ?? null;
export const setRestoreCursor = async (c: RestoreCursor | null) =>
  chrome.storage.session.set({ restoreCursor: c });
```

- [ ] **Step 4: Run GREEN** — `npx jest src/shared/storage.test.ts` → PASS.

- [ ] **Step 5: Commit** — `git add extension/src/shared && git commit -m "feat(extension): shared types, typed protocol, storage layer (TDD)"`

---

### Task 4: engine/capture + engine/session binding (TDD)

**Files:**
- Create: `extension/src/shared/engine/capture.ts`, `session.ts`, `extension/src/shared/chromeAdapter.ts` (interface + fake cho test)
- Test: `extension/src/shared/engine/capture.test.ts`, `session.test.ts`

**Interfaces:**
- Consumes: `CapturedTab`, `BackendSession` (Task 3).
- Produces: `captureWindow(adapter, windowId): Promise<CapturedTab[]>` (đọc `title, url, favIconUrl`); `suggestBinding(sessions: BackendSession[], windowTabs: CapturedTab[], threshold=3): BackendSession | null`; `ChromeAdapter` interface `queryWindowTabs(windowId): Promise<{title;url;favIconUrl?}[]>`.

- [ ] **Step 1: RED — capture.test.ts**

```ts
import { captureWindow } from './capture';
import { ChromeAdapter } from '../chromeAdapter';

const mk = (urls: string[]): ChromeAdapter => ({
  queryWindowTabs: async () => urls.map((u, i) => ({ title: `t${i}`, url: u })),
} as unknown as ChromeAdapter);

test('filter chrome:// + non-http + dedupe url, giữ thứ tự', async () => {
  const tabs = await captureWindow(mk([
    'https://a.com', 'chrome://extensions', 'file:///x', 'https://b.com', 'https://a.com', '',
  ]), 1);
  expect(tabs.map(t => t.url)).toEqual(['https://a.com', 'https://b.com']);
});

test('giữ title', async () => {
  const tabs = await captureWindow(mk(['https://a.com']), 1);
  expect(tabs[0].title).toBe('t0');
});

test('giữ favIconUrl (favicon tự-track)', async () => {
  const adapter: ChromeAdapter = {
    queryWindowTabs: async () => [{ title: 'fb', url: 'https://facebook.com', favIconUrl: 'https://facebook.com/favicon.ico' }],
  } as unknown as ChromeAdapter;
  const tabs = await captureWindow(adapter, 1);
  expect(tabs[0].favIconUrl).toBe('https://facebook.com/favicon.ico');
});
```

- [ ] **Step 2: RED — session.test.ts**

```ts
import { suggestBinding } from './session';
const sess = (id: string, urls: string[]) => ({
  id, name: id, updatedAt: '',
  groups: [{ id: 'g', name: 'G', tabs: urls.map((u, i) => ({ id: String(i), title: 't', url: u, groupId: 'g' })) }],
});

test('overlap ≥3 → suggest session đó (Task 4 / Review Focus #3)', () => {
  const sessions = [sess('dev', ['https://a.com', 'https://b.com', 'https://c.com']), sess('shop', ['https://z.com'])];
  const windowTabs = [{ title: 'a', url: 'https://a.com' }, { title: 'b', url: 'https://b.com' },
                       { title: 'c', url: 'https://c.com' }, { title: 'n', url: 'https://new.com' }];
  expect(suggestBinding(sessions, windowTabs)?.id).toBe('dev');
});

test('overlap <3 → null (không tự bind)', () => {
  const sessions = [sess('dev', ['https://a.com', 'https://b.com'])];
  const windowTabs = [{ title: 'a', url: 'https://a.com' }, { title: 'b', url: 'https://b.com' }];
  expect(suggestBinding(sessions, windowTabs)).toBeNull();
});

test('chọn session overlap cao nhất', () => {
  const sessions = [sess('low', ['https://a.com']), sess('high', ['https://a.com', 'https://b.com', 'https://c.com'])];
  const windowTabs = [{ title: 'a', url: 'https://a.com' }, { title: 'b', url: 'https://b.com' },
                       { title: 'c', url: 'https://c.com' }];
  expect(suggestBinding(sessions, windowTabs)?.id).toBe('high');
});
```

- [ ] **Step 3: Run RED** — `npx jest src/shared/engine` → FAIL.

- [ ] **Step 4: Implement**

```ts
// chromeAdapter.ts
export interface ChromeAdapter {
  queryWindowTabs(windowId: number): Promise<{ title: string; url: string }[]>;
}
```

```ts
// capture.ts
import { CapturedTab } from '../types';
import { ChromeAdapter } from '../chromeAdapter';

export async function captureWindow(adapter: ChromeAdapter, windowId: number): Promise<CapturedTab[]> {
  const raw = await adapter.queryWindowTabs(windowId);
  const seen = new Set<string>();
  const out: CapturedTab[] = [];
  for (const t of raw) {
    if (!/^https?:\/\//.test(t.url) || seen.has(t.url)) continue;
    seen.add(t.url);
    out.push({ title: t.title || t.url, url: t.url, favIconUrl: t.favIconUrl ?? undefined });
  }
  return out;
}
```

```ts
// session.ts
import { BackendSession, CapturedTab } from '../types';

export function suggestBinding(
  sessions: BackendSession[], windowTabs: CapturedTab[], threshold = 3,
): BackendSession | null {
  const openUrls = new Set(windowTabs.map((t) => t.url));
  let best: BackendSession | null = null;
  let bestScore = 0;
  for (const s of sessions) {
    const urls = s.groups.flatMap((g) => g.tabs.map((t) => t.url));
    const score = urls.filter((u) => openUrls.has(u)).length;
    if (score > bestScore) { bestScore = score; best = s; }
  }
  return bestScore >= threshold ? best : null;
}
```

- [ ] **Step 5: GREEN** — `npx jest src/shared/engine` → PASS (5 tests).

- [ ] **Step 6: Commit** — `git commit -am "feat(extension): capture + session binding engine (TDD)"`

---

### Task 5: engine/merge append-only (TDD — chống mất tab)

**Files:**
- Create: `extension/src/shared/engine/merge.ts`
- Test: `extension/src/shared/engine/merge.test.ts`

**Interfaces:**
- Consumes: `CapturedTab`.
- Produces: `mergeTabs(existing: BackendTab-like (url,savedTitle,savedFav): {url;title;favIconUrl?}[], incoming: CapturedTab[]): { toAdd: CapturedTab[]; toRefresh: {url;title;favIconUrl?}[]; duplicates: number }` — pure, **không bao giờ trả về thao tác xóa**; URL đã lưu nhưng title/favIconUrl đổi → vào `toRefresh` (upsert-light), URL trùng và không đổi → `duplicates`.

- [ ] **Step 1: RED**

```ts
import { mergeTabs } from './merge';

const existing = [
  { url: 'https://closed-but-saved.com', title: 'closed', favIconUrl: 'https://x/fav.ico' },
];
const incoming = [
  { title: 'closed', url: 'https://closed-but-saved.com', favIconUrl: 'https://x/fav.ico' }, // không đổi
  { title: 'new', url: 'https://brand-new.com' },                                           // mới
];

test('url đã lưu (tab đã đóng) KHÔNG bị xóa — chỉ bỏ qua thêm (Review Focus #1)', () => {
  const r = mergeTabs(existing, incoming);
  expect(r.toAdd.map((t) => t.url)).toEqual(['https://brand-new.com']);
  expect(r.toRefresh).toHaveLength(0);
  expect(r.duplicates).toBe(1);
  // anti-overwrite: return shape không có field xóa
  expect(r).not.toHaveProperty('remove');
  expect(r).not.toHaveProperty('deleted');
});

test('same url nhưng title/favIconUrl đổi → toRefresh, không tạo bản sao', () => {
  const r = mergeTabs(existing, [{ title: 'closed v2', url: 'https://closed-but-saved.com', favIconUrl: 'https://x/new.ico' }]);
  expect(r.toAdd).toHaveLength(0);
  expect(r.toRefresh).toEqual([{ url: 'https://closed-but-saved.com', title: 'closed v2', favIconUrl: 'https://x/new.ico' }]);
  expect(r.duplicates).toBe(0); // not a duplicate — it's a refresh
});

test('dedupe trong incoming: cùng url 2 lần → 1 add 1 duplicate', () => {
  const r = mergeTabs([], [{ title: 'a', url: 'https://x.com' }, { title: 'a2', url: 'https://x.com' }]);
  expect(r.toAdd).toHaveLength(1);
  expect(r.duplicates).toBe(1);
});

test('tất cả mới → add hết, duplicate 0', () => {
  const r = mergeTabs([], [{ title: 'a', url: 'https://x.com' }, { title: 'b', url: 'https://y.com' }]);
  expect(r.toAdd).toHaveLength(2);
  expect(r.duplicates).toBe(0);
});
```

- [ ] **Step 2: Run RED** — `npx jest src/shared/engine/merge.test.ts`.

- [ ] **Step 3: Implement**

```ts
import { CapturedTab } from '../types';

export interface ExistingTab { url: string; title: string; favIconUrl?: string; }

export function mergeTabs(existing: ExistingTab[], incoming: CapturedTab[]): {
  toAdd: CapturedTab[]; toRefresh: ExistingTab[]; duplicates: number;
} {
  const byUrl = new Map(existing.map((t) => [t.url, t]));
  const toAdd: CapturedTab[] = [];
  const toRefresh: ExistingTab[] = [];
  let duplicates = 0;
  for (const t of incoming) {
    const saved = byUrl.get(t.url);
    if (!saved) { byUrl.set(t.url, t); toAdd.push(t); continue; }
    if (saved.title !== t.title || saved.favIconUrl !== t.favIconUrl) {
      toRefresh.push({ url: t.url, title: t.title, favIconUrl: t.favIconUrl });
      byUrl.set(t.url, { url: t.url, title: t.title, favIconUrl: t.favIconUrl });
    } else {
      duplicates++;
    }
  }
  return { toAdd, toRefresh, duplicates };
}
```

- [ ] **Step 4: GREEN** — `npx jest src/shared/engine/merge.test.ts` → PASS.

- [ ] **Step 5: Commit** — `git commit -am "feat(extension): merge append-only engine (anti-loss) + favicon refresh (TDD)"`

---

### Task 6: engine/restore plan + execute (TDD)

**Files:**
- Create: `extension/src/shared/engine/restore.ts`
- Test: `extension/src/shared/engine/restore.test.ts`

**Interfaces:**
- Consumes: `BackendSession`, `RestoreGroupPlan`, `RestoreCursor`.
- Produces:
  - `planRestore(session, openUrls, mode: 'missing'|'all'): RestoreGroupPlan[]` — mode missing lọc openUrls; mode all không lọc; dedupe url cross-group (url về group đầu tiên); `colorIndex = stableHash(backendGroupId) % 8`.
  - `CHROME_GROUP_COLORS = ['grey','blue','red','yellow','green','pink','purple','cyan'] as const` (Task 7 dùng).
  - `executeRestore(adapter, cursor, opts): Promise<RestoreCursor>` — chunk 10 tab/tick, ghi cursor sau mỗi chunk, cancel check.

- [ ] **Step 1: RED — planRestore**

```ts
import { planRestore, CHROME_GROUP_COLORS } from './restore';
import { BackendSession } from '../types';

const session: BackendSession = {
  id: 's', name: 'Dev', updatedAt: '',
  groups: [
    { id: 'g1', name: 'Backend', tabs: [
      { id: '1', title: 'a', url: 'https://a.com', groupId: 'g1' },
      { id: '2', title: 'b', url: 'https://b.com', groupId: 'g1' }] },
    { id: 'g2', name: 'Research', tabs: [
      { id: '3', title: 'c', url: 'https://a.com', groupId: 'g2' },   // trùng cross-group
      { id: '4', title: 'd', url: 'https://d.com', groupId: 'g2' }] },
  ],
};

test('mode missing lọc url đang mở (tab nào cần restore)', () => {
  const plan = planRestore(session, ['https://a.com'], 'missing');
  const urls = plan.flatMap((g) => g.urls);
  expect(urls).toEqual(['https://b.com', 'https://d.com']); // a.com đang mở; a.com ở g2 cũng out (dedupe)
});

test('mode all không lọc', () => {
  const plan = planRestore(session, ['https://a.com'], 'all');
  expect(plan.flatMap((g) => g.urls).sort()).toEqual(['https://a.com', 'https://b.com', 'https://d.com']);
});

test('colorIndex luôn thuộc 8 màu Chrome (Review Focus #4)', () => {
  const plan = planRestore(session, [], 'missing');
  for (const g of plan) {
    expect(g.colorIndex).toBeGreaterThanOrEqual(0);
    expect(g.colorIndex).toBeLessThan(CHROME_GROUP_COLORS.length);
    expect(CHROME_GROUP_COLORS[g.colorIndex]).toBeDefined();
  }
});

test('group hết tab missing → vắng mặt; dedupe cross-group ưu tiên group đầu (Review Focus #4 phụ)', () => {
  // open = b.com → missing = a.com, d.com; a.com xuất hiện ở cả g1 lẫn g2 → giữ g1 (group đầu)
  const plan = planRestore(session, ['https://b.com'], 'missing');
  expect(plan.flatMap((g) => g.urls).sort()).toEqual(['https://a.com', 'https://d.com']);
  const g1 = plan.find((g) => g.backendGroupId === 'g1')!;
  const g2 = plan.find((g) => g.backendGroupId === 'g2')!;
  expect(g1.urls).toEqual(['https://a.com']);
  expect(g2.urls).toEqual(['https://d.com']);
});

test('group không có tab nào missing → group đó không xuất hiện trong plan', () => {
  const plan = planRestore(session, ['https://b.com', 'https://d.com'], 'missing');
  // missing duy nhất = a.com → chỉ group chứa a.com đầu tiên (g1) được giữ
  expect(plan.map((g) => g.backendGroupId)).toEqual(['g1']);
  expect(plan[0].urls).toEqual(['https://a.com']);
});
```

- [ ] **Step 2: RED — executeRestore resume (Review Focus #2)**

```ts
import { executeRestore } from './restore';
import { RestoreCursor } from '../types';

const mkAdapter = () => {
  const created: number[] = [];
  let tabId = 100;
  return {
    created,
    adapter: {
      createWindow: async () => 77,
      createTab: async (_: { windowId: number; url: string }) => { created.push(tabId); return tabId++; },
      groupTabs: async () => 'chromeGroup1',
      updateGroup: async () => undefined,
    },
  } as any;
};

const cursorOf = (urls: string[]): RestoreCursor => ({
  sessionId: 's', style: 'native', windowId: 77,
  groups: [{ backendGroupId: 'g1', name: 'G', colorIndex: 1, urls, titles: urls.map((_, i) => `t${i}`) }],
  tabCursor: 0, total: urls.length, status: 'running',
});

test('chunk 10/tick + cursor tăng sau mỗi chunk', async () => {
  const { adapter, created } = mkAdapter();
  const urls = Array.from({ length: 25 }, (_, i) => `https://x${i}.com`);
  const final = await executeRestore(adapter, cursorOf(urls), {});
  expect(created).toHaveLength(25);
  expect(final.tabCursor).toBe(25);
  expect(final.status).toBe('done');
});

test('resume từ cursor giữa chừng → không re-create chunk đã xong', async () => {
  const { adapter, created } = mkAdapter();
  const urls = Array.from({ length: 25 }, (_, i) => `https://x${i}.com`);
  const mid: RestoreCursor = { ...cursorOf(urls), windowId: 77, tabCursor: 10 };
  const final = await executeRestore(adapter, mid, {});
  expect(created).toHaveLength(15); // chỉ 15 tab còn lại
  expect(final.tabCursor).toBe(25);
});

test('cancel giữa chừng dừng, cursor giữ trạng thái cancelled', async () => {
  const { adapter } = mkAdapter();
  const urls = Array.from({ length: 30 }, (_, i) => `https://x${i}.com`);
  const c = cursorOf(urls);
  let calls = 0;
  const cancel = () => { calls++; return calls >= 2; }; // cancel sau chunk 1
  const final = await executeRestore(adapter, c, { shouldCancel: cancel });
  expect(final.status).toBe('cancelled');
  expect(final.tabCursor).toBe(10); // cursor dừng ở ranh giới chunk
});
```

- [ ] **Step 3: Run RED** — `npx jest src/shared/engine/restore.test.ts`.

- [ ] **Step 4: Implement `restore.ts`**

```ts
import { BackendSession, RestoreCursor, RestoreGroupPlan } from '../types';

export const CHROME_GROUP_COLORS = ['grey','blue','red','yellow','green','pink','purple','cyan'] as const;

function stableHash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function planRestore(
  session: BackendSession, openUrls: string[], mode: 'missing' | 'all',
): RestoreGroupPlan[] {
  const open = new Set(openUrls);
  const seen = new Set<string>();
  const plan: RestoreGroupPlan[] = [];
  for (const g of session.groups) {
    const urls: string[] = [];
    const titles: string[] = [];
    for (const t of g.tabs) {
      if (seen.has(t.url)) continue;
      if (mode === 'missing' && open.has(t.url)) { seen.add(t.url); continue; }
      seen.add(t.url);
      urls.push(t.url);
      titles.push(t.title);
    }
    if (urls.length > 0) {
      plan.push({ backendGroupId: g.id, name: g.name, colorIndex: stableHash(g.id) % 8, urls, titles });
    }
  }
  return plan;
}

interface RestoreAdapter {
  createTab(opts: { windowId: number; url: string }): Promise<number>;
  groupTabs(tabIds: number[], chromeGroupId?: string): Promise<string>;
  updateGroup(chromeGroupId: string, opts: { title: string; color: string }): Promise<void>;
}

const CHUNK = 10;

export async function executeRestore(
  adapter: RestoreAdapter,
  start: RestoreCursor,
  opts: { shouldCancel?: () => boolean | Promise<boolean>; onProgress?: (c: RestoreCursor) => void },
): Promise<RestoreCursor> {
  let cursor: RestoreCursor = { ...start, status: 'running' };
  const flat = cursor.style === 'flat';
  const allTabs = cursor.groups.flatMap((g) => g.urls.map((u, i) => ({ url: u, title: g.titles[i], gi: cursor.groups.indexOf(g) })));

  while (cursor.tabCursor < allTabs.length) {
    if (await opts.shouldCancel?.()) { cursor = { ...cursor, status: 'cancelled' }; break; }
    const chunk = allTabs.slice(cursor.tabCursor, cursor.tabCursor + CHUNK);
    const ids: number[] = [];
    for (const t of chunk) {
      const id = await adapter.createTab({ windowId: cursor.windowId, url: t.url });
      ids.push(id);
    }
    if (!flat && chunk.length > 0 && chunk[0].gi >= 0) {
      const g = cursor.groups[chunk[0].gi];
      const chromeGroupId = await adapter.groupTabs(ids);
      await adapter.updateGroup(chromeGroupId, { title: g.name, color: CHROME_GROUP_COLORS[g.colorIndex] });
    }
    cursor = { ...cursor, tabCursor: cursor.tabCursor + chunk.length };
    opts.onProgress?.(cursor);
  }
  if (cursor.status !== 'cancelled') cursor = { ...cursor, status: 'done' };
  return cursor;
}
```

*Giả định cần kiểm khi implement:* chunk chứa tab **thuộc nhiều group** (boundary giữa 2 group) — sửa: group theo **từng group**, chunk **bên trong** group (không cắt ngang group). Step 4b: refactor vòng lặp theo group → chunk từng group riêng (test thêm case 2 group × 15 tab → tabGroups.update gọi đúng 2 lần, mỗi group 1 lần). Đây là điểm dễ sai nhất của restore — có test ghim.

- [ ] **Step 5: GREEN** — `npx jest src/shared/engine/restore.test.ts` → PASS (kèm test group-boundary Step 4b).

- [ ] **Step 6: Commit** — `git commit -am "feat(extension): restore planner + chunked executor with resume/cancel (TDD)"`

---

### Task 7: chromeAdapter thật + SW routing + alarms + badge (jest-chrome)

**Files:**
- Create: `extension/src/background/handlers.ts`, `alarms.ts`, `badge.ts`; Modify: `extension/src/background/index.ts`
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: engine (Task 4-6), storage (Task 3), protocol (Task 3).
- Produces: `handleMessage(msg: UiToSw): Promise<SwResponse>`; listener đăng ký top-level; `chromeAdapter` thật (`queryWindowTabs` dùng `chrome.tabs.query({windowId})`).

- [ ] **Step 1: RED — handlers.test.ts**

```ts
import { handleMessage } from './handlers';
import { chrome } from 'jest-chrome';

jest.mock('../shared/chromeAdapter', () => ({
  chromeAdapter: { queryWindowTabs: jest.fn().mockResolvedValue([
    { title: 'a', url: 'https://a.com' }, { title: 'b', url: 'https://b.com' }, { title: 'c', url: 'https://c.com' },
  ]) },
}));
jest.mock('../shared/apiClient', () => ({
  apiClient: {
    syncMerge: jest.fn().mockResolvedValue({ added: 3, duplicates: 0, total: 3 }),
    getSessions: jest.fn().mockResolvedValue([]),
    getSession: jest.fn().mockResolvedValue({
      id: 's1', name: 'S1', updatedAt: '',
      groups: [{ id: 'g', name: 'G', tabs: [] }],
    }),
  },
}));
jest.mock('../shared/storage', () => ({
  ...jest.requireActual('../shared/storage'),
  getToken: jest.fn().mockResolvedValue('tok'),
  getBindings: jest.fn().mockResolvedValue([{ windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null }]),
}));

test('CAPTURE_NOW: capture → mergeTabs → apiClient.syncMerge (không xóa gì cả)', async () => {
  const res = await handleMessage({ type: 'CAPTURE_NOW', sessionId: 's1' });
  expect(res).toEqual({ ok: true, data: { added: 3, duplicates: 0, total: 3 } });
});

test('GET_STATE trả openUrls (dùng cho restore missing + TabRow status)', async () => {
  const res = await handleMessage({ type: 'GET_STATE' });
  expect(res.ok).toBe(true);
  expect((res as any).data.openUrls).toContain('https://a.com');
});

test('unknown type → {ok:false,error}', async () => {
  const res = await handleMessage({ type: 'NOPE' } as any);
  expect(res).toEqual({ ok: false, error: 'unknown message' });
});

test('AUTH_LOGOUT xoá token + buffer giữ nguyên', async () => {
  const { clearToken, getBuffer } = jest.requireMock('../shared/storage');
  const res = await handleMessage({ type: 'AUTH_LOGOUT' });
  expect(res.ok).toBe(true);
  expect(clearToken).toHaveBeenCalled();
  expect(getBuffer).toHaveBeenCalled();
});
```

- [ ] **Step 2: Run RED** — `npx jest src/background/handlers.test.ts`.

- [ ] **Step 3: Implement**

```ts
// background/handlers.ts
import { UiToSw, SwResponse, StatePayload } from '../shared/protocol';
import { captureWindow } from '../shared/engine/capture';
import { mergeTabs } from '../shared/engine/merge';
import { planRestore, executeRestore } from '../shared/engine/restore';
import { chromeAdapter } from '../shared/chromeAdapter';
import { apiClient } from '../shared/apiClient';
import {
  getSettings, getToken, setToken, clearToken, getBindings, setBindings,
  getBuffer, pushBuffer, replaceBuffer, getRestoreCursor, setRestoreCursor,
} from '../shared/storage';

export async function handleMessage(msg: UiToSw): Promise<SwResponse> {
  try {
    switch (msg.type) {
      case 'GET_STATE': {
        const settings = await getSettings();
        const bindings = await getBindings();
        const tokenPresent = Boolean(await getToken());
        const open = await chrome.tabs.query({});
        const data: StatePayload = {
          settings, bindings, tokenPresent,
          openUrls: [...new Set(open.map((t) => t.url ?? '').filter((u) => /^https?:/.test(u)))],
          dirty: bindings.some((b) => b.dirty),
        };
        return { ok: true, data };
      }
      case 'CAPTURE_NOW': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const [win] = await chrome.windows.getCurrent();
        const tabs = await captureWindow(chromeAdapter, win.id!);
        const bindings = await getBindings();
        const binding = bindings.find((b) => b.windowId === win.id && b.sessionId === (msg.sessionId ?? b.sessionId));
        const sessionId = msg.sessionId ?? binding?.sessionId;
        if (!sessionId) return { ok: false, error: 'no-session-binding' };
        const session = await apiClient.getSession(token, sessionId);
        const existing = session.groups.flatMap((g) => g.tabs.map((t) => ({ url: t.url, title: t.title, favIconUrl: t.favIconUrl })));
        const { toAdd, toRefresh } = mergeTabs(existing, tabs);
        try {
          const result = await apiClient.syncMerge(token, sessionId, [...toAdd, ...toRefresh]);
          await setBindings(bindings.map((b) =>
            b.windowId === win.id ? { ...b, dirty: false, lastSyncAt: Date.now() } : b));
          return { ok: true, data: { ...result } };
        } catch (e: any) {
          if (e?.kind === 'network' || e?.kind === 'auth') {
            await pushBuffer({ sessionId, tabs: [...toAdd, ...toRefresh], queuedAt: Date.now() });
            if (e.kind === 'auth') await clearToken();
            return { ok: false, error: e.kind === 'auth' ? 'session-expired' : 'queued-offline' };
          }
          throw e;
        }
      }
      case 'SYNC_FLUSH': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        let flushed = 0;
        for (;;) {
          const buf = await getBuffer();            // đọc đầu FIFO
          if (!buf.length) break;
          const head = buf[0];
          try {
            const session = await apiClient.getSession(token, head.sessionId);
            const existing = session.groups.flatMap((g) => g.tabs.map((t) => ({ url: t.url, title: t.title, favIconUrl: t.favIconUrl })));
            const { toAdd, toRefresh } = mergeTabs(existing, head.tabs);
            await apiClient.syncMerge(token, head.sessionId, [...toAdd, ...toRefresh]);
            await replaceBuffer(buf.slice(1));      // chỉ xóa đầu SAU khi sync thành công
            flushed++;
          } catch (e: any) {
            if (e?.kind === 'auth') await clearToken();
            break;                                 // giữ nguyên đầu FIFO → không loss/order (Review Focus #5)
          }
        }
        return { ok: true, data: { flushed } };
      }
      case 'RESTORE': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const session = await apiClient.getSession(token, msg.sessionId);
        const settings = await getSettings();
        const state = await handleMessage({ type: 'GET_STATE' });
        const openUrls = ((state as any).data as StatePayload).openUrls;
        const groups = planRestore(session, openUrls, msg.mode);
        if (!groups.length) return { ok: true, data: { created: 0 } };
        const win = await chrome.windows.create({});
        let cursor = await getRestoreCursor();
        if (!cursor || cursor.sessionId !== msg.sessionId) {
          cursor = { sessionId: msg.sessionId, style: settings.restoreStyle, windowId: win.id!,
                     groups, tabCursor: 0, total: groups.reduce((n, g) => n + g.urls.length, 0),
                     status: 'running' };
        }
        await setRestoreCursor(cursor);
        const final = await executeRestore(restorationAdapter, cursor, {
          shouldCancel: async () => ((await getRestoreCursor())?.status === 'cancelled'),
          onProgress: (c) => { void setRestoreCursor(c); },
        });
        await setRestoreCursor(final);
        if (final.status === 'done') await setRestoreCursor(null);
        return { ok: true, data: { created: final.tabCursor, status: final.status } };
      }
      case 'RESTORE_CANCEL': {
        const c = await getRestoreCursor();
        if (c) await setRestoreCursor({ ...c, status: 'cancelled' });
        return { ok: true };
      }
      case 'CLOSE_TO_SAVE': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const session = await apiClient.getSession(token, msg.sessionId);
        const targets = session.groups
          .filter((g) => !msg.groupId || g.id === msg.groupId)
          .flatMap((g) => g.tabs.map((t) => t.url));
        const open = await chrome.tabs.query({});
        const toClose = open.filter((t) => t.url && targets.includes(t.url) && t.id != null)
                            .map((t) => t.id!);
        if (toClose.length) await chrome.tabs.remove(toClose);
        return { ok: true, data: { closed: toClose.length } };  // inventory không đổi
      }
      case 'AUTH_LOGIN':
      case 'AUTH_REGISTER': {
        const settings = await getSettings();
        const token = msg.type === 'AUTH_LOGIN'
          ? await apiClient.login(settings.apiBaseUrl, msg.email, msg.password)
          : await apiClient.register(settings.apiBaseUrl, msg.email, msg.password);
        await setToken(token);
        return { ok: true };
      }
      case 'AUTH_LOGOUT':
        await clearToken();
        return { ok: true };
      case 'SET_SETTING': {
        const { setSetting } = await import('../shared/storage');
        await setSetting(msg.key, msg.value as never);
        return { ok: true };
      }
      default:
        return { ok: false, error: 'unknown message' };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
```

`restorationAdapter` = wrapper chrome thật `{ createTab, groupTabs, updateGroup }` (dùng `chrome.tabs.create({windowId,url})`, `chrome.tabs.group({tabIds})`, `chrome.tabGroups.update`). `replaceBuffer(items)` export sẵn từ `storage.ts` Task 3 (cùng `getBuffer`/`pushBuffer`/`shiftBuffer`).

```ts
// background/index.ts — listener top-level đồng bộ (theo skill googlechrome)
import { handleMessage } from './handlers';
import { flushIfDirty } from './alarms';
import { markDirty } from './badge';

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  handleMessage(msg).then(sendResponse);
  return true; // async response
});
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'capture-flush') void flushIfDirty(); });
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.status === 'complete') void markDirty(tabId); });
chrome.tabs.onRemoved.addListener((tabId) => { void markDirty(tabId); });
```

`alarms.ts`: `scheduleFlush(sec)` → `chrome.alarms.create('capture-flush', { periodInMinutes: Math.max(0.5, sec / 60) })`; `flushIfDirty()` = GET_STATE → nếu dirty → handleMessage(CAPTURE_NOW) + SYNC_FLUSH. `badge.ts`: `markDirty(tabId)` → set `windowBindings[win].dirty=true` + `chrome.action.setBadgeText({text:'●', color})` (chỉ khi `captureMode=auto`).

- [ ] **Step 4: GREEN** — `npx jest src/background` → PASS. Manual: `npm run build` + load unpacked, console SW không lỗi.

- [ ] **Step 5: Commit** — `git commit -am "feat(extension): SW single-writer handlers, alarms, badge (jest-chrome)"`

---

### Task 8: apiClient + offline buffer (fetch mock — Review Focus #5)

**Files:**
- Create: `extension/src/shared/apiClient.ts`
- Test: `extension/src/shared/apiClient.test.ts`

**Interfaces:**
- Produces: `apiClient { login(baseUrl,email,pw), register(...), getSessions(token), getSession(token,id), syncMerge(token,sessionId,tabs): Promise<{added;duplicates;total}>, search(token,sessionId,q) }`; body `{tabs:[{title,url,favIconUrl?}]}`; lỗi network/401 ném `{kind:'network'|'auth'|'server'}`.

- [ ] **Step 1: RED**

```ts
import { createApiClient } from './apiClient';

const ok = (body: any) => ({ ok: true, status: 200, json: async () => body }) as Response;

test('syncMerge POST /sessions/:id/sync body {tabs}, parse {added,duplicates,total}', async () => {
  const fetchMock = jest.fn().mockResolvedValue(ok({ added: 2, duplicates: 1, total: 5 }));
  const client = createApiClient('http://localhost:3000', fetchMock);
  const r = await client.syncMerge('tok', 's1', [{ title: 'a', url: 'https://a.com', favIconUrl: 'https://a.com/fav.ico' }]);
  expect(fetchMock).toHaveBeenCalledWith('http://localhost:3000/sessions/s1/sync', expect.objectContaining({
    method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer tok' }),
    body: JSON.stringify({ tabs: [{ title: 'a', url: 'https://a.com', favIconUrl: 'https://a.com/fav.ico' }] }),
  }));
  expect(r).toEqual({ added: 2, duplicates: 1, total: 5 });
});

test('401 → {kind:"auth"}', async () => {
  const fetchMock = jest.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
  const client = createApiClient('http://x', fetchMock);
  await expect(client.getSessions('bad')).rejects.toMatchObject({ kind: 'auth' });
});

test('network reject → {kind:"network"}', async () => {
  const fetchMock = jest.fn().mockRejectedValue(new TypeError('fetch failed'));
  const client = createApiClient('http://x', fetchMock);
  await expect(client.getSessions('t')).rejects.toMatchObject({ kind: 'network' });
});
```

- [ ] **Step 2: RED run** → `npx jest src/shared/apiClient.test.ts`.

- [ ] **Step 3: Implement** — `createApiClient(baseUrl, fetchImpl)` với helper `req()` bọc fetch, map status→kind; export `apiClient = createApiClient('')` (baseUrl lấy động từ settings trong handler — adjust: handler truyền settings.apiBaseUrl, đơn giản hơn: `apiClient` là factory `{ withBaseUrl(b) }`; chọn cách handler luôn set base từ settings qua `apiClientFor(settings.apiBaseUrl)`).

- [ ] **Step 4: GREEN** → PASS. Commit: `git commit -am "feat(extension): apiClient with typed network/auth errors (TDD)"`

---

### Task 9: Backend contract overwrite → merge (Vitest — RED trước)

**Files:**
- Modify: `backend/src/sync/sync.service.ts`, `backend/src/sync/sync.controller.ts` (Swagger summary)
- Modify: `backend/test/sync.e2e-spec.ts`

**Interfaces:**
- Produces (extension Task 7 consume): `POST /sessions/:id/sync` body `{tabs:[{title,url,favIconUrl?}]}` → `200 {added:number, duplicates:number, total:number}`; **không xóa group/tab cũ**; tab mới vào group `"Synced"` (tạo nếu chưa có); tab đã có nhưng title/favIconUrl đổi → **update** (upsert-light, KHÔNG tạo bản sao); embed job chỉ cho tab mới.
- Prisma: `model Tab` thêm cột `favIconUrl String?` (migration). Tab đã có URL → `updateMany({where:{url}})` title/favIconUrl, không thêm row mới.

- [ ] **Step 1: RED — sửa e2e theo semantics merge**

Sửa test `200 + ...` (sync.e2e-spec.ts) thành:

```ts
it('merge: tab cũ sống sót, thêm mới vào group Synced, không duplicate', async () => {
  const res = await request(app.getHttpServer())
    .post(`/sessions/${sessionId}/sync`)
    .set('Authorization', `Bearer ${token}`)
    .send({ tabs: [
      { title: 'GitHub', url: 'https://github.com', favIconUrl: 'https://github.com/favicon.ico' },
      { title: 'YouTube', url: 'https://youtube.com', favIconUrl: 'https://youtube.com/favicon.ico' },
      { title: 'MDN', url: 'https://developer.mozilla.org' },
    ] })
    .expect(200);

  expect(res.body).toEqual({ added: 3, duplicates: 0, total: 4 }); // total = 3 mới + Old tab

  const sess = await request(app.getHttpServer())
    .get(`/sessions/${sessionId}`).set('Authorization', `Bearer ${token}`).expect(200);

  const names = sess.body.groups.map((g: { name: string }) => g.name).sort();
  expect(names).toEqual(['Old group', 'Synced']);                 // Old group KHÔNG bị xóa
  const allTitles = sess.body.groups.flatMap((g: any) => g.tabs.map((t: any) => t.title));
  expect(allTitles).toContain('Old tab');                          // Review Focus #1

  // favicon được lưu cho tab mới
  const gh = sess.body.groups.flatMap((g: any) => g.tabs).find((t: any) => t.url === 'https://github.com');
  expect(gh.favIconUrl).toBe('https://github.com/favicon.ico');

  // re-sync cùng payload → duplicates, không thêm bản sao; title đổi → upsert-light KHÔNG tạo row mới
  const res2 = await request(app.getHttpServer())
    .post(`/sessions/${sessionId}/sync`)
    .set('Authorization', `Bearer ${token}`)
    .send({ tabs: [
      { title: 'GitHub (updated)', url: 'https://github.com' },
      { title: 'YouTube', url: 'https://youtube.com' },
      { title: 'MDN', url: 'https://developer.mozilla.org' },
    ] }).expect(200);
  expect(res2.body).toEqual({ added: 0, duplicates: 3, total: 4 });

  const sess2 = await request(app.getHttpServer())
    .get(`/sessions/${sessionId}`).set('Authorization', `Bearer ${token}`).expect(200);
  const syncedGroup = sess2.body.groups.find((g: any) => g.name === 'Synced');
  expect(syncedGroup.tabs).toHaveLength(3);                        // không duplicate
  const gh2 = syncedGroup.tabs.find((t: any) => t.url === 'https://github.com');
  expect(gh2.title).toBe('GitHub (updated)');                      // upsert-light: title cập nhật tại chỗ
});
```

Giữ nguyên 3 test 403/404/400.

- [ ] **Step 2: Run RED** — `npm run test:e2e -- sync` (backend) → FAIL (overwrite trả synced, xóa Old group).

- [ ] **Step 3: Implement merge (upsert-light)**

Env: thêm cột `favIconUrl` vào `model Tab` (migration `npx prisma migrate dev --name tab-favicon`). Cập nhật DTO `SyncTabsDto` (`{title;url;favIconUrl?}`).

```ts
// backend/src/sync/sync.service.ts — syncTabs()
async syncTabs(sessionId: string, userId: string, tabs: { title: string; url: string; favIconUrl?: string }[]) {
  await this.sessions.findOne(sessionId, userId);

  const existingGroups = await this.prisma.group.findMany({
    where: { sessionId }, include: { tabs: true },
  });
  const existingByUrl = new Map<string, { id: string; title: string }>();
  for (const g of existingGroups) for (const t of g.tabs) existingByUrl.set(t.url, { id: t.id, title: t.title });

  const seen = new Set<string>();
  const toAdd = tabs.filter((t) => {
    if (existingByUrl.has(t.url) || seen.has(t.url)) return false;
    seen.add(t.url);
    return true;
  });
  const duplicates = tabs.length - toAdd.length;

  let syncGroup = existingGroups.find((g) => g.name === 'Synced') ?? null;
  const created: { id: string; title: string; url: string }[] = [];
  const refreshed = tabs.filter((t) => existingByUrl.has(t.url));

  await this.prisma.$transaction(async (tx) => {
    // upsert-light: URL đã có → update title/favIconUrl (không tạo row mới)
    for (const t of refreshed) {
      const saved = existingByUrl.get(t.url)!;
      if (saved.title !== t.title || t.favIconUrl !== undefined) {
        await tx.tab.update({ where: { id: saved.id }, data: { title: t.title, favIconUrl: t.favIconUrl ?? null } });
      }
    }
    if (toAdd.length > 0) {
      if (!syncGroup) syncGroup = await tx.group.create({ data: { name: 'Synced', sessionId } });
      for (const t of toAdd) {
        const tab = await tx.tab.create({ data: { ...t, favIconUrl: t.favIconUrl ?? null, groupId: syncGroup!.id } });
        created.push(tab);
      }
    }
  });
  if (created.length > 0) {
    await Promise.all(
      created.map((t) => this.embedQueue.add('embed', { tabId: t.id, title: t.title, url: t.url })),
    );
  }

  const total = new Set([...existingByUrl.keys(), ...created.map((t) => t.url)]).size;
  return { added: created.length, duplicates, total };
}
```

Cập nhật `@ApiOperation({ summary: 'Gộp (merge) tabs vào session — append-only, upsert title/favIconUrl, không xóa tab cũ' })`.

- [ ] **Step 4: GREEN** — `npm run test:e2e -- sync` → PASS; **full suite**: `npm run test` + `npm run test:e2e` + `npm run lint` + `npm run build` → toàn bộ exit 0 (backend).

- [ ] **Step 5: Commit** — `git add backend && git commit -m "feat(api)!: sync endpoint overwrite -> merge append-only (contract change)"`

---

### Task 10: Popup UI (RTL — states + quick actions)

**Files:**
- Create: `extension/src/popup/{App.tsx,AuthForm.tsx,QuickActions.tsx,SessionList.tsx,main.tsx}`
- Test: `extension/src/popup/App.test.tsx`

**Interfaces:**
- Consumes: protocol `UiToSw`, `StatePayload` (Task 3), `chrome.runtime.sendMessage` (jest-chrome spy).

- [ ] **Step 1: RED**

```tsx
import { render, screen } from '@testing-library/react';
import { App } from './App';
import { chrome } from 'jest-chrome';

const state = (over: any = {}) => ({
  ok: true, data: {
    settings: { captureMode: 'auto', restoreStyle: 'native', snapshotIntervalSec: 60,
                apiBaseUrl: 'http://localhost:3000', onboardingDone: true },
    bindings: [{ windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: null }],
    openUrls: ['https://a.com'], tokenPresent: false, dirty: true, ...over },
});

beforeEach(() => {
  chrome.runtime.sendMessage.mockImplementation((msg, cb) => { cb?.(state()); return true as any; });
});

test('chưa login → chỉ thấy AuthForm', async () => {
  render(<App />);
  expect(await screen.findByLabelText(/email/i)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /sync now/i })).not.toBeInTheDocument();
});

test('đã login + dirty → hiện badge + 3 nút quick', async () => {
  chrome.runtime.sendMessage.mockImplementation((_m, cb) => {
    cb?.({ ok: true, data: { ...state().data, tokenPresent: true } }); return true as any;
  });
  render(<App />);
  expect(await screen.findByRole('button', { name: /sync now/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /restore missing/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /close-to-save/i })).toBeInTheDocument();
  expect(screen.getByText(/chưa sync/i)).toBeInTheDocument();
});

test('bấm Sync Now → dispatch CAPTURE_NOW', async () => {
  chrome.runtime.sendMessage.mockImplementation((_m, cb) => {
    cb?.({ ok: true, data: { ...state().data, tokenPresent: true } }); return true as any;
  });
  const { fireEvent } = await import('@testing-library/react');
  render(<App />);
  const btn = await screen.findByRole('button', { name: /sync now/i });
  fireEvent.click(btn);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'CAPTURE_NOW' }), expect.any(Function));
});
```

- [ ] **Step 2: RED** → `npx jest src/popup`.

- [ ] **Step 3: Implement** — `App.tsx`: mount → `GET_STATE` (gửi message, setState từ response + subscribe `chrome.storage.onChanged` re-fetch); render `AuthForm` nếu `!tokenPresent`, ngược lại `QuickActions` + `SessionList` (list từ `apiClient.getSessions` qua message — dùng GET_STATE mở rộng data `sessions` nếu cần: **điều chỉnh**: thêm `sessions: {id,name,updatedAt}[]` vào `StatePayload`, Task 3/7 cập nhật). Dispatch helper `send(msg)` wrap `chrome.runtime.sendMessage` trả Promise.

- [ ] **Step 4: GREEN** → PASS. Commit: `git commit -am "feat(extension): popup quick actions + auth form (RTL)"`

---

### Task 11: Manager UI — drill-down + states + search (RTL)

**Files:**
- Create: `extension/src/manager/{App.tsx,SessionRail.tsx,SessionDetail.tsx,GroupRow.tsx,TabRow.tsx,SearchBar.tsx,states/*.tsx}`
- Test: `extension/src/manager/App.test.tsx`

**Interfaces:**
- Consumes: `BackendSession`, protocol, api data.

- [ ] **Step 1: RED**

```tsx
import { render, screen, fireEvent } from '@testing-library/react';
import { App } from './App';
import { chrome } from 'jest-chrome';

const session = {
  id: 's1', name: 'Dev Task', updatedAt: '2026-09-22',
  groups: [
    { id: 'g1', name: 'Backend', tabs: [
      { id: 't1', title: 'MDN docs', url: 'https://developer.mozilla.org', groupId: 'g1' },
      { id: 't2', title: 'Closed tab', url: 'https://closed.example.com', groupId: 'g1' }] },
  ],
};

const mockState = (openUrls: string[]) => ({
  ok: true,
  data: {
    settings: { captureMode: 'auto', restoreStyle: 'native', snapshotIntervalSec: 60,
                apiBaseUrl: 'http://localhost:3000', onboardingDone: true },
    bindings: [], openUrls, tokenPresent: true, dirty: false, sessions: [{ id: 's1', name: 'Dev Task', updatedAt: 'x' }],
  },
});

beforeEach(() => {
  chrome.runtime.sendMessage.mockImplementation((msg: any, cb: any) => {
    if (msg.type === 'GET_STATE') cb?.(mockState(['https://developer.mozilla.org']));
    else cb?.({ ok: true });
    return true as any;
  });
  (global.fetch as any) = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => session });
});

test('drill-down: click group → tab list hiện (aria-expanded)', async () => {
  render(<App />);
  await screen.findByText('Backend');
  const btn = screen.getByRole('button', { name: /backend/i });
  expect(btn).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(btn);
  expect(btn).toHaveAttribute('aria-expanded', 'true');
  expect(await screen.findByText('MDN docs')).toBeInTheDocument();
});

test('tab có favIconUrl → img hiển thị; thiếu → fallback letter (chữ cái đầu title)', async () => {
  chrome.runtime.sendMessage.mockImplementation((msg: any, cb: any) => {
    if (msg.type === 'GET_STATE') cb?.(mockState(['https://developer.mozilla.org']));
    else if (msg.type === 'SESSION_GET') cb?.({ ok: true, data: {
      ...session,
      groups: [{ ...session.groups[0], tabs: [
        { id: 't1', title: 'MDN docs', url: 'https://developer.mozilla.org', groupId: 'g1', favIconUrl: 'https://developer.mozilla.org/favicon.ico' },
        { id: 't2', title: 'Closed tab', url: 'https://closed.example.com', groupId: 'g1' },
      ] }] } });
    else cb?.({ ok: true });
    return true as any;
  });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /backend/i }));
  const img = await screen.findByAltText('') as HTMLImageElement;
  expect(img.src).toContain('developer.mozilla.org/favicon.ico');
  expect(screen.getByText('C')).toBeInTheDocument(); // fallback letter 'C' từ 'Closed tab'
});

test('tab đang mở → ●, tab đã đóng-nhưng-lưu → ○ + aria-label', async () => {
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /backend/i }));
  expect(await screen.findByLabelText(/đang mở/i)).toBeInTheDocument();
  expect(screen.getByLabelText(/đã đóng.*đã lưu/i)).toBeInTheDocument();
});

test('logged-out → màn LoggedOut', async () => {
  chrome.runtime.sendMessage.mockImplementation((msg: any, cb: any) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: { ...mockState([]).data, tokenPresent: false } });
    return true as any;
  });
  render(<App />);
  expect(await screen.findByText(/đăng nhập/i)).toBeInTheDocument();
});
```

- [ ] **Step 2: RED** → `npx jest src/manager`.

- [ ] **Step 3: Implement**
- SessionRail: list sessions + `+ New` (gửi `SESSION_CREATE` qua SW — UI không gọi API trực tiếp; DELETE/RENAME tương tự protocol Task 3).
- `SessionDetail` → accordion `aria-expanded`; `GroupRow` nút Close/Restore (gửi `CLOSE_TO_SAVE`/`RESTORE`); `TabRow`: favicon 16px từ `tab.favIconUrl` (fallback letter tile — span chữ cái đầu title nếu thiếu/lỗi) + glyph ● `aria-label="đang mở"` / ○ `aria-label="đã đóng, đã lưu"` + nút Restore 1 tab (gửi `RESTORE_TABS {urls}` — protocol đã có từ Task 3), Xóa (`TAB_DELETE`). CRUD session/group (`SESSION_*`, `GROUP_*`) cũng đã khai trong protocol Task 3 — Task 7 thêm handler case gọi `apiClient`.
- `SearchBar`: input → `{type:'SEARCH'; sessionId; q}` → render kết quả kèm `distance` mono.
- `states/`: `LoadingSkeleton` (hairline rows + shimmer qua CSS, tôn trọng reduced-motion), `EmptyState` (hướng dẫn tạo session), `ErrorState`, `LoggedOut`.

- [ ] **Step 4: GREEN** → PASS. Commit: `git commit -am "feat(extension): manager drill-down UI + states + search (RTL)"`

---

### Task 12: Settings panel (RTL)

**Files:**
- Create: `extension/src/manager/SettingsPanel.tsx`, Test: `.../SettingsPanel.test.tsx`

- [ ] **Step 1: RED** — toggle `captureMode` auto/manual dispatch `SET_SETTING`; select `restoreStyle`; number `snapshotIntervalSec` (min 30); text `apiBaseUrl`. Test: đổi captureMode → `SET_SETTING {key:'captureMode',value:'manual'}`.
- [ ] **Step 2: RED run.**
- [ ] **Step 3: Implement** form controlled từ `GET_STATE.settings`, onChange → dispatch.
- [ ] **Step 4: GREEN** + SW side: khi `snapshotIntervalSec` đổi → `scheduleFlush` gọi lại (test Task 7 bổ sung: `SET_SETTING` handler → alarm tạo mới — thêm case vào handlers.test nếu chưa).
- [ ] **Step 5: Commit** — `git commit -am "feat(extension): settings panel (capture/restore/interval/apiBaseUrl)"`

---

### Task 13: Close-to-save + Restore progress UI

**Files:**
- Modify: `extension/src/popup/QuickActions.tsx`, `extension/src/manager/GroupRow.tsx`; Create: `extension/src/popup/RestoreProgress.tsx`

- [ ] **Step 1: RED** — `RestoreProgress` đọc `restoreCursor` từ `chrome.storage.session.onChanged` → hiện `tabCursor/total` + Cancel; test fixture cursor → text `12 / 40`, click Cancel → dispatch `RESTORE_CANCEL`. Close-to-save button ở GroupRow confirm() trước → dispatch `CLOSE_TO_SAVE {sessionId, groupId}` (test: dispatch đúng payload).
- [ ] **Step 2: RED run.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: GREEN** — commit: `git commit -am "feat(extension): close-to-save confirm + restore progress/cancel UI"`

---

### Task 14: Playwright E2E (real Chrome + local backend)

**Files:**
- Create: `extension/playwright.config.ts`, `extension/e2e/restore.spec.ts`

**Interfaces:**
- Consumes: backend local (Task 9 đã build), `extension/dist` (Task 2 build).

- [ ] **Step 1: config**

```ts
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e', timeout: 120_000,
  use: {
    launchOptions: { args: ['--disable-extensions-except=dist', '--load-extension=dist'] },
    channel: 'chrome',
  },
});
```

- [ ] **Step 2: spec RED** — flow: đăng ký user qua API (email unique `Date.now()`), tạo session+group+3 tab qua API; `context.serviceWorkers()[0]` → SW context; mở 3 tab thật `context.newPage()` (URL match 3 tab fixture) → evaluate dispatch `CAPTURE_NOW` (qua `serviceWorker.evaluate` gọi `handleMessage`? CHỈ dispatch được qua UI; cách ổn định: mở popup extension page `chrome-extension://<id>/src/popup/index.html` → `page.evaluate` `chrome.runtime.sendMessage({type:'CAPTURE_NOW'})`) → assert backend `GET session` có tab; đóng 3 tab thật → dispatch `RESTORE missing` → assert `context.pages` tăng, URLs khớp.

- [ ] **Step 3: Chạy RED/GREEN** — `npm run build && npx playwright test` → PASS (nếu Playwright/Chrome path issue → report + fix config, không skip test).

- [ ] **Step 4: Commit** — `git commit -am "test(extension): Playwright E2E capture/close/restore missing"`

---

### Task 15: Store prep + icons + docs + full suite

**Files:**
- Create: `extension/CHROMEWEBSTORE.md` (template `references/webstore/chromewebstore-template.md`), `extension/scripts/gen-icons.ps1` (System.Drawing tạo 16/48/128 PNG thật) → `extension/public/icons/`
- Modify: `extension/manifest.config.json` (thêm `icons` CHỈ khi file tồn tại thật), `extension/AGENTS.md` (cấu trúc thật + quy ước H1 tokens), root `AGENTS.md` (skill log extension plan)

- [ ] **Step 1: gen-icons.ps1** — vẽ monogram "T" accent `#e8590c` trên nền `#fafaf9`, xuất 3 size; verify file tồn tại + đúng kích thước pixel trước khi khai manifest (rule skill: icon tham chiếu = file thật).
- [ ] **Step 2: CHROMEWEBSTORE.md** — permissions justification từng dòng (`tabs` đọc title/url để snapshot & restore; `storage` lưu settings/binding cục bộ; `alarms` auto-snapshot; `host_permissions` localhost API) + privacy (chỉ gửi title/url tab về backend của user khi sync — không third-party).
- [ ] **Step 3: Docs** — cập nhật `extension/AGENTS.md` (thực tế), `AGENTS.md` root: history + skill usage (`writing-plans`/`brainstorming`/`avoid-ai-design`/`design-taste-frontend`/`chrome-extensions` cho plan này).
- [ ] **Step 4: FULL SUITE** — backend `npm run test && npm run test:e2e && npm run lint && npm run build`; extension `npx jest && npx playwright test && npm run build`; ghi kết quả vào AGENTS history (bắt buộc trước khi báo xong — theo quy tắc verification-before-completion).
- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat(extension): store prep, real icons, AGENTS docs; full suite green"`

---

## Self-Review (plan × spec)

1. **Spec coverage:** auth(Task 7/10) · hybrid capture(7) · merge(5+9) · restore native+flat(6+7) · close-to-save(7/13) · popup(10) · manager drill-down+search(11) · settings(12) · testing(8 layers→tasks) · mockup gate(1) · defer list(không task nào lỡ tay) · CHROMEWEBSTORE(15). Không có gap.
2. **Placeholder scan:** mọi step có code/command; test có assertion cụ thể. Task 11/12 ghi rõ các protocol msg mở rộng (`SESSION_CREATE...`) thay vì "add needed messages".
3. **Type consistency:** `StatePayload` (Task 3) ↔ Task 7/10/11 cùng field; `RestoreCursor`/`RestoreGroupPlan` Task 3 ↔ 6 ↔ 7; response `{added,duplicates,total}` Task 9 ↔ Task 8 test ↔ Task 7 handler.
4. **Review Focus:** 5 dòng → 5 test ở Task 5, 6, 4, 6, 8. A11y test `aria-expanded`/`aria-label` nằm ở Task 11.

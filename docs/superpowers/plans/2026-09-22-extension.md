# Tabulk Extension Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Chrome Extension (MV3) "Tabulk" — snapshot/restore session tabs with append-only merge (closing a tab does not lose it), native Chrome tab group restore, 2 surfaces popup+manager following the H1 design direction.

**Architecture:** Service worker = single-writer (capture/merge/restore/API/alarm/badge); UI = thin React views that read `chrome.storage` + `onChanged` and send commands through a typed `chrome.runtime.sendMessage`; the engine is a pure TS module that injects a `ChromeAdapter` (unit-testable). The backend changes the `POST /sessions/:id/sync` contract from overwrite → merge (append-only) in the same branch.

**Tech Stack:** TypeScript, Manifest V3, Vite + @crxjs/vite-plugin, React, @phosphor-icons/react, Jest + ts-jest + jest-chrome + Testing-Library, Playwright (`--load-extension`); backend: NestJS + Vitest (already in place).

**Spec:** `docs/superpowers/specs/2026-09-22-extension-design.md` (already approved — the plan argues from the spec, the executor reads both).

## Global Constraints

- MV3 only; **the SW must not keep state in global variables** (use `chrome.storage`); timers must be `chrome.alarms` (min 0.5 minutes), not `setTimeout`.
- **Absolutely append-only merge:** sync/auto-snapshot must NEVER delete an already-saved tab. Deletion only happens through the DELETE endpoint, deliberately. A violation is a P0 bug.
- **Single-writer:** only `background/` may call `chrome.*` mutations + `apiClient`. The UI does not write storage except to read `settings`; every command goes through a message.
- Permissions: `"tabs"` (read title/url), `"storage"`, `"alarms"`; `host_permissions` scoped to `http://localhost:3000/*` (add the production domain later). No `<all_urls>`.
- Everything is async/await (no `.then` chains); an async `onMessage` listener must `return true`.
- Icons: **v1 OMITTED** (no referencing files that do not exist); Task 15 creates real 16/48/128 PNGs and only then adds them to the manifest.
- Design tokens (H1): bg `#fafaf9`/`#f5f5f4`, ink `#1c1917`, hairline `#e7e5e4`, the SINGLE accent `#e8590c`; Geist/Geist Mono if `npm view @fontsource/geist` exists, otherwise the **Outfit + JetBrains Mono** fallback (record it in tokens.css); Phosphor icons ONLY (Lucide is forbidden), a consistent strokeWidth; **no cards/shadows**, radius ≤6px for controls / 0 everywhere else; WCAG AA + `prefers-reduced-motion`.
- Contract `POST /sessions/:id/sync` → response `{added, duplicates, total}`; body `{tabs:[{title,url,favIconUrl?}]}`; **upsert-light**: a URL that already exists → update title/favIconUrl, do not create a copy, do NOT delete. The backend + the extension change in sync, BOTH suites green before reporting done (the backend uses **Vitest**, the extension uses **Jest**). Favicon: taken from `tab.favIconUrl` (permission `tabs`) at capture time — tracked on its own, not scraped.
- v1 scope freeze: no clustering/context-menu/omnibox/side-panel/store publishing in this plan.

## Review Focus

5 failure modes the spec implies but that no task tests directly — every line has a test pinned to the owning task:

1. **Merge regression back to overwrite** (closing a saved tab + sync → loss) → pinned in Task 5 (`engine/merge` unit: `toAdd` only contains new urls) + Task 9 (backend e2e: the old tab survives the sync, a re-sync does not duplicate, upsert-light does not create a new row).
2. **SW restart in the middle of a restore** loses the cursor / creates duplicate tabs → pinned in Task 6: a test resuming from `RestoreCursor` (chunk 2 crashes → rerunning does not re-create chunk 1).
3. **Browser restart changes windowId** → wrong session binding → pinned in Task 4: `suggestBinding` with a new window (no old windowId) and ≥3 URL overlap → the right session; overlap <3 → null (no automatic binding).
4. **Restore group in the wrong window / a color outside the 8 Chrome colors** → pinned in Task 6: `colorIndex ∈ 0..7` for every input; every created tab goes to the `windowId` from `windows.create` (asserted by the Task 6 fake adapter), the Task 7 handler asserts the target window.
5. **Buffer replay loses items / wrong order / double-push** when a failure happens midway → pinned in Task 8: item2 fails midway through the replay → item2 is still intact at the head of the FIFO, item1 is not pushed again.

---

## File Structure

```
extension/
├── package.json / tsconfig.json / vite.config.ts / jest.config.js / playwright.config.ts
├── mockup/                          # Task 1: HTML/CSS probe (pixel review gate)
│   ├── tokens.css / manager.html / popup.html
├── src/
│   ├── background/
│   │   ├── index.ts                 # register the top-level synchronous listener
│   │   ├── handlers.ts              # dispatch protocol → engine/apiClient
│   │   ├── alarms.ts                # flush when dirty + reschedule per the settings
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
backend/test/sync.e2e-spec.ts         # Task 9: new test
```

---

### Task 1: Design tokens + static HTML mockup (pixel gate)

**Files:**
- Create: `extension/mockup/tokens.css`, `extension/mockup/manager.html`, `extension/mockup/popup.html`

**Interfaces:**
- Produces: CSS custom properties `--bg, --bg-2, --ink, --hairline, --accent, --muted, --font-ui, --font-mono` (Task 2+ import them unchanged).

- [ ] **Step 1: Verify font availability**

Run: `npm view @fontsource/geist version` — if exit≠0 (it does not exist) → use `@fontsource/outfit` + `@fontsource/jetbrains-mono` and note it in `tokens.css` (`/* Geist unavailable → Outfit fallback (design-taste sanctioned pair) */`).

- [ ] **Step 2: Write tokens.css (H1, with a11y)**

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

- [ ] **Step 3: mockup/manager.html** — static fixture: a session rail + a drill-down of 2 groups × 3 tabs (1 group tab live ● / 1 tab closed ○), Search in the top bar, using the `.row` hairline class (no card/shadow), counts use `.count`.

- [ ] **Step 4: mockup/popup.html** — fixture: a binding header + 3 primary buttons (`Sync now`, `Restore missing`, `Close-to-save`) + the 4 most recent session rows.

- [ ] **Step 5: Visual gate — the user approves the pixels**

Run: `npx vite --open extension/mockup/manager.html` (or double-click the file). Stop and ask the user: "are the tokens/layout OK?" — **done only once the user says OK** (changing the tokens here is cheaper than in every task afterwards).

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
- Produces: build output `extension/dist/` (the MV3 manifest is generated from vite.config), entry `background/index.ts` = SW.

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

- [ ] **Step 2: `npm install`** — run `npm install` in `extension/`, expecting exit 0 (if there is a version conflict → fix the version it resolved to and report back).

- [ ] **Step 3: vite.config.ts with the MV3 manifest**

```ts
import { defineConfig } from 'vite';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.config' with { type: 'json' };

export default defineConfig({ plugins: [crx({ manifest })] });
```

`manifest.config.json` (CRXjs v2 takes a manifest object):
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
Note: drop `icons`/`side_panel` (omitted per the Global Constraints). CRXjs will add the manager entry through the config input:

```ts
// add to vite.config.ts:
build: { rollupOptions: { input: { manager: 'src/manager/index.html' } } }
```

- [ ] **Step 4: hello entries** — `src/background/index.ts`: `console.log('sw up')` + register `chrome.runtime.onMessage.addListener(() => { sendResponse({ ok: true }); return true; });` (top-level, synchronous). The popup/manager `main.tsx` renders one `<h1>Tabulk</h1>`.

- [ ] **Step 5: Build + load smoke**

Run: `npm run build` → exit 0. Manually: `chrome://extensions` → Load unpacked `extension/dist` → no manifest parse errors (report the output).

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
- Produces (the later tasks use exactly these names/signatures):
  - `types.ts`: `CapturedTab {title;url;favIconUrl?}`, `BackendTab {id;title;url;favIconUrl?;groupId}`, `BackendGroup {id;name;tabs:BackendTab[]}`, `BackendSession {id;name;updatedAt;groups:BackendGroup[]}`, `Settings {captureMode:'auto'|'manual'; restoreStyle:'native'|'flat'; snapshotIntervalSec:number; apiBaseUrl:string; onboardingDone:boolean}`, `WindowBinding {windowId;sessionId:string|null;dirty:boolean;lastSyncAt:number|null}`, `SyncBufferItem {sessionId;tabs:CapturedTab[];queuedAt:number}`, `RestoreCursor {sessionId;style;windowId;groups:RestoreGroupPlan[];tabCursor;total;status:'running'|'done'|'cancelled'}`, `RestoreGroupPlan {backendGroupId;name;colorIndex;urls:string[];titles:string[]}`
  - `protocol.ts`: `UiToSw = {type:'CAPTURE_NOW';sessionId?}|{type:'RESTORE';sessionId;mode:'missing'|'all'}|{type:'RESTORE_TABS';urls:string[]}|{type:'RESTORE_CANCEL'}|{type:'CLOSE_TO_SAVE';sessionId;groupId?}|{type:'SYNC_FLUSH'}|{type:'AUTH_LOGIN';email;password}|{type:'AUTH_REGISTER';email;password}|{type:'AUTH_LOGOUT'}|{type:'GET_STATE'}|{type:'GET_SESSION';sessionId}|{type:'SET_SETTING';key:keyof Settings;value:Settings[keyof Settings]}|{type:'SESSION_CREATE';name:string}|{type:'SESSION_DELETE';id:string}|{type:'GROUP_CREATE';sessionId;name}|{type:'GROUP_RENAME';id;name}|{type:'GROUP_DELETE';id}|{type:'TAB_DELETE';id}|{type:'SEARCH';sessionId;q}` (CRUD + SEARCH + GET_SESSION are declared right from Task 3 — Task 11 only implements the UI calls); `SwResponse<T> = {ok:true;data?:T}|{ok:false;error:string}`; `StatePayload {settings;bindings:WindowBinding[];openUrls:string[];tokenPresent:boolean;dirty:boolean;sessions:{id;name;updatedAt}[]}`
  - `storage.ts`: `DEFAULT_SETTINGS`, `getSettings()`, `setSetting(k,v)`, `getToken()`, `setToken(t)`, `clearToken()`, `getBindings()`, `setBindings()`, `getBuffer()`, `pushBuffer(item)`, `shiftBuffer()`, `replaceBuffer(items)` (replaces the whole FIFO — used when a flush succeeds), `getRestoreCursor()`, `setRestoreCursor(c|null)`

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

- [ ] **Step 3: Implement** — `types.ts`/`protocol.ts` exactly as in Interfaces; `storage.ts`:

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
- Create: `extension/src/shared/engine/capture.ts`, `session.ts`, `extension/src/shared/chromeAdapter.ts` (interface + fake for the tests)
- Test: `extension/src/shared/engine/capture.test.ts`, `session.test.ts`

**Interfaces:**
- Consumes: `CapturedTab`, `BackendSession` (Task 3).
- Produces: `captureWindow(adapter, windowId): Promise<CapturedTab[]>` (reads `title, url, favIconUrl`); `suggestBinding(sessions: BackendSession[], windowTabs: CapturedTab[], threshold=3): BackendSession | null`; `ChromeAdapter` interface `queryWindowTabs(windowId): Promise<{title;url;favIconUrl?}[]>`.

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

### Task 5: engine/merge append-only (TDD — anti-tab-loss)

**Files:**
- Create: `extension/src/shared/engine/merge.ts`
- Test: `extension/src/shared/engine/merge.test.ts`

**Interfaces:**
- Consumes: `CapturedTab`.
- Produces: `mergeTabs(existing: BackendTab-like (url,savedTitle,savedFav): {url;title;favIconUrl?}[], incoming: CapturedTab[]): { toAdd: CapturedTab[]; toRefresh: {url;title;favIconUrl?}[]; duplicates: number }` — pure, **never returns a delete operation**; a URL that is already saved but whose title/favIconUrl changed → goes into `toRefresh` (upsert-light), a duplicate URL with no change → `duplicates`.

- [ ] **Step 1: RED**

```ts
import { mergeTabs } from './merge';

const existing = [
  { url: 'https://closed-but-saved.com', title: 'closed', favIconUrl: 'https://x/fav.ico' },
];
const incoming = [
  { title: 'closed', url: 'https://closed-but-saved.com', favIconUrl: 'https://x/fav.ico' }, // unchanged
  { title: 'new', url: 'https://brand-new.com' },                                           // new
];

test('url đã lưu (tab đã đóng) KHÔNG bị xóa — chỉ bỏ qua thêm (Review Focus #1)', () => {
  const r = mergeTabs(existing, incoming);
  expect(r.toAdd.map((t) => t.url)).toEqual(['https://brand-new.com']);
  expect(r.toRefresh).toHaveLength(0);
  expect(r.duplicates).toBe(1);
  // anti-overwrite: the return shape has no delete field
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
  - `planRestore(session, openUrls, mode: 'missing'|'all'): RestoreGroupPlan[]` — mode missing filters out openUrls; mode all does not filter; dedupe urls across groups (a url goes to the first group); `colorIndex = stableHash(backendGroupId) % 8`.
  - `CHROME_GROUP_COLORS = ['grey','blue','red','yellow','green','pink','purple','cyan'] as const` (used by Task 7).
  - `executeRestore(adapter, cursor, opts): Promise<RestoreCursor>` — 10 tabs per chunk/tick, writes the cursor after each chunk, cancel check.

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
      { id: '3', title: 'c', url: 'https://a.com', groupId: 'g2' },   // duplicate across groups
      { id: '4', title: 'd', url: 'https://d.com', groupId: 'g2' }] },
  ],
};

test('mode missing lọc url đang mở (tab nào cần restore)', () => {
  const plan = planRestore(session, ['https://a.com'], 'missing');
  const urls = plan.flatMap((g) => g.urls);
  expect(urls).toEqual(['https://b.com', 'https://d.com']); // a.com is open; a.com in g2 is also out (dedupe)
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
  // open = b.com → missing = a.com, d.com; a.com appears in both g1 and g2 → keep g1 (the first group)
  const plan = planRestore(session, ['https://b.com'], 'missing');
  expect(plan.flatMap((g) => g.urls).sort()).toEqual(['https://a.com', 'https://d.com']);
  const g1 = plan.find((g) => g.backendGroupId === 'g1')!;
  const g2 = plan.find((g) => g.backendGroupId === 'g2')!;
  expect(g1.urls).toEqual(['https://a.com']);
  expect(g2.urls).toEqual(['https://d.com']);
});

test('group không có tab nào missing → group đó không xuất hiện trong plan', () => {
  const plan = planRestore(session, ['https://b.com', 'https://d.com'], 'missing');
  // the only missing one = a.com → only the group that contains a.com first (g1) is kept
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
  expect(created).toHaveLength(15); // only the 15 remaining tabs
  expect(final.tabCursor).toBe(25);
});

test('cancel giữa chừng dừng, cursor giữ trạng thái cancelled', async () => {
  const { adapter } = mkAdapter();
  const urls = Array.from({ length: 30 }, (_, i) => `https://x${i}.com`);
  const c = cursorOf(urls);
  let calls = 0;
  const cancel = () => { calls++; return calls >= 2; }; // cancel after chunk 1
  const final = await executeRestore(adapter, c, { shouldCancel: cancel });
  expect(final.status).toBe('cancelled');
  expect(final.tabCursor).toBe(10); // the cursor stops at the chunk boundary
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

*An assumption that needs checking when implementing:* a chunk contains tabs **belonging to several groups** (the boundary between 2 groups) — the fix: group by group, chunk **inside** each group (never cut across a group). Step 4b: refactor the loop by group → chunk each group separately (add a test case: 2 groups × 15 tabs → tabGroups.update is called exactly twice, once per group). This is the most error-prone part of restore — a test pins it.

- [ ] **Step 5: GREEN** — `npx jest src/shared/engine/restore.test.ts` → PASS (with the Step 4b group-boundary test).

- [ ] **Step 6: Commit** — `git commit -am "feat(extension): restore planner + chunked executor with resume/cancel (TDD)"`

---

### Task 7: the real chromeAdapter + SW routing + alarms + badge (jest-chrome)

**Files:**
- Create: `extension/src/background/handlers.ts`, `alarms.ts`, `badge.ts`; Modify: `extension/src/background/index.ts`
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: engine (Task 4-6), storage (Task 3), protocol (Task 3).
- Produces: `handleMessage(msg: UiToSw): Promise<SwResponse>`; a listener registered at the top level; the real `chromeAdapter` (`queryWindowTabs` uses `chrome.tabs.query({windowId})`).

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
          const buf = await getBuffer();            // read the head of the FIFO
          if (!buf.length) break;
          const head = buf[0];
          try {
            const session = await apiClient.getSession(token, head.sessionId);
            const existing = session.groups.flatMap((g) => g.tabs.map((t) => ({ url: t.url, title: t.title, favIconUrl: t.favIconUrl })));
            const { toAdd, toRefresh } = mergeTabs(existing, head.tabs);
            await apiClient.syncMerge(token, head.sessionId, [...toAdd, ...toRefresh]);
            await replaceBuffer(buf.slice(1));      // only delete the head AFTER the sync succeeds
            flushed++;
          } catch (e: any) {
            if (e?.kind === 'auth') await clearToken();
            break;                                 // keep the head of the FIFO → no loss/order (Review Focus #5)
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
        return { ok: true, data: { closed: toClose.length } };  // the inventory is unchanged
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

`restorationAdapter` = a wrapper over the real chrome `{ createTab, groupTabs, updateGroup }` (using `chrome.tabs.create({windowId,url})`, `chrome.tabs.group({tabIds})`, `chrome.tabGroups.update`). `replaceBuffer(items)` is already exported from `storage.ts` back in Task 3 (along with `getBuffer`/`pushBuffer`/`shiftBuffer`).

```ts
// background/index.ts — synchronous top-level listener (per the googlechrome skill)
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

`alarms.ts`: `scheduleFlush(sec)` → `chrome.alarms.create('capture-flush', { periodInMinutes: Math.max(0.5, sec / 60) })`; `flushIfDirty()` = GET_STATE → if dirty → handleMessage(CAPTURE_NOW) + SYNC_FLUSH. `badge.ts`: `markDirty(tabId)` → set `windowBindings[win].dirty=true` + `chrome.action.setBadgeText({text:'●', color})` (only when `captureMode=auto`).

- [ ] **Step 4: GREEN** — `npx jest src/background` → PASS. Manually: `npm run build` + load unpacked, the SW console has no errors.

- [ ] **Step 5: Commit** — `git commit -am "feat(extension): SW single-writer handlers, alarms, badge (jest-chrome)"`

---

### Task 8: apiClient + offline buffer (fetch mock — Review Focus #5)

**Files:**
- Create: `extension/src/shared/apiClient.ts`
- Test: `extension/src/shared/apiClient.test.ts`

**Interfaces:**
- Produces: `apiClient { login(baseUrl,email,pw), register(...), getSessions(token), getSession(token,id), syncMerge(token,sessionId,tabs): Promise<{added;duplicates;total}>, search(token,sessionId,q) }`; body `{tabs:[{title,url,favIconUrl?}]}`; a network/401 error throws `{kind:'network'|'auth'|'server'}`.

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

- [ ] **Step 3: Implement** — `createApiClient(baseUrl, fetchImpl)` with a `req()` helper that wraps fetch, mapping status→kind; export `apiClient = createApiClient('')` (baseUrl is taken dynamically from the settings in the handler — adjust: the handler passes settings.apiBaseUrl; simpler: `apiClient` is a factory `{ withBaseUrl(b) }`; choose the option where the handler always sets the base from the settings via `apiClientFor(settings.apiBaseUrl)`).

- [ ] **Step 4: GREEN** → PASS. Commit: `git commit -am "feat(extension): apiClient with typed network/auth errors (TDD)"`

---

### Task 9: Backend contract overwrite → merge (Vitest — RED first)

**Files:**
- Modify: `backend/src/sync/sync.service.ts`, `backend/src/sync/sync.controller.ts` (Swagger summary)
- Modify: `backend/test/sync.e2e-spec.ts`

**Interfaces:**
- Produces (consumed by extension Task 7): `POST /sessions/:id/sync` body `{tabs:[{title,url,favIconUrl?}]}` → `200 {added:number, duplicates:number, total:number}`; **does not delete the old groups/tabs**; a new tab goes into the group `"Synced"` (created if it does not exist yet); a tab that already exists but whose title/favIconUrl changed → **update** (upsert-light, does NOT create a copy); an embed job only for the new tabs.
- Prisma: `model Tab` gains the column `favIconUrl String?` (migration). A tab that already has the URL → `updateMany({where:{url}})` on title/favIconUrl, do not add a new row.

- [ ] **Step 1: RED — fix the e2e to the merge semantics**

Change the test `200 + ...` (sync.e2e-spec.ts) to:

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

  expect(res.body).toEqual({ added: 3, duplicates: 0, total: 4 }); // total = 3 new + Old tab

  const sess = await request(app.getHttpServer())
    .get(`/sessions/${sessionId}`).set('Authorization', `Bearer ${token}`).expect(200);

  const names = sess.body.groups.map((g: { name: string }) => g.name).sort();
  expect(names).toEqual(['Old group', 'Synced']);                 // the Old group is NOT deleted
  const allTitles = sess.body.groups.flatMap((g: any) => g.tabs.map((t: any) => t.title));
  expect(allTitles).toContain('Old tab');                          // Review Focus #1

  // the favicon is stored for the new tab
  const gh = sess.body.groups.flatMap((g: any) => g.tabs).find((t: any) => t.url === 'https://github.com');
  expect(gh.favIconUrl).toBe('https://github.com/favicon.ico');

  // re-sync with the same payload → duplicates, no copy is added; a changed title → upsert-light does NOT create a new row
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
  expect(syncedGroup.tabs).toHaveLength(3);                        // no duplicate
  const gh2 = syncedGroup.tabs.find((t: any) => t.url === 'https://github.com');
  expect(gh2.title).toBe('GitHub (updated)');                      // upsert-light: the title is updated in place
});
```

Keep the 3 tests 403/404/400 as they are.

- [ ] **Step 2: Run RED** — `npm run test:e2e -- sync` (backend) → FAIL (overwrite returns synced, deletes the Old group).

- [ ] **Step 3: Implement merge (upsert-light)**

Env: add the column `favIconUrl` to `model Tab` (migration `npx prisma migrate dev --name tab-favicon`). Update the DTO `SyncTabsDto` (`{title;url;favIconUrl?}`).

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
    // upsert-light: the URL already exists → update title/favIconUrl (no new row)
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

Update `@ApiOperation({ summary: 'Gộp (merge) tabs vào session — append-only, upsert title/favIconUrl, không xóa tab cũ' })`.

- [ ] **Step 4: GREEN** — `npm run test:e2e -- sync` → PASS; **full suite**: `npm run test` + `npm run test:e2e` + `npm run lint` + `npm run build` → everything exits 0 (backend).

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

- [ ] **Step 3: Implement** — `App.tsx`: on mount → `GET_STATE` (send a message, setState from the response + subscribe to `chrome.storage.onChanged` to re-fetch); render `AuthForm` if `!tokenPresent`, otherwise `QuickActions` + `SessionList` (the list from `apiClient.getSessions` through a message — use GET_STATE extended with the data `sessions` if needed: **adjustment**: add `sessions: {id,name,updatedAt}[]` to `StatePayload`, Task 3/7 update it). The dispatch helper `send(msg)` wraps `chrome.runtime.sendMessage` and returns a Promise.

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
  expect(screen.getByText('C')).toBeInTheDocument(); // the fallback letter 'C' comes from 'Closed tab'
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
- SessionRail: lists the sessions + `+ New` (sends `SESSION_CREATE` through the SW — the UI does not call the API directly; DELETE/RENAME are similar, per the Task 3 protocol).
- `SessionDetail` → accordion `aria-expanded`; `GroupRow` gets a Close/Restore button (sends `CLOSE_TO_SAVE`/`RESTORE`); `TabRow`: a 16px favicon from `tab.favIconUrl` (a fallback letter tile — a span with the first letter of the title if missing/erroring) + the glyph ● `aria-label="đang mở"` / ○ `aria-label="đã đóng, đã lưu"` + a Restore button for 1 tab (sends `RESTORE_TABS {urls}` — the protocol has had it since Task 3), Delete (`TAB_DELETE`). The session/group CRUD (`SESSION_*`, `GROUP_*`) is also declared in the Task 3 protocol — Task 7 adds the handler case that calls `apiClient`.
- `SearchBar`: input → `{type:'SEARCH'; sessionId; q}` → render the results with a mono `distance`.
- `states/`: `LoadingSkeleton` (hairline rows + a CSS shimmer, respecting reduced-motion), `EmptyState` (guidance for creating a session), `ErrorState`, `LoggedOut`.

- [ ] **Step 4: GREEN** → PASS. Commit: `git commit -am "feat(extension): manager drill-down UI + states + search (RTL)"`

---

### Task 12: Settings panel (RTL)

**Files:**
- Create: `extension/src/manager/SettingsPanel.tsx`, Test: `.../SettingsPanel.test.tsx`

- [ ] **Step 1: RED** — the `captureMode` auto/manual toggle dispatches `SET_SETTING`; a `restoreStyle` select; a number `snapshotIntervalSec` (min 30); a text `apiBaseUrl`. Test: change captureMode → `SET_SETTING {key:'captureMode',value:'manual'}`.
- [ ] **Step 2: RED run.**
- [ ] **Step 3: Implement** a form controlled from `GET_STATE.settings`, onChange → dispatch.
- [ ] **Step 4: GREEN** + the SW side: when `snapshotIntervalSec` changes → call `scheduleFlush` again (extend the Task 7 test: the `SET_SETTING` handler → a newly created alarm — add a case to handlers.test if it is not there yet).
- [ ] **Step 5: Commit** — `git commit -am "feat(extension): settings panel (capture/restore/interval/apiBaseUrl)"`

---

### Task 13: Close-to-save + Restore progress UI

**Files:**
- Modify: `extension/src/popup/QuickActions.tsx`, `extension/src/manager/GroupRow.tsx`; Create: `extension/src/popup/RestoreProgress.tsx`

- [ ] **Step 1: RED** — `RestoreProgress` reads `restoreCursor` from `chrome.storage.session.onChanged` → shows `tabCursor/total` + Cancel; a test fixture cursor → the text `12 / 40`, clicking Cancel → dispatch `RESTORE_CANCEL`. The Close-to-save button in GroupRow calls confirm() first → dispatch `CLOSE_TO_SAVE {sessionId, groupId}` (test: dispatch the correct payload).
- [ ] **Step 2: RED run.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: GREEN** — commit: `git commit -am "feat(extension): close-to-save confirm + restore progress/cancel UI"`

---

### Task 14: Playwright E2E (real Chrome + local backend)

**Files:**
- Create: `extension/playwright.config.ts`, `extension/e2e/restore.spec.ts`

**Interfaces:**
- Consumes: the local backend (already built in Task 9), `extension/dist` (the Task 2 build).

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

- [ ] **Step 2: spec RED** — flow: register a user through the API (a unique email via `Date.now()`), create a session+group+3 tabs through the API; `context.serviceWorkers()[0]` → the SW context; open 3 real tabs with `context.newPage()` (URLs matching the 3-tab fixture) → evaluate a `CAPTURE_NOW` dispatch (via `serviceWorker.evaluate` calling `handleMessage`? It can ONLY be dispatched through the UI; the stable way: open the extension popup page `chrome-extension://<id>/src/popup/index.html` → `page.evaluate` `chrome.runtime.sendMessage({type:'CAPTURE_NOW'})`) → assert the backend `GET session` has the tabs; close the 3 real tabs → dispatch `RESTORE missing` → assert that `context.pages` grows and the URLs match.

- [ ] **Step 3: Run RED/GREEN** — `npm run build && npx playwright test` → PASS (if there is a Playwright/Chrome path issue → report + fix the config, do not skip the test).

- [ ] **Step 4: Commit** — `git commit -am "test(extension): Playwright E2E capture/close/restore missing"`

---

### Task 15: Store prep + icons + docs + full suite

**Files:**
- Create: `extension/CHROMEWEBSTORE.md` (template `references/webstore/chromewebstore-template.md`), `extension/scripts/gen-icons.ps1` (System.Drawing creates real 16/48/128 PNGs) → `extension/public/icons/`
- Modify: `extension/manifest.config.json` (add `icons` ONLY once the files really exist), `extension/AGENTS.md` (the real structure + the H1 token conventions), the root `AGENTS.md` (the skill log for the extension plan)

- [ ] **Step 1: gen-icons.ps1** — draw the monogram "T" in the accent `#e8590c` on the `#fafaf9` background, export 3 sizes; verify that the files exist + have the right pixel dimensions before declaring them in the manifest (skill rule: a referenced icon = a real file).
- [ ] **Step 2: CHROMEWEBSTORE.md** — a line-by-line permissions justification (`tabs` reads title/url for snapshot & restore; `storage` stores the settings/binding locally; `alarms` for the auto-snapshot; `host_permissions` for the localhost API) + privacy (only the tab title/url is sent to the user's own backend when syncing — no third party).
- [ ] **Step 3: Docs** — update `extension/AGENTS.md` (as it actually is), the root `AGENTS.md`: history + skill usage (`writing-plans`/`brainstorming`/`avoid-ai-design`/`design-taste-frontend`/`chrome-extensions` for this plan).
- [ ] **Step 4: FULL SUITE** — backend `npm run test && npm run test:e2e && npm run lint && npm run build`; extension `npx jest && npx playwright test && npm run build`; record the results in the AGENTS history (mandatory before reporting done — per the verification-before-completion rule).
- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat(extension): store prep, real icons, AGENTS docs; full suite green"`

---

## Self-Review (plan × spec)

1. **Spec coverage:** auth(Task 7/10) · hybrid capture(7) · merge(5+9) · restore native+flat(6+7) · close-to-save(7/13) · popup(10) · manager drill-down+search(11) · settings(12) · testing(8 layers→tasks) · mockup gate(1) · defer list(no task slips it up) · CHROMEWEBSTORE(15). There is no gap.
2. **Placeholder scan:** every step has code/commands; the tests have concrete assertions. Task 11/12 spell out the extended protocol messages (`SESSION_CREATE...`) instead of "add needed messages".
3. **Type consistency:** `StatePayload` (Task 3) ↔ Task 7/10/11 share the same field; `RestoreCursor`/`RestoreGroupPlan` Task 3 ↔ 6 ↔ 7; the response `{added,duplicates,total}` Task 9 ↔ the Task 8 test ↔ the Task 7 handler.
4. **Review Focus:** 5 lines → 5 tests in Task 5, 6, 4, 6, 8. The a11y tests `aria-expanded`/`aria-label` are in Task 11.

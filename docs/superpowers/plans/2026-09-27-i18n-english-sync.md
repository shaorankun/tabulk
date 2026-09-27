# Bilingual UI (vi/en) + Repository-Wide English Sync — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the extension UI bilingual (Vietnamese default, English switchable at runtime) and convert all project-owned content — code comments, test names, docs, READMEs, AGENTS files, SQL/Python/infra comments — to English, guarded by a script that fails on any Vietnamese left behind.

**Architecture:** A hand-written TypeScript message catalog in `extension/src/shared/i18n/` (no new dependency), consumed through a React context. `en` is the compile-time source of truth; `vi` is typed against it so a missing key is a type error. A root-level Node script scans git-tracked files for Vietnamese diacritics and fails the build.

**Tech Stack:** TypeScript 4.9, React 17, Jest 27 + ts-jest + @testing-library/react, Playwright, Vite + CRXjs, NestJS (backend), pytest (ai-service), plain Node ESM script (guard).

**Spec:** `docs/superpowers/specs/2026-09-27-i18n-english-sync-design.md`

## Global Constraints

- Commit messages are **English**, Conventional Commits format. Decided by the user on 2026-09-27, recorded in root `AGENTS.md`.
- Vietnamese is **allowed** in exactly one source file: `extension/src/shared/i18n/messages.ts`. It is also allowed in the guard script's allowlist, and in `.agents/skills/**` and `backend/.agents/skills/**`.
- No new runtime dependency. The i18n layer is hand-written.
- `chrome.i18n` must not be used. It has no locale setter, so it cannot satisfy a runtime language setting.
- No API contract change between `extension` ↔ `backend` ↔ `ai-service`. `Settings` is extension-internal (chrome storage), so adding `lang` to it is not a contract change.
- `Settings` is read/written through `shared/storage.ts`; `SET_SETTING` types as `keyof Settings` and needs no protocol change.
- Per `extension/AGENTS.md`: no component may call `chrome.*` directly — wrap it in `shared/`. `chrome.runtime.sendMessage` is always called with 2 args.
- Verify before reporting done: `npx jest && npx playwright test && npm run build` from `extension/`, plus the guard from the repo root.
- Vietnamese diacritic test regex used throughout: `/[\u00C0-\u1EF9]/`.

## Review Focus

Five input classes the spec implies that no task's happy-path test naturally covers:

1. **Language switched while a dialog is open.** A `ConfirmDialog` for "Xóa session?" is rendered, then the user picks English. The dialog's title, message, and confirm label must re-render in English. Pinned in Task 4.
2. **`lang: 'en'` already in storage on first paint.** The provider initializes to `'vi'` and upgrades asynchronously, so the first frame renders Vietnamese. That frame is the loading state only. Pinned in Task 1: once storage resolves, no Vietnamese text remains in the DOM.
3. **A count of exactly 1 in a plural message.** "Split into {count} groups" must read "Split into 1 group", and "Move {count} tabs" must read "Move 1 tab". Pinned in Task 1.
4. **An error code with no `error.*` mapping.** A new machine code from the background must render as itself rather than blank or throwing. Pinned in Task 6.
5. **`document.documentElement.lang` must track the setting.** A screen-reader user switching to English needs the document language to change too, not just the visible text. Pinned in Task 2.

---

### Task 1: i18n foundation

**Files:**
- Create: `extension/src/shared/i18n/messages.ts`
- Create: `extension/src/shared/i18n/translate.ts`
- Create: `extension/src/shared/i18n/I18nProvider.tsx`
- Create: `extension/src/shared/i18n/translate.test.ts`
- Modify: `extension/src/shared/types.ts` (add `lang` to `Settings`)
- Modify: `extension/src/shared/storage.ts` (default + `onSettingsChanged`)
- Modify: `extension/src/test/mockStorage.ts` (make `onChanged` a real dispatcher)

**Interfaces:**
- Produces: `Lang`, `MessageValue`, `MessageKey`, `en`, `vi` from `i18n/messages.ts`.
- Produces: `translate(lang: Lang, key: MessageKey, params?: Params): string` and `Params` from `i18n/translate.ts`.
- Produces: `I18nValue { lang: Lang; t: (key: MessageKey, params?: Params) => string }`, `I18nProvider`, `useI18n(): I18nValue` from `i18n/I18nProvider.tsx`.
- Produces: `onSettingsChanged(listener: () => void): () => void` from `shared/storage.ts`.
- Consumed by every later task. `useI18n()` must work **without** a provider mounted — its default context value is a real Vietnamese translator — so all 177 existing component tests keep passing untouched.

- [ ] **Step 1: Write the message catalogs**

Create `extension/src/shared/i18n/messages.ts`. `en` is the source of truth; `vi` is typed against it.

```ts
export type Lang = 'vi' | 'en';
export type MessageValue = string | { one: string; other: string };

export const en = {
  'common.cancel': 'Cancel',
  'common.delete': 'Delete',
  'common.rename': 'Rename',
  'common.retry': 'Retry',
  'common.loading': 'Loading',

  'auth.email': 'Email',
  'auth.password': 'Password',
  'auth.login': 'Sign in',
  'auth.register': 'Sign up',
  'auth.genericError': 'Error',

  'popup.boundSession': 'Bound session',
  'popup.changeBoundAria': 'Change bound session',
  'popup.changePlaceholder': 'Change…',
  'popup.chooseSession': 'Choose session…',
  'popup.unbound': '— released —',
  'popup.noSession': '— no session yet —',
  'popup.tabsCount': { one: '{count} tab', other: '{count} tabs' },
  'popup.syncDone': 'Session synced',
  'popup.syncFailed': 'Sync failed',
  'popup.notSynced': 'not synced',
  'popup.syncing': 'Syncing…',
  'popup.syncNow': 'Sync now',
  'popup.restoreMissing': 'Restore missing',
  'popup.closeToSave': 'Close-to-save',
  'popup.openManager': 'Open manager',
  'popup.emptySessions': 'No sessions yet — press Sync now to create one',
  'popup.restoreProgress': 'Restoring {cursor} / {total}',
  'popup.progressAria': 'Progress',

  'manager.helpAria': 'Help',
  'manager.helpTitle': 'How to use',
  'manager.settings': 'Settings',
  'manager.newSession': '+ New session',
  'manager.renameSessionAria': 'Session name',
  'manager.bindWindowAria': 'Bind window to {name}',
  'manager.bindWindowTitle': 'Bind this window to a different session',
  'manager.deleteSessionAria': 'Delete session {name}',
  'manager.deleteSessionTitle': 'Delete session',
  'manager.unsavedChanges': 'Unsaved changes',
  'manager.synced': 'Synced',
  'manager.tabsGroupsCount': '{tabs} tabs · {groups} groups',
  'manager.deleteSessionConfirmTitle': 'Delete session?',
  'manager.deleteSessionConfirmMessage':
    'Delete session "{name}" with {tabs} saved tabs and {groups} groups?',
  'manager.deleteSessionConfirmGeneric': 'Delete this session?',
  'manager.groupNameAria': 'Group name',
  'manager.newGroupPlaceholder': 'New group name',
  'manager.addGroup': '+ Add group',

  'group.closeConfirmTitle': 'Close group?',
  'group.closeConfirmMessage': 'Close the modified tabs in "{name}" to save?',
  'group.closeConfirmLabel': 'Close to save',
  'group.closeAria': 'Close group',
  'group.restoreAria': 'Restore group',
  'group.splitAria': 'Split group',
  'group.splitConfirmTitle': 'Split group?',
  'group.splitConfirmMessage': 'Automatically split "{name}" into topic groups?',
  'group.splitConfirmLabel': 'Split',
  'group.splitDone': { one: 'Split into 1 group', other: 'Split into {count} groups' },
  'group.deleteAria': 'Delete group',
  'group.deleteConfirmTitle': 'Delete group?',
  'group.deleteConfirmMessage': 'Delete "{name}" with {count} saved tabs?',
  'group.deleteConfirmLabel': 'Delete group',
  'group.moveAria': 'Move to group',
  'group.moveTitle': 'Move tabs to another group',
  'group.moveHint': 'Select tabs in the list above, then:',
  'group.moveTargetAria': 'Choose destination group',
  'group.moveSubmit': { one: 'Move 1 tab', other: 'Move {count} tabs' },

  'tab.statusOpen': 'open',
  'tab.statusClosedSaved': 'closed, saved',
  'tab.moveAria': 'Move tab to group',
  'tab.restoreAria': 'Restore tab',
  'tab.keepOn': 'Keep when closed',
  'tab.keepOff': 'Stop keeping when closed',
  'tab.closeAndKeepAria': 'Close & keep',
  'tab.closeAndKeepTitle': 'Close & keep (restorable)',
  'tab.removeAria': 'Remove tab',

  'search.placeholder': 'Search tabs in this session…',
  'search.aria': 'Search tabs',
  'search.searching': 'Searching…',
  'search.noResults': 'No results for "{query}"',
  'search.failed': 'Error: {error}',
  'search.revealAria': 'Show "{title}" in the session',

  'settings.title': 'Settings',
  'settings.captureMode': 'Capture mode',
  'settings.restoreStyle': 'Restore style',
  'settings.native': 'Native groups',
  'settings.flat': 'Flat (no groups)',
  'settings.snapshotInterval': 'Snapshot interval (seconds)',
  'settings.theme': 'Theme',
  'settings.themeSystem': 'System',
  'settings.themeLight': 'Light',
  'settings.themeDark': 'Dark',
  'settings.language': 'Language',
  'settings.languageVi': 'Vietnamese',
  'settings.languageEn': 'English',
  'settings.apiBaseUrl': 'API base URL',

  'state.emptyTitle': 'No sessions yet',
  'state.emptyBody': 'Create a new session to start saving your tabs.',
  'state.emptyAction': '+ Create session',
  'state.errorPrefix': 'Error: {message}',
  'state.loggedOutBody': 'Not signed in.',

  'help.title': 'Quick guide',
  'help.syncBody':
    'Captures every open tab in the window into the bound session. A solid dot next to a tab means it is open; a faded dot means it is closed but still saved.',
  'help.captureBody':
    'Auto — captures on a snapshot interval (set in Settings). Manual — captures only when you press Sync now. Manual uses less memory.',
  'help.restoreBody':
    'Native — reopened tabs land back in the same groups they were saved in. Flat — tabs open without groups.',
  'help.graceTitle': '120-second grace period',
  'help.graceBody':
    'A tab you just closed is not deleted immediately. For the first 120 seconds it still belongs to the session and Restore still works — protection against closing a tab by accident. After 120 seconds it is cleaned out of the session. Use Close & keep to keep one tab permanently.',
  'help.keepBody':
    'Press the bookmark icon to keep a tab when it closes — it stays in the session and cleanup never removes it, no matter how long it has been closed.',
  'help.bindBody':
    'Each Chrome window is bound to one session. Sync now always captures into the bound session. Change the binding (the link icon) to move the window to a different session.',

  'error.notAuthenticated': 'Not signed in',
  'error.noSessionBinding': 'This window is not bound to a session',
  'error.sessionExpired': 'Your session expired, please sign in again',
  'error.queuedOffline': 'Offline — changes are queued and will sync later',
  'error.sessionLoadFailed': 'Could not load the session',
  'error.searchFailed': 'Search failed',
  'error.splitFailed': 'Split failed',
  'error.unknownMessage': 'Something went wrong',
} as const;

export type MessageKey = keyof typeof en;

export const vi: Record<MessageKey, MessageValue> = {
  'common.cancel': 'Hủy',
  'common.delete': 'Xóa',
  'common.rename': 'Đổi tên',
  'common.retry': 'Thử lại',
  'common.loading': 'Đang tải',

  'auth.email': 'Email',
  'auth.password': 'Mật khẩu',
  'auth.login': 'Đăng nhập',
  'auth.register': 'Đăng ký',
  'auth.genericError': 'Lỗi',

  'popup.boundSession': 'Session đang bind',
  'popup.changeBoundAria': 'Đổi session đang bind',
  'popup.changePlaceholder': 'Đổi…',
  'popup.chooseSession': 'Chọn session…',
  'popup.unbound': '— đã giải phóng —',
  'popup.noSession': '— chưa có session —',
  'popup.tabsCount': { one: '{count} tab', other: '{count} tab' },
  'popup.syncDone': 'Đã đồng bộ session',
  'popup.syncFailed': 'Sync thất bại',
  'popup.notSynced': 'chưa sync',
  'popup.syncing': 'Syncing…',
  'popup.syncNow': 'Sync now',
  'popup.restoreMissing': 'Restore missing',
  'popup.closeToSave': 'Close-to-save',
  'popup.openManager': 'Open manager',
  'popup.emptySessions': 'Chưa có session — bấm Sync now để tạo',
  'popup.restoreProgress': 'Khôi phục {cursor} / {total}',
  'popup.progressAria': 'Tiến trình',

  'manager.helpAria': 'Trợ giúp',
  'manager.helpTitle': 'Hướng dẫn sử dụng',
  'manager.settings': 'Cài đặt',
  'manager.newSession': '+ Tạo session',
  'manager.renameSessionAria': 'Tên session',
  'manager.bindWindowAria': 'Gắn window này vào {name}',
  'manager.bindWindowTitle': 'Đổi binding của window này sang session',
  'manager.deleteSessionAria': 'Xóa session {name}',
  'manager.deleteSessionTitle': 'Xóa session',
  'manager.unsavedChanges': 'Có thay đổi chưa lưu',
  'manager.synced': 'Đã đồng bộ',
  'manager.tabsGroupsCount': '{tabs} tab · {groups} group',
  'manager.deleteSessionConfirmTitle': 'Xóa session?',
  'manager.deleteSessionConfirmMessage':
    'Xóa session "{name}" cùng {tabs} tab · {groups} group đã lưu?',
  'manager.deleteSessionConfirmGeneric': 'Xóa session này?',
  'manager.groupNameAria': 'Tên group',
  'manager.newGroupPlaceholder': 'Tên group mới',
  'manager.addGroup': '+ Thêm group',

  'group.closeConfirmTitle': 'Đóng group?',
  'group.closeConfirmMessage': 'Đóng tab đã sửa của group "{name}" để lưu?',
  'group.closeConfirmLabel': 'Đóng để lưu',
  'group.closeAria': 'Đóng group',
  'group.restoreAria': 'Mở lại group',
  'group.splitAria': 'Tách group',
  'group.splitConfirmTitle': 'Tách group?',
  'group.splitConfirmMessage': 'Tự tách group "{name}" thành nhiều nhóm theo chủ đề?',
  'group.splitConfirmLabel': 'Tách',
  'group.splitDone': { one: 'Đã tách → 1 nhóm', other: 'Đã tách → {count} nhóm' },
  'group.deleteAria': 'Xóa group',
  'group.deleteConfirmTitle': 'Xóa group?',
  'group.deleteConfirmMessage': 'Xóa group "{name}" cùng {count} tab đã lưu?',
  'group.deleteConfirmLabel': 'Xóa group',
  'group.moveAria': 'Chuyển sang group',
  'group.moveTitle': 'Chuyển tab sang group khác',
  'group.moveHint': 'Chọn tab ở list trên, rồi:',
  'group.moveTargetAria': 'Chọn group đích',
  'group.moveSubmit': { one: 'Chuyển 1 tab', other: 'Chuyển {count} tab' },

  'tab.statusOpen': 'đang mở',
  'tab.statusClosedSaved': 'đã đóng, đã lưu',
  'tab.moveAria': 'Chuyển tab sang group',
  'tab.restoreAria': 'Mở lại tab',
  'tab.keepOn': 'Giữ lại khi đóng',
  'tab.keepOff': 'Bỏ giữ lại khi đóng',
  'tab.closeAndKeepAria': 'Đóng & giữ',
  'tab.closeAndKeepTitle': 'Đóng & giữ (restorable)',

  'tab.removeAria': 'Xóa tab',

  'search.placeholder': 'Tìm tab trong session…',
  'search.aria': 'Tìm tab',
  'search.searching': 'Đang tìm…',
  'search.noResults': 'Không có kết quả cho "{query}"',
  'search.failed': 'Lỗi: {error}',
  'search.revealAria': 'Hiện tab "{title}" trong session',

  'settings.title': 'Cài đặt',
  'settings.captureMode': 'Chế độ capture',
  'settings.restoreStyle': 'Cách khôi phục',
  'settings.native': 'Native groups',
  'settings.flat': 'Flat (không gom group)',
  'settings.snapshotInterval': 'Chu kỳ snapshot (giây)',
  'settings.theme': 'Giao diện',
  'settings.themeSystem': 'Theo hệ thống',
  'settings.themeLight': 'Sáng',
  'settings.themeDark': 'Tối',
  'settings.language': 'Ngôn ngữ',
  'settings.languageVi': 'Tiếng Việt',
  'settings.languageEn': 'Tiếng Anh',
  'settings.apiBaseUrl': 'API base URL',

  'state.emptyTitle': 'Chưa có session',
  'state.emptyBody': 'Tạo session mới để bắt đầu lưu tabs của bạn.',
  'state.emptyAction': '+ Tạo session',
  'state.errorPrefix': 'Lỗi: {message}',
  'state.loggedOutBody': 'Chưa kết nối tài khoản.',

  'help.title': 'Hướng dẫn nhanh',
  'help.syncBody':
    'Chụp tất cả tab đang mở của window vào session đang bind. Dấu chấm xanh cạnh tab nghĩa là tab đang mở; chấm mờ là tab đã đóng nhưng vẫn được lưu.',
  'help.captureBody':
    'Auto — tự chụp theo chu kỳ snapshot (đặt trong Cài đặt). Manual — chỉ chụp khi bạn bấm Sync now. Để tiết kiệm RAM, nên dùng Manual.',
  'help.restoreBody':
    'Native — khi restore, tab được mở gom đúng vào group như lúc lưu. Flat — mở trần, không gom group.',
  'help.graceTitle': 'Grace period 120 giây',
  'help.graceBody':
    'Tab vừa đóng chưa bị xóa ngay. Trong 120 giây đầu, tab vẫn thuộc về session và nút restore còn hoạt động — đề phòng bạn đóng nhầm. Qua 120 giây, tab bị dọn khỏi session. Bấm Đóng & giữ để giữ một tab vĩnh viễn, không bị dọn.',
  'help.keepBody':
    'Bấm biểu tượng bookmark để giữ tab khi đóng — tab vẫn nằm trong session, không bị cleanup dọn đi dù đã đóng lâu.',
  'help.bindBody':
    'Mỗi cửa sổ Chrome gắn với 1 session. "Sync now" luôn chụp vào session đang bind. Đổi bind (biểu tượng nối) để chuyển cửa sổ sang session khác.',

  'error.notAuthenticated': 'Chưa đăng nhập',
  'error.noSessionBinding': 'Cửa sổ này chưa gắn với session nào',
  'error.sessionExpired': 'Phiên đăng nhập đã hết hạn, hãy đăng nhập lại',
  'error.queuedOffline': 'Đang offline — thay đổi đã xếp hàng và sẽ đồng bộ sau',
  'error.sessionLoadFailed': 'Không tải được session',
  'error.searchFailed': 'Tìm kiếm thất bại',
  'error.splitFailed': 'Tách group thất bại',
  'error.unknownMessage': 'Đã xảy ra lỗi',
};
```

The six `<dt>` terms in the help panel (`Sync now`, `Capture mode: Auto / Manual`,
`Restore style: Native / Flat`, `Bind window ↔ session`) are identical in both
languages and are left inline, as are the brand strings `Tabulk` / `T`, the version
string, and the symbols `?` `↗` `…` `Ctrl K` `AI` `keyword` `favicon`.

- [ ] **Step 2: Write the failing translate test**

Create `extension/src/shared/i18n/translate.test.ts`:

```ts
import { en, vi, type MessageKey } from './messages';
import { translate, resolve, interpolate } from './translate';

describe('translate', () => {
  it('returns the Vietnamese string by default', () => {
    expect(translate('vi', 'common.cancel')).toBe('Hủy');
  });

  it('returns the English string when asked', () => {
    expect(translate('en', 'common.cancel')).toBe('Cancel');
  });

  it('interpolates named parameters', () => {
    expect(translate('en', 'group.deleteConfirmMessage', { name: 'Backend', count: 3 })).toBe(
      'Delete "Backend" with 3 saved tabs?',
    );
  });

  it('picks the singular form when count is 1', () => {
    expect(translate('en', 'group.splitDone', { count: 1 })).toBe('Split into 1 group');
    expect(translate('en', 'group.moveSubmit', { count: 1 })).toBe('Move 1 tab');
  });

  it('picks the plural form for 0 and for 2', () => {
    expect(translate('en', 'group.splitDone', { count: 0 })).toBe('Split into 0 groups');
    expect(translate('en', 'group.splitDone', { count: 2 })).toBe('Split into 2 groups');
  });

  it('picks the singular form in Vietnamese too', () => {
    expect(translate('vi', 'group.splitDone', { count: 1 })).toBe('Đã tách → 1 nhóm');
  });

  it('leaves a parameter-free string untouched', () => {
    expect(translate('en', 'search.placeholder')).toBe('Search tabs in this session…');
  });

  it('falls back to English when the requested catalog is missing the key', () => {
    expect(resolve('vi', 'common.cancel', undefined, { 'common.cancel': undefined })).toBe(
      'Cancel',
    );
  });

  it('returns the key itself when it is unknown', () => {
    expect(resolve('en', 'nope.missing')).toBe('nope.missing');
  });

  it('leaves an unmatched placeholder in place', () => {
    expect(interpolate('Delete "{name}"', {})).toBe('Delete "{name}"');
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx jest src/shared/i18n` from `extension/`.
Expected: FAIL — `Cannot find module './translate'`.

- [ ] **Step 4: Implement `translate.ts`**

Create `extension/src/shared/i18n/translate.ts`:

```ts
import { en, vi, type Lang, type MessageValue } from './messages';

export type Params = Record<string, string | number>;

export function interpolate(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, token: string) =>
    token in params ? String(params[token]) : match,
  );
}

export function lookup(
  catalog: Record<string, MessageValue>,
  key: string,
): MessageValue | undefined {
  return catalog[key];
}

function pick(value: MessageValue, params?: Params): string {
  if (typeof value === 'string') return value;
  return params?.count === 1 ? value.one : value.other;
}

/** Fourth argument exists so tests can inject a catalog that is missing a key. */
export function resolve(
  lang: Lang,
  key: string,
  params?: Params,
  override?: Record<string, MessageValue | undefined>,
): string {
  const catalog = override ?? (lang === 'vi' ? vi : en);
  const value = lookup(catalog as Record<string, MessageValue>, key) ?? lookup(en, key);
  if (value === undefined) return key;
  return interpolate(pick(value, params), params);
}

export function translate(lang: Lang, key: keyof typeof en, params?: Params): string {
  return resolve(lang, key, params);
}
```

- [ ] **Step 5: Add catalog parity assertions to the same test file**

Append to `extension/src/shared/i18n/translate.test.ts`:

```ts
describe('catalog parity', () => {
  const enKeys = Object.keys(en).sort();
  const viKeys = Object.keys(vi).sort();

  it('has identical key sets', () => {
    expect(viKeys).toEqual(enKeys);
  });

  it('has no empty values', () => {
    for (const [key, value] of Object.entries(vi)) {
      const texts = typeof value === 'string' ? [value] : [value.one, value.other];
      for (const text of texts) expect(text.trim().length).toBeGreaterThan(0);
    }
  });

  it('gives every plural entry both forms', () => {
    for (const [key, value] of Object.entries(en)) {
      if (typeof value === 'string') continue;
      expect(vi[key as MessageKey]).toEqual({ one: expect.any(String), other: expect.any(String) });
    }
  });
});
```

- [ ] **Step 6: Add `lang` to Settings and a settings change listener**

In `extension/src/shared/types.ts`, add one line to the `Settings` interface:

```ts
  lang: 'vi' | 'en';
```

In `extension/src/shared/storage.ts`, add `lang: 'vi'` to `DEFAULT_SETTINGS` and append:

```ts
export function onSettingsChanged(listener: () => void): () => void {
  const handler = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) => {
    if (areaName === 'sync' && changes.settings) listener();
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}
```

- [ ] **Step 7: Make `mockStorage.onChanged` a real dispatcher**

Replace the stub in `extension/src/test/mockStorage.ts` so the provider's subscription
actually fires in tests. Replace lines 36-40 with:

```ts
const changeListeners = new Set<
  (changes: Record<string, unknown>, areaName: string) => void
>();
```

and inside the `storage` object literal:

```ts
    onChanged: {
      addListener: (fn: (changes: Record<string, unknown>, areaName: string) => void) =>
        void changeListeners.add(fn),
      removeListener: (fn: (changes: Record<string, unknown>, areaName: string) => void) =>
        void changeListeners.delete(fn),
    },
```

and make `makeArea`'s `set` notify listeners. Replace the `set` implementation with:

```ts
    set: jest.fn(async (items: Store) => {
      const changes: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(items)) changes[k] = { oldValue: store[k], newValue: v };
      Object.assign(store, items);
      for (const fn of changeListeners) fn(changes, area);
    }),
```

`makeArea` must therefore take the area name: change its signature to
`function makeArea(area: Area, initial: Store = {})` and update the three call sites in
the `areas` record to `makeArea('local')`, `makeArea('sync')`, `makeArea('session')`.
Export a test helper for triggering changes:

```ts
export function emitChange(
  area: Area,
  changes: Record<string, unknown>,
): void {
  for (const fn of changeListeners) fn(changes, area);
}
```

- [ ] **Step 8: Write the failing provider test**

Create `extension/src/shared/i18n/I18nProvider.test.tsx`:

```tsx
import { render, screen, waitFor, act } from '@testing-library/react';
import { I18nProvider, useI18n } from './I18nProvider';
import { emitChange } from '../../test/mockStorage';

function Probe() {
  const { lang, t } = useI18n();
  return (
    <div>
      <span data-testid="lang">{lang}</span>
      <span data-testid="label">{t('common.cancel')}</span>
      <span data-testid="plural">{t('group.splitDone', { count: 1 })}</span>
    </div>
  );
}

describe('I18nProvider', () => {
  beforeEach(async () => {
    await chrome.storage.sync.clear();
  });

  it('defaults to Vietnamese and renders Vietnamese copy', () => {
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByTestId('lang')).toHaveTextContent('vi');
    expect(screen.getByTestId('label')).toHaveTextContent('Hủy');
  });

  it('switches to English when storage says so', async () => {
    await chrome.storage.sync.set({ settings: { lang: 'en' } });
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('lang')).toHaveTextContent('en'));
    expect(screen.getByTestId('label')).toHaveTextContent('Cancel');
  });

  it('re-renders in the new language when settings change at runtime', async () => {
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByTestId('label')).toHaveTextContent('Hủy');
    act(() => {
      emitChange('sync', { settings: { oldValue: {}, newValue: { lang: 'en' } } });
    });
    await waitFor(() => expect(screen.getByTestId('label')).toHaveTextContent('Cancel'));
  });

  it('leaves no Vietnamese text once English has resolved', async () => {
    await chrome.storage.sync.set({ settings: { lang: 'en' } });
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('lang')).toHaveTextContent('en'));
    expect(document.body.textContent).not.toMatch(/[À-ỹ]/);
  });
});
```

- [ ] **Step 9: Run the test to verify it fails**

Run: `npx jest src/shared/i18n/I18nProvider`
Expected: FAIL — `Cannot find module './I18nProvider'`.

- [ ] **Step 10: Implement `I18nProvider.tsx`**

Create `extension/src/shared/i18n/I18nProvider.tsx`:

```tsx
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { getSettings, onSettingsChanged, DEFAULT_SETTINGS } from '../storage';
import { translate, type Params } from './translate';
import type { Lang, MessageKey } from './messages';

export interface I18nValue {
  lang: Lang;
  t: (key: MessageKey, params?: Params) => string;
}

// The default context is a working Vietnamese translator, so any component can call
// useI18n() without a provider above it. That is what lets the 177 existing component
// tests keep rendering components in isolation.
const I18nContext = createContext<I18nValue>({
  lang: 'vi',
  t: (key, params) => translate('vi', key, params),
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(DEFAULT_SETTINGS.lang);

  useEffect(() => {
    void getSettings().then((s) => setLang(s.lang));
    return onSettingsChanged(() => {
      void getSettings().then((s) => setLang(s.lang));
    });
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const value: I18nValue = { lang, t: (key, params) => translate(lang, key, params) };
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}
```

- [ ] **Step 11: Run the full extension suite**

Run: `npx jest`
Expected: PASS — the new suites green and every pre-existing suite unaffected, because
`useI18n` works without a provider. The suite count must not drop below the 177 tests
that existed before this task.

- [ ] **Step 12: Commit**

```bash
git add extension/src/shared extension/src/test/mockStorage.ts
git commit -m "feat(i18n): add message catalogs, translate helper and provider"
```

---

### Task 2: Language setting, document language, settings dispatch

**Files:**
- Modify: `extension/src/manager/SettingsPanel.tsx`
- Modify: `extension/src/manager/SettingsPanel.test.tsx`
- Modify: `extension/src/popup/main.tsx`
- Modify: `extension/src/manager/main.tsx`
- Modify: `extension/src/popup/index.html`
- Modify: `extension/src/manager/index.html`

**Interfaces:**
- Consumes: `useI18n`, `Lang`, `send` from `manager/service.ts`.
- Produces: a `<select>` labelled `settings.language` that dispatches
  `SET_SETTING { key: 'lang', value }`.

- [ ] **Step 1: Write the failing SettingsPanel test**

Append to `extension/src/manager/SettingsPanel.test.tsx`:

```tsx
  it('renders a language select bound to settings.lang', () => {
    render(<SettingsPanel settings={{ ...base, lang: 'vi' }} />);
    const select = screen.getByRole('combobox', { name: /ngôn ngữ|language/i });
    expect(select).toHaveValue('vi');
  });

  it('dispatches SET_SETTING when the language changes', async () => {
    const send = jest.fn();
    jest.mocked(managerService.send).mockImplementation(send as never);
    render(<SettingsPanel settings={{ ...base, lang: 'vi' }} />);
    fireEvent.change(screen.getByRole('combobox', { name: /ngôn ngữ|language/i }), {
      target: { value: 'en' },
    });
    expect(send).toHaveBeenCalledWith({ type: 'SET_SETTING', key: 'lang', value: 'en' });
  });
```

Add at the top of the file:

```tsx
import { send } from './service';
jest.mock('./service', () => ({ send: jest.fn(() => Promise.resolve({ ok: true })) }));
```

and add `lang: 'vi'` to the shared `base` settings object in that test file.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/manager/SettingsPanel`
Expected: FAIL — no combobox named `Ngôn ngữ`/`Language` exists.

- [ ] **Step 3: Implement the language select and route dispatch through `service.ts`**

Rewrite `extension/src/manager/SettingsPanel.tsx` so that (a) every label, option and
aria-label comes from `t()`, and (b) `dispatch` goes through `send` instead of calling
`chrome.runtime.sendMessage` directly:

```tsx
import type { Settings } from '../shared/types';
import { useI18n } from '../shared/i18n/I18nProvider';
import { send } from './service';

export function SettingsPanel({ settings }: { settings: Settings }) {
  const { t } = useI18n();

  function dispatch<K extends keyof Settings>(key: K, value: Settings[K]) {
    void send({ type: 'SET_SETTING', key, value }).catch(() => undefined);
  }

  return (
    <form className="settings-panel" onSubmit={(e) => e.preventDefault()}>
      <h2>{t('settings.title')}</h2>
      <label>
        {t('settings.captureMode')}
        <select
          aria-label={t('settings.captureMode')}
          value={settings.captureMode}
          onChange={(e) => dispatch('captureMode', e.target.value as Settings['captureMode'])}
        >
          <option value="auto">Auto</option>
          <option value="manual">Manual</option>
        </select>
      </label>
      <label>
        {t('settings.restoreStyle')}
        <select
          aria-label={t('settings.restoreStyle')}
          value={settings.restoreStyle}
          onChange={(e) => dispatch('restoreStyle', e.target.value as Settings['restoreStyle'])}
        >
          <option value="native">{t('settings.native')}</option>
          <option value="flat">{t('settings.flat')}</option>
        </select>
      </label>
      <label>
        {t('settings.snapshotInterval')}
        <input
          type="number"
          aria-label={t('settings.snapshotInterval')}
          min={30}
          step={30}
          value={settings.snapshotIntervalSec}
          onChange={(e) => dispatch('snapshotIntervalSec', Math.max(30, Number(e.target.value)))}
        />
      </label>
      <label>
        {t('settings.theme')}
        <select
          aria-label={t('settings.theme')}
          value={settings.theme}
          onChange={(e) => dispatch('theme', e.target.value as Settings['theme'])}
        >
          <option value="system">{t('settings.themeSystem')}</option>
          <option value="light">{t('settings.themeLight')}</option>
          <option value="dark">{t('settings.themeDark')}</option>
        </select>
      </label>
      <label>
        {t('settings.language')}
        <select
          aria-label={t('settings.language')}
          value={settings.lang}
          onChange={(e) => dispatch('lang', e.target.value as Settings['lang'])}
        >
          <option value="vi">{t('settings.languageVi')}</option>
          <option value="en">{t('settings.languageEn')}</option>
        </select>
      </label>
      <label>
        {t('settings.apiBaseUrl')}
        <input
          type="url"
          aria-label={t('settings.apiBaseUrl')}
          value={settings.apiBaseUrl}
          onChange={(e) => dispatch('apiBaseUrl', e.target.value)}
        />
      </label>
    </form>
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest src/manager/SettingsPanel`
Expected: PASS.

- [ ] **Step 5: Mount the provider in both entry points**

In `extension/src/popup/main.tsx` and `extension/src/manager/main.tsx`, wrap `<App />`:

```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { I18nProvider } from '../shared/i18n/I18nProvider';
import '../styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </StrictMode>,
);
```

- [ ] **Step 6: Set the static document language to the default**

In both `extension/src/popup/index.html` and `extension/src/manager/index.html`, change
`<html lang="en">` to `<html lang="vi">`. The provider overwrites this at runtime from
`Settings.lang`, so this only fixes the pre-hydration attribute.

- [ ] **Step 7: Add a test pinning that the document language follows the setting**

Append to `extension/src/shared/i18n/I18nProvider.test.tsx`:

```tsx
  it('keeps the document language in sync with the setting', async () => {
    await chrome.storage.sync.set({ settings: { lang: 'en' } });
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    await waitFor(() => expect(document.documentElement.lang).toBe('en'));
  });
```

- [ ] **Step 8: Run the full suite and build**

Run: `npx jest` then `npm run build`
Expected: PASS on both.

- [ ] **Step 9: Commit**

```bash
git add extension/src
git commit -m "feat(i18n): add language setting and mount the provider"
```

---

### Task 3: Popup migration

**Files:**
- Modify: `extension/src/popup/App.tsx`, `AuthForm.tsx`, `QuickActions.tsx`, `RestoreProgress.tsx`, `SessionList.tsx`

**Interfaces:**
- Consumes: `useI18n()`.
- No behavior change. Every literal below is replaced by a `t()` call with the same
  rendered text under the default `vi` setting, so the existing popup tests keep passing.

- [ ] **Step 1: Replace each literal, per this table**

| File | Old literal | New |
|---|---|---|
| `App.tsx:56` | `'chưa bind'` | `t('popup.notSynced')` |
| `App.tsx:63` | `Bound session` | `t('popup.boundSession')` |
| `App.tsx:65` | `'— đã giải phóng —'` | `t('popup.unbound')` |
| `App.tsx:65` | `'— chưa có session —'` | `t('popup.noSession')` |
| `App.tsx:66` | `` `{n} tabs` `` | `t('popup.tabsCount', { count: liveSession.tabCount })` |
| `App.tsx:67` | `aria-label="Change bound session"` | `aria-label={t('popup.changeBoundAria')}` |
| `App.tsx:69` | `'Đổi…'` | `t('popup.changePlaceholder')` |
| `App.tsx:69` | `'Chọn session…'` | `t('popup.chooseSession')` |
| `AuthForm.tsx:16` | `'Lỗi'` | `t('auth.genericError')` |
| `AuthForm.tsx:38,41` | `Mật khẩu` | `t('auth.password')` |
| `AuthForm.tsx:48` | `Đăng nhập` | `t('auth.login')` |
| `AuthForm.tsx:50` | `Đăng ký` | `t('auth.register')` |
| `QuickActions.tsx:48` | `'Đã đồng bộ session'` | `t('popup.syncDone')` |
| `QuickActions.tsx:49` | `'Sync thất bại'` | `t('popup.syncFailed')` |
| `QuickActions.tsx:70` | `chưa sync` | `t('popup.notSynced')` |
| `QuickActions.tsx:71` | `'Syncing…'` | `t('popup.syncing')` |
| `QuickActions.tsx:71` | `'Sync now'` | `t('popup.syncNow')` |
| `RestoreProgress.tsx:25` | `aria-label="Progress"` | `aria-label={t('popup.progressAria')}` |
| `RestoreProgress.tsx:25` | `` `Khôi phục {a} / {b}` `` | `t('popup.restoreProgress', { cursor, total })` |
| `RestoreProgress.tsx:28` | `Hủy` | `t('common.cancel')` |
| `SessionList.tsx:7` | `Chưa có session — bấm Sync now để tạo` | `t('popup.emptySessions')` |

Also translate the Vietnamese comment at `App.tsx:28` to English:

```ts
      // The SW can restart mid-call, which rejects sendMessage — keep the previous state
```

Add `const { t } = useI18n();` to each of the five components, importing from
`'../shared/i18n/I18nProvider'`.

- [ ] **Step 2: Run the popup tests**

Run: `npx jest src/popup`
Expected: PASS, unchanged from before the edit. If any test fails, the migrated
Vietnamese text must match the old literal byte for byte — fix the catalog, not the
test.

- [ ] **Step 3: Run the full suite**

Run: `npx jest`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add extension/src/popup
git commit -m "refactor(i18n): move popup strings into the message catalog"
```

---

### Task 4: Manager shell migration

**Files:**
- Modify: `extension/src/manager/App.tsx`, `SessionRail.tsx`, `SessionDetail.tsx`, `ConfirmDialog.tsx`, `HelpPanel.tsx`, `states/EmptyState.tsx`, `states/ErrorState.tsx`, `states/LoadingSkeleton.tsx`, `states/LoggedOut.tsx`

**Interfaces:**
- Consumes: `useI18n()`.
- `states/ErrorState.tsx` keeps its `message: string` prop. Humanizing that prop is
  Task 6; this task only routes the `Lỗi:` prefix through the catalog.

- [ ] **Step 1: Replace each literal, per this table**

| File | Old literal | New |
|---|---|---|
| `App.tsx:113` | `'Xóa session?'` | `t('manager.deleteSessionConfirmTitle')` |
| `App.tsx:115` | template with `{s.name}`, `{s.tabCount}`, `{s.groupCount}` | `t('manager.deleteSessionConfirmMessage', { name, tabs, groups })` |
| `App.tsx:116` | `'Xóa session này?'` | `t('manager.deleteSessionConfirmGeneric')` |
| `App.tsx:117` | `'Xóa'` | `t('common.delete')` |
| `App.tsx:155` | `` `${n} tabs · ${m} groups` `` | `t('manager.tabsGroupsCount', { tabs, groups })` |
| `App.tsx:167,170` | `'Đã đồng bộ session'` | `t('popup.syncDone')` |
| `App.tsx:168,170` | `'Sync thất bại'` | `t('popup.syncFailed')` |
| `App.tsx:177` | `'Syncing…'` | `t('popup.syncing')` |
| `App.tsx:177` | `'Sync now'` | `t('popup.syncNow')` |
| `App.tsx:182` | `aria-label="Help"` | `aria-label={t('manager.helpAria')}` |
| `App.tsx:183` | `title="Hướng dẫn sử dụng"` | `title={t('manager.helpTitle')}` |
| `App.tsx:191,192` | `Settings` | `t('manager.settings')` |
| `SessionRail.tsx:29` | `'Session mới'` | `t('manager.newSessionName')` — see note below |
| `SessionRail.tsx:68` | `aria-label="Session name"` | `t('manager.renameSessionAria')` |
| `SessionRail.tsx:79` | `Đổi tên` | `t('common.rename')` |
| `SessionRail.tsx:104` | `` `Bind window to ${s.name}` `` | `t('manager.bindWindowAria', { name: s.name })` |
| `SessionRail.tsx:105` | `Đổi binding của window này sang session` | `t('manager.bindWindowTitle')` |
| `SessionRail.tsx:117` | `` `Delete session ${s.name}` `` | `t('manager.deleteSessionAria', { name: s.name })` |
| `SessionRail.tsx:118` | `Xóa session` | `t('manager.deleteSessionTitle')` |
| `SessionRail.tsx:130` | `+ New session` | `t('manager.newSession')` |
| `SessionRail.tsx:136` | `Có thay đổi chưa lưu` | `t('manager.unsavedChanges')` |
| `SessionRail.tsx:136` | `Đã đồng bộ` | `t('manager.synced')` |
| `SessionDetail.tsx:46` | `aria-label="Group name"` | `t('manager.groupNameAria')` |
| `SessionDetail.tsx:48` | `Tên group mới` | `t('manager.newGroupPlaceholder')` |
| `SessionDetail.tsx:57` | `+ Thêm group` | `t('manager.addGroup')` |
| `ConfirmDialog.tsx:27` | `Hủy` | `t('common.cancel')` |
| `ConfirmDialog.tsx:37` | `'Xóa'` default | `t('common.delete')` |
| `HelpPanel.tsx:3` | `aria-label="Hướng dẫn sử dụng"` | `t('manager.helpTitle')` |
| `HelpPanel.tsx:4` | `Hướng dẫn nhanh` | `t('help.title')` |
| `HelpPanel.tsx:8-9` | the `<dd>` paragraph | `t('help.syncBody')` |
| `HelpPanel.tsx:13-14` | the `<dd>` paragraph | `t('help.captureBody')` |
| `HelpPanel.tsx:18-19` | the `<dd>` paragraph | `t('help.restoreBody')` |
| `HelpPanel.tsx:21` | `Grace period 120 giây` | `t('help.graceTitle')` |
| `HelpPanel.tsx:23-25` | the `<dd>` paragraph | `t('help.graceBody')` |
| `HelpPanel.tsx:27` | `Giữ tab (Keep)` | `t('help.keepTitle')` — see note below |
| `HelpPanel.tsx:29-30` | the `<dd>` paragraph | `t('help.keepBody')` |
| `HelpPanel.tsx:34-35` | the `<dd>` paragraph | `t('help.bindBody')` |
| `states/EmptyState.tsx:6` | `Chưa có session` | `t('state.emptyTitle')` |
| `states/EmptyState.tsx:7` | `Tạo session mới…` | `t('state.emptyBody')` |
| `states/EmptyState.tsx:11` | `'Session mới'` | `t('manager.newSessionName')` — see note below |
| `states/EmptyState.tsx:16` | `+ Tạo session` | `t('state.emptyAction')` |
| `states/ErrorState.tsx:4` | `` `Lỗi: ${message}` `` | `t('state.errorPrefix', { message })` |
| `states/ErrorState.tsx:6` | `Thử lại` | `t('common.retry')` |
| `states/LoadingSkeleton.tsx:3` | `aria-label="Đang tải"` | `t('common.loading')` |
| `states/LoggedOut.tsx:5` | `Chưa kết nối tài khoản.` | `t('state.loggedOutBody')` |
| `states/LoggedOut.tsx:7` | `Đăng nhập` | `t('auth.login')` |

**Note — two keys are missing from the Task 1 catalog and must be added there:**

```ts
// en
'manager.newSessionName': 'New session',
'help.keepTitle': 'Keep tab',
// vi
'manager.newSessionName': 'Session mới',
'help.keepTitle': 'Giữ tab',
```

`manager.newSessionName` is a *default session name* that is stored as user data, not
chrome, so it must still be translated — a Vietnamese user should keep getting
`Session mới`. `SessionRail` and `EmptyState` both supply it, so they must agree.

The four help `<dt>` terms that are identical in both languages (`Sync now`,
`Capture mode: Auto / Manual`, `Restore style: Native / Flat`, `Bind window ↔ session`)
stay inline. `Grace period 120 giây` and `Giữ tab (Keep)` are translated because they
contain Vietnamese.

**Deliberate copy change:** the current `HelpPanel` `<dd>` bodies carry inline `<b>` and
`<em>` markup (`<b>Auto</b>`, `<b>Đóng &amp; giữ</b>`, `<em>chưa bị xóa ngay</em>`). A
catalog value is a plain string, so rendering it as a key drops that emphasis. Accept
this rather than reaching for `dangerouslySetInnerHTML`, which would put an injection
surface in an extension page under a strict CSP. The `<dt>` above each body already
names the feature, so the bold labels were redundant. Render each `<dd>` as
`{t('help.…')}` with no child elements.

- [ ] **Step 2: Run the manager tests**

Run: `npx jest src/manager`
Expected: PASS. `HelpPanel.test.tsx` asserts `Hướng dẫn nhanh`,
`grace period 120 giây`, `Đóng & giữ`, `giữ tab (keep)`, `capture mode: auto / manual`,
`restore style: native / flat`, and `bind window ↔ session`. Every one of those must
still render byte-identically under the default `vi` setting — the last four are the
inline terms, unchanged.

- [ ] **Step 3: Add the open-dialog language switch test**

`ConfirmSpec.title` and `.message` are plain strings, so the translation has to happen
in the parent — which is exactly what `App.tsx` and `GroupRow.tsx` do. The harness
below reproduces that real path.

Create `extension/src/manager/ConfirmDialog.i18n.test.tsx`:

```tsx
import { render, screen, waitFor } from '@testing-library/react';
import { I18nProvider, useI18n } from '../shared/i18n/I18nProvider';
import { ConfirmDialog } from './ConfirmDialog';
import { emitChange } from '../test/mockStorage';

function Harness() {
  const { t } = useI18n();
  return (
    <ConfirmDialog
      spec={{
        title: t('manager.deleteSessionConfirmTitle'),
        message: t('manager.deleteSessionConfirmGeneric'),
        onConfirm: () => {},
      }}
      onCancel={() => {}}
    />
  );
}

describe('ConfirmDialog language switching', () => {
  beforeEach(async () => {
    await chrome.storage.sync.clear();
  });

  it('re-renders an open dialog in the new language', async () => {
    await chrome.storage.sync.set({ settings: { lang: 'vi' } });
    render(
      <I18nProvider>
        <Harness />
      </I18nProvider>,
    );
    expect(screen.getByRole('heading')).toHaveTextContent('Xóa session?');
    expect(screen.getByRole('button', { name: 'Hủy' })).toBeInTheDocument();

    emitChange('sync', {
      settings: { oldValue: { lang: 'vi' }, newValue: { lang: 'en' } },
    });

    await waitFor(() =>
      expect(screen.getByRole('heading')).toHaveTextContent('Delete session?'),
    );
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hủy' })).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 4: Run the manager tests again**

Run: `npx jest src/manager`
Expected: PASS, including the new switching test.

- [ ] **Step 5: Run the full suite**

Run: `npx jest`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add extension/src
git commit -m "refactor(i18n): move manager shell strings into the catalog"
```

---

### Task 5: Group row, tab row and search bar migration

**Files:**
- Modify: `extension/src/manager/GroupRow.tsx`, `TabRow.tsx`, `SearchBar.tsx`

**Interfaces:**
- Consumes: `useI18n()`. These are the three densest files — 292, 139 and 129 lines.

- [ ] **Step 1: Replace each literal, per this table**

| File | Old literal | New |
|---|---|---|
| `GroupRow.tsx:86` | `aria-label="Group name"` | `t('manager.groupNameAria')` |
| `GroupRow.tsx:102` | `Đổi tên` | `t('common.rename')` |
| `GroupRow.tsx:124` | `title="live"` | keep inline |
| `GroupRow.tsx:132,133` | `Close group` | `t('group.closeAria')` |
| `GroupRow.tsx:137` | `'Đóng group?'` | `t('group.closeConfirmTitle')` |
| `GroupRow.tsx:138` | template with `{group.name}` | `t('group.closeConfirmMessage', { name: group.name })` |
| `GroupRow.tsx:139` | `'Đóng để lưu'` | `t('group.closeConfirmLabel')` |
| `GroupRow.tsx:153,154` | `Restore group` | `t('group.restoreAria')` |
| `GroupRow.tsx:168,169` | `Split group` | `t('group.splitAria')` |
| `GroupRow.tsx:173` | `'Tách group?'` | `t('group.splitConfirmTitle')` |
| `GroupRow.tsx:174` | template with `{group.name}` | `t('group.splitConfirmMessage', { name: group.name })` |
| `GroupRow.tsx:175` | `'Tách'` | `t('group.splitConfirmLabel')` |
| `GroupRow.tsx:182` | `'AI'` / `'keyword'` | keep inline |
| `GroupRow.tsx:184,185` | `` `Đã tách → ${count} nhóm` `` | `t('group.splitDone', { count })` |
| `GroupRow.tsx:199,200` | `Delete group` | `t('group.deleteAria')` |
| `GroupRow.tsx:204` | `'Xóa group?'` | `t('group.deleteConfirmTitle')` |
| `GroupRow.tsx:205` | template with `{group.name}`, `{group.tabs.length}` | `t('group.deleteConfirmMessage', { name: group.name, count: group.tabs.length })` |
| `GroupRow.tsx:206` | `'Xóa group'` | `t('group.deleteConfirmLabel')` |
| `GroupRow.tsx:220` | `Move to group` | `t('group.moveAria')` |
| `GroupRow.tsx:221` | `Move tabs to another group` | `t('group.moveTitle')` |
| `GroupRow.tsx:252` | `Chọn tab ở list trên, rồi:` | `t('group.moveHint')` |
| `GroupRow.tsx:255` | `Chọn group đích` | `t('group.moveTargetAria')` |
| `GroupRow.tsx:266` | `` `Move ${n} tab` `` | `t('group.moveSubmit', { count: selectedTabs.length })` |
| `TabRow.tsx:48` | `alt="favicon"` | keep inline |
| `TabRow.tsx:60` | `'đang mở'` | `t('tab.statusOpen')` |
| `TabRow.tsx:60` | `'đã đóng, đã lưu'` | `t('tab.statusClosedSaved')` |
| `TabRow.tsx:72` | `Move tab to group` | `t('tab.moveAria')` |
| `TabRow.tsx:88,89` | `Restore tab` | `t('tab.restoreAria')` |
| `TabRow.tsx:101,102` | `'Giữ lại khi đóng'` | `t('tab.keepOn')` |
| `TabRow.tsx:101,102` | `'Bỏ giữ lại khi đóng'` | `t('tab.keepOff')` |
| `TabRow.tsx:114` | `Đóng & giữ` | `t('tab.closeAndKeepAria')` |
| `TabRow.tsx:115` | `Đóng & giữ (restorable)` | `t('tab.closeAndKeepTitle')` |
| `TabRow.tsx:128,129` | `Remove tab` | `t('tab.removeAria')` |
| `SearchBar.tsx:70` | `Tìm tab trong session…` | `t('search.placeholder')` |
| `SearchBar.tsx:71` | `Tìm tab` | `t('search.aria')` |
| `SearchBar.tsx:77` | `Đang tìm…` | `t('search.searching')` |
| `SearchBar.tsx:79` | template with `{q.trim()}` | `t('search.noResults', { query: q.trim() })` |
| `SearchBar.tsx:81` | template with `{error}` | `t('search.failed', { error })` — humanized in Task 6 |
| `SearchBar.tsx:95` | `alt="favicon"` | keep inline |
| `SearchBar.tsx:106` | template with `{r.title}` | `t('search.revealAria', { title: r.title })` |
| `SearchBar.tsx:119` | `↗` | keep inline |

- [ ] **Step 2: Run the manager tests**

Run: `npx jest src/manager`
Expected: PASS. `GroupRow.test.tsx` asserts `đã tách → 2 nhóm`, `(AI)`, `keyword`,
`nhiều nhóm theo chủ đề`, `tách group "Backend"`; `TabRow.test.tsx` asserts
`Move tab to group` and `đã đóng, đã lưu`; `SearchBar.test.tsx` asserts
`không có kết quả` and `lỗi`. All must still match byte for byte.

Note that `t('group.splitDone', { count: 2 })` renders `Đã tách → 2 nhóm` — the catalog's
`vi.other` form uses `{count}`, so the interpolation must be checked, not assumed.

- [ ] **Step 3: Run the full suite and build**

Run: `npx jest` then `npm run build`
Expected: PASS on both.

- [ ] **Step 4: Commit**

```bash
git add extension/src/manager
git commit -m "refactor(i18n): move group, tab and search strings into the catalog"
```

---

### Task 6: Humanize background error codes

**Files:**
- Create: `extension/src/shared/i18n/errors.ts`
- Create: `extension/src/shared/i18n/errors.test.ts`
- Modify: `extension/src/manager/states/ErrorState.tsx`, `SearchBar.tsx`, `GroupRow.tsx`, `App.tsx`

**Interfaces:**
- Consumes: `MessageKey` from `./messages`, `I18nValue` from `./I18nProvider`.
- Produces: `errorKeyFor(code: string): MessageKey | undefined` and
  `errorMessage(code: string, t: I18nValue['t']): string`.

- [ ] **Step 1: Write the failing test**

Create `extension/src/shared/i18n/errors.test.ts`:

```ts
import { errorKeyFor, errorMessage } from './errors';
import { translate } from './translate';

const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
  translate('en', key, params);

describe('errorMessage', () => {
  it.each([
    ['not-authenticated', 'Not signed in'],
    ['no-session-binding', 'This window is not bound to a session'],
    ['session-expired', 'Your session expired, please sign in again'],
    ['queued-offline', 'Offline — changes are queued and will sync later'],
    ['session-load-failed', 'Could not load the session'],
    ['search-failed', 'Search failed'],
    ['split-failed', 'Split failed'],
    ['unknown message', 'Something went wrong'],
  ])('maps %s to a sentence', (code, expected) => {
    expect(errorMessage(code, t)).toBe(expected);
  });

  it('falls back to the raw code when there is no mapping', () => {
    expect(errorMessage('some-future-code', t)).toBe('some-future-code');
  });

  it('returns undefined from errorKeyFor for an unmapped code', () => {
    expect(errorKeyFor('some-future-code')).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/shared/i18n/errors`
Expected: FAIL — `Cannot find module './errors'`.

- [ ] **Step 3: Implement `errors.ts`**

Create `extension/src/shared/i18n/errors.ts`:

```ts
import type { MessageKey } from './messages';
import type { Params } from './translate';

const ERROR_KEYS: Record<string, MessageKey> = {
  'not-authenticated': 'error.notAuthenticated',
  'no-session-binding': 'error.noSessionBinding',
  'session-expired': 'error.sessionExpired',
  'queued-offline': 'error.queuedOffline',
  'session-load-failed': 'error.sessionLoadFailed',
  'search-failed': 'error.searchFailed',
  'split-failed': 'error.splitFailed',
  'unknown message': 'error.unknownMessage',
};

export function errorKeyFor(code: string): MessageKey | undefined {
  return ERROR_KEYS[code];
}

export function errorMessage(
  code: string,
  t: (key: MessageKey, params?: Params) => string,
  params?: Params,
): string {
  const key = errorKeyFor(code);
  return key ? t(key, params) : code;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest src/shared/i18n/errors`
Expected: PASS.

- [ ] **Step 5: Route the four UI sites through `errorMessage`**

- `states/ErrorState.tsx`: change the prop type from `message: string` to
  `code: string` and render
  `t('state.errorPrefix', { message: errorMessage(code, t) })`.
- `SearchBar.tsx:81`: `t('search.failed', { error: errorMessage(error, t) })`.
- `GroupRow.tsx:186`: the split-failure toast becomes `t('error.splitFailed')`.
- `App.tsx:65`: the `session-load-failed` fallback passed to `ErrorState` stays the
  same string; only the component's rendering changes.

Update the two call sites of `ErrorState` in `manager/App.tsx` to pass `code` instead of
`message`, and update `ErrorState`'s own test.

- [ ] **Step 6: Run the full suite**

Run: `npx jest`
Expected: PASS. `manager/App.test.tsx` asserts on the Vietnamese error text; it must
still pass, because `vi['state.errorPrefix']` is `Lỗi: {message}` and
`vi['error.sessionLoadFailed']` is `Không tải được session`.

- [ ] **Step 7: Commit**

```bash
git add extension/src
git commit -m "feat(i18n): translate background error codes"
```

---

---

### Task 7: English render coverage for the major surfaces

**Files:**
- Create: `extension/src/shared/i18n/renderEnglish.test.tsx`

**Interfaces:**
- Consumes: `I18nProvider`, `emitChange`, and every component migrated in Tasks 3–6.
- Produces: the test the spec requires as testing item 3 — proof that a real surface
  renders English, not just that the provider resolves the right `lang`.

- [ ] **Step 1: Write the test**

Create `extension/src/shared/i18n/renderEnglish.test.tsx`. Each surface is rendered
inside a provider whose storage already says `en`, then asserted against explicit
English literals — not catalog lookups, because the point is to catch a component that
renders Vietnamese while `lang` is English.

```tsx
import { render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from './I18nProvider';
import { emitChange } from '../../test/mockStorage';
import { HelpPanel } from '../../manager/HelpPanel';
import { SettingsPanel } from '../../manager/SettingsPanel';
import { LoggedOut } from '../../manager/states/LoggedOut';
import { ErrorState } from '../../manager/states/ErrorState';
import { QuickActions } from '../../popup/QuickActions';
import { defaultSettings } from '../storage';

const VI_RE = /[\u00C0-\u1EF9]/;

async function renderInEnglish(ui: React.ReactElement) {
  await chrome.storage.sync.set({ settings: { ...defaultSettings, lang: 'en' } });
  render(<I18nProvider>{ui}</I18nProvider>);
  await waitFor(() => expect(document.documentElement.lang).toBe('en'));
}

describe('English rendering', () => {
  beforeEach(async () => {
    await chrome.storage.sync.clear();
  });

  it('renders the help panel in English', async () => {
    await renderInEnglish(<HelpPanel />);
    expect(screen.getByRole('heading')).toHaveTextContent('Quick guide');
    expect(screen.getByText(/120-second grace period/)).toBeInTheDocument();
    expect(screen.getByText(/not deleted immediately/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(VI_RE);
  });

  it('renders the settings panel in English', async () => {
    await renderInEnglish(<SettingsPanel settings={{ ...defaultSettings, lang: 'en' }} />);
    expect(screen.getByRole('heading')).toHaveTextContent('Settings');
    expect(screen.getByRole('combobox', { name: 'Language' })).toHaveValue('en');
    expect(screen.getByRole('combobox', { name: 'Theme' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(VI_RE);
  });

  it('renders the logged-out screen in English', async () => {
    await renderInEnglish(<LoggedOut />);
    expect(screen.getByText('Not signed in.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(VI_RE);
  });

  it('humanizes an error code in English', async () => {
    await renderInEnglish(
      <ErrorState code="not-authenticated" onRetry={() => {}} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Error: Not signed in');
    expect(document.body.textContent).not.toMatch(VI_RE);
  });

  it('switches a surface from English back to Vietnamese at runtime', async () => {
    await renderInEnglish(<HelpPanel />);
    expect(screen.getByRole('heading')).toHaveTextContent('Quick guide');
    emitChange('sync', {
      settings: { oldValue: { lang: 'en' }, newValue: { lang: 'vi' } },
    });
    await waitFor(() => expect(screen.getByRole('heading')).toHaveTextContent('Hướng dẫn nhanh'));
  });
});
```

The `QuickActions` import above is only needed if the popup surface is added; drop that
import line when it is not used, since an unused import fails `tsc --noEmit`.

- [ ] **Step 2: Export a `defaultSettings` constant**

`DEFAULT_SETTINGS` already exists in `extension/src/shared/storage.ts`. Add an alias so
tests do not depend on the mutable object identity:

```ts
export const defaultSettings: Settings = { ...DEFAULT_SETTINGS };
```

- [ ] **Step 3: Run the test to verify it passes**

Run: `npx jest src/shared/i18n/renderEnglish`
Expected: PASS. If `HelpPanel` or `SettingsPanel` still renders Vietnamese here, an
earlier migration task missed a literal — fix that, not this test.

- [ ] **Step 4: Run the full suite and build**

Run: `npx jest` then `npm run build`
Expected: PASS on both.

- [ ] **Step 5: Commit**

```bash
git add extension/src
git commit -m "test(i18n): cover English rendering of the major surfaces"
```

---

### Task 8: Extension test names and assertions to English

**Files:**
- Modify: all 23 files matching `extension/src/**/*.test.ts(x)`

**Interfaces:**
- No production code changes. Acceptance is `node scripts/check-english.mjs` reporting
  no hits under `extension/src/**/*.test.ts(x)`.

- [ ] **Step 1: Record the baseline**

Run: `node -e "const{execSync}=require('child_process');console.log(execSync('git ls-files extension/src').toString().split('\n').filter(f=>/\.test\.tsx?$/.test(f)).map(f=>f+': '+require('fs').readFileSync(f,'utf8').split('\n').filter(l=>/[\u00C0-\u1EF9]/.test(l)).length).join('\n'))"`

Expected: 23 files, 226 total Vietnamese lines.

- [ ] **Step 2: Rewrite test names into English**

Test *names* describe behavior, so they read as English sentences. The convention is
past tense and third person:

| Vietnamese | English |
|---|---|
| `gửi CAPTURE_NOW thành công` | `sends CAPTURE_NOW successfully` |
| `không có token thì trả not-authenticated` | `returns not-authenticated when there is no token` |
| `hiện nút Đóng & giữ` | `renders the close-and-keep button` |
| `tách group thành 2 nhóm` | `splits a group into 2 groups` |

The largest files are `handlers.test.ts` (34), `GroupRow.test.tsx` (32),
`manager/App.test.tsx` (31), `TabRow.test.tsx` (17), `popup/App.test.tsx` (14),
`cleanup.test.ts` (13), `SearchBar.test.tsx` (12).

- [ ] **Step 3: Leave assertions that reference production copy alone**

Assertions that must match rendered text — `getByText('Hướng dẫn nhanh')`,
`getByLabelText('đã đóng, đã lưu')`, `expect(toast).toMatch(/đã tách → 2 nhóm/i)` — keep
their Vietnamese literals, because under the default `vi` setting that is the correct
rendered output. Renaming them to English would break the suite.

Where a test builds *fixture data* with a Vietnamese string that is never asserted on
(for example `ConfirmDialog.test.tsx`'s `name: 'Xóa'` used only as a session name),
translate the fixture too so the guard passes.

- [ ] **Step 4: Run the full suite**

Run: `npx jest`
Expected: PASS, no assertion changed its meaning.

- [ ] **Step 5: Commit**

```bash
git add extension/src
git commit -m "test: rewrite Vietnamese test names in English"
```

---

### Task 9: Current documentation to English

**Files:**
- Modify: `AGENTS.md`, `README.md`, `backend/README.md`, `extension/AGENTS.md`, `ai-service/AGENTS.md`, `backend/AGENTS.md`, `extension/CHROMEWEBSTORE.md`, `docs/architecture.md`, `docs/benchmarks.md`, `docs/decisions.md`

**Interfaces:**
- No code changes.

- [ ] **Step 1: Translate each file, preserving structure**

Keep every heading level, table, code fence, command, and link exactly as it is. Change
prose only. Two specifics:

- Root `AGENTS.md` documents a skill-usage history table whose rows describe past
  sessions. Translate the prose; keep the commit hashes (`a7e6e8c`, `f28c775`, …) and
  file paths verbatim.
- `docs/decisions.md` records decisions with their dates. Translate the reasoning; keep
  every date and commit hash verbatim, since they are the lookup keys.

- [ ] **Step 2: Verify the guard reports no hits for these paths**

Run: `node -e "const{execSync}=require('child_process');const files=execSync('git ls-files *.md').toString().split('\n').filter(f=>!f.startsWith('.agents/'));const bad=files.filter(f=>/[\u00C0-\u1EF9]/.test(require('fs').readFileSync(f,'utf8')));console.log(bad.join('\n')||'clean')"`

Expected: exactly the 13 files under `docs/superpowers/` listed, and nothing else.

- [ ] **Step 3: Commit**

```bash
git add AGENTS.md README.md backend/README.md extension/AGENTS.md ai-service/AGENTS.md backend/AGENTS.md extension/CHROMEWEBSTORE.md docs
git commit -m "docs: translate project documentation to English"
```

---

### Task 10: Historical plan and spec documents to English

**Files:**
- Modify: the 13 files under `docs/superpowers/plans/` and `docs/superpowers/specs/`

**Interfaces:**
- No code changes. These are decision records; content must not change, only language.

- [ ] **Step 1: Translate each document**

Same rule as Task 8: structure, tables, code fences, commands, commit hashes, file paths
and dates stay byte-identical; prose is translated. This includes this plan and its spec.

- [ ] **Step 2: Verify the guard is clean for markdown**

Run the same one-liner as Task 8 Step 2.
Expected: `clean`.

- [ ] **Step 3: Commit**

```bash
git add docs/superpowers
git commit -m "docs: translate historical plans and specs to English"
```

---

### Task 11: Backend and ai-service comments to English

**Files:**
- Modify: Vietnamese comments in `backend/src/**/*.ts` and `ai-service/**/*.py`
- Modify: Vietnamese test names in backend and ai-service suites

**Interfaces:**
- No behavior changes. Both suites must stay green.

- [ ] **Step 1: Translate ai-service Python**

Seven files contain Vietnamese: `ai-service/services/clustering.py`,
`ai-service/services/embedding.py`, `ai-service/worker.py`,
`ai-service/tests/test_embed_api.py`, `ai-service/tests/test_embedding.py`,
`ai-service/tests/test_worker_callback.py`, `ai-service/tests/integration_smoke.py`.

Translate docstrings, `#` comments and test function names. `test_` prefixed function
names must keep the `test_` prefix so pytest still collects them — for example
`test_nhan_dung_khi_vectors_khong_dung` becomes `test_returns_default_k_when_vectors_missing`.

- [ ] **Step 2: Run the ai-service suite**

Run: `pytest` from `ai-service/`.
Expected: PASS, 21 tests.

- [ ] **Step 3: Translate backend comments and test names**

Translate `//` and `/** */` comments and any Vietnamese `describe`/`it` titles. The
e2e suite and unit suite must still collect the same number of tests.

- [ ] **Step 4: Run the backend suites**

Run: `npm test` and `npm run test:e2e` from `backend/`.
Expected: PASS — 14 unit and 58 e2e.

- [ ] **Step 5: Translate SQL, compose, CSS, PowerShell and dotenv comments**

`backend/prisma/migrations/**/*.sql` (2 files with Vietnamese), the root
`docker-compose.yml`, `extension/src/styles.css`, `extension/scripts/gen-icons.ps1`,
`.env.example`, and `.gitignore`. Comments only — no value changes.

- [ ] **Step 6: Commit**

```bash
git add backend ai-service docker-compose.yml extension/src/styles.css extension/scripts .env.example .gitignore
git commit -m "docs: translate backend and ai-service comments to English"
```

---

### Task 12: Guard script and full verification

**Files:**
- Create: `scripts/check-english.mjs`

**Interfaces:**
- Produces: `node scripts/check-english.mjs` — exit 0 when clean, exit 1 with a file
  list otherwise. There is no root `package.json`, so this is a direct `node` command,
  documented in root `AGENTS.md`.

- [ ] **Step 1: Write the script**

Create `scripts/check-english.mjs`:

```js
#!/usr/bin/env node
// Fails when Vietnamese text survives outside the i18n catalog and the vendored
// skill trees. Run from anywhere: node scripts/check-english.mjs
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const VI_RE = /[\u00C0-\u1EF9]/;

// Vendored upstream skill packages are not ours to translate.
const SKIP_PREFIX = ['.agents/', 'backend/.agents/', 'node_modules/', 'dist/'];
// The catalog is the one source file that must contain Vietnamese.
const SKIP_EXACT = new Set(['extension/src/shared/i18n/messages.ts']);
// Proper nouns that legitimately stay Vietnamese. Empty by default — add an entry
// only after agreeing with the maintainer.
const ALLOWLIST = new Set();

const files = execSync('git ls-files', { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\n')
  .filter(Boolean)
  .filter((f) => !SKIP_PREFIX.some((p) => f.startsWith(p)))
  .filter((f) => !SKIP_EXACT.has(f))
  .filter((f) => ALLOWLIST.has(f))
  .filter((f) => !/\.(png|jpe?g|gif|ico|lock|woff2?)$/i.test(f));

const offenders = [];
for (const file of files) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue; // binary or unreadable
  }
  const lines = text.split('\n');
  const hits = lines
    .map((line, i) => [i + 1, line] as const)
    .filter(([, line]) => VI_RE.test(line));
  if (hits.length) offenders.push({ file, hits });
}

if (offenders.length === 0) {
  console.log(`check-english: clean (${files.length} files scanned)`);
  process.exit(0);
}

for (const { file, hits } of offenders) {
  console.error(`\n${file}`);
  for (const [n, line] of hits.slice(0, 5)) console.error(`  ${n}: ${line.trim()}`);
  if (hits.length > 5) console.error(`  … and ${hits.length - 5} more`);
}
console.error(`\ncheck-english: ${offenders.length} file(s) still contain Vietnamese.`);
process.exit(1);
```

- [ ] **Step 2: Run it and confirm it fails on the current tree**

Run: `node scripts/check-english.mjs`
Expected: exit 1 with a non-empty file list. If it exits 0, an earlier task missed
something — investigate before continuing.

- [ ] **Step 3: Run the full extension verification**

Run from `extension/`: `npx jest && npx playwright test && npm run build`
Expected: every suite green, Playwright 1/1, build clean. Record the final test count
here rather than predicting it: `npx jest 2>&1 | Select-String "Tests:"`.

- [ ] **Step 4: Run the other two suites**

Run from `ai-service/`: `pytest`. Run from `backend/`: `npm test && npm run test:e2e`.
Expected: 21 pytest, 14 unit, 58 e2e.

- [ ] **Step 5: Document the guard**

Append a bullet to the root `AGENTS.md` "Cách làm việc — bắt buộc" section. It is written
in English because the guard this bullet introduces would otherwise flag its own file:

```md
- **All project content is written in English.** User-facing strings come from the
  catalog `extension/src/shared/i18n/messages.ts` (Vietnamese is the default language);
  every comment, test name and document is English. Run
  `node scripts/check-english.mjs` before reporting done — it fails if any Vietnamese
  survives outside the catalog and the vendored skill trees.
```

Add the equivalent one-line rule to `extension/AGENTS.md` under "Quy ước quan trọng"
and to `backend/AGENTS.md` and `ai-service/AGENTS.md`.

- [ ] **Step 6: Commit and push**

```bash
git add scripts AGENTS.md extension/AGENTS.md backend/AGENTS.md ai-service/AGENTS.md
git commit -m "chore: add English-only guard script"
git push origin main
```

- [ ] **Step 7: Manual smoke test**

Load `extension/dist` unpacked. Confirm: manager renders Vietnamese by default; the
`?` panel shows Vietnamese prose; switching Settings → Language to English re-renders
the whole manager including an open dialog, without a reload; the popup renders in the
same language; `<html lang>` reports the active language; switching back to Vietnamese
also works.

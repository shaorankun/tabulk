# Extension — quy ước riêng

## Stack
- TypeScript, Manifest V3
- Build/dev: Vite + CRXjs (hot reload khi dev, xem README của CRXjs khi setup)
- Manager UI: React (trang quản lý session/group, mở như 1 tab riêng của extension)

## Cấu trúc thư mục thực tế

- `src/background/` — service worker: `index.ts` (onMessage switch → handleMessage), `handlers.ts` (xử lý 1 nơi duy nhất tất cả msg type, đọc token từ storage), `alarms.ts` (capture-flush alarm + flushIfDirty), `badge.ts` (badge dirty/sync). Chỉ background gọi trực tiếp `chrome.tabs`, `chrome.tabGroups`, `chrome.storage`.
- `src/popup/` — popup React: `App.tsx` (GET_STATE + subscribe storage.onChanged), `AuthForm.tsx` (login/register), `QuickActions.tsx` (Sync now / Restore / Close-to-save), `RestoreProgress.tsx` (progress + cancel từ `storage.session.restoreCursor`), `SessionList.tsx`. Entry: `index.html` → `main.tsx`.
- `src/manager/` — React app (trang quản lý): `App.tsx`, `SessionRail.tsx` (list + new), `SessionDetail.tsx` (search + groups), `GroupRow.tsx` (accordion + close-to-save), `TabRow.tsx`, `SearchBar.tsx`, `SettingsPanel.tsx` (captureMode/restoreStyle/interval/apiBaseUrl), `states/` (LoadingSkeleton, EmptyState, ErrorState, LoggedOut), `service.ts` (send wrapper).
- `src/shared/` — type + logic dùng chung: `protocol.ts` (UiToSw/SwResponse type-safe), `types.ts` (Settings, WindowBinding, RestoreCursor, BackendSession...) khớp DTO backend, `storage.ts` (getSettings/getToken/bindings/buffer/cursor), `apiClient.ts` (fetch backend: login/register/sessions/groups/tabs/search/syncMerge), `chromeAdapter.ts`, `engine/` (capture, merge, restore — logic thuần, ràng theo backend).
- `src/test/` — `jestChromeSetup.ts` (Object.assign global chrome), `mockStorage.ts` (storage.local/sync/session + onChanged), `jestDomSetup.ts` (@testing-library/jest-dom).
- `e2e/restore.spec.ts` + `playwright.config.ts` — E2E với Chromium bundle + `--load-extension=dist` chống backend local (channel 'chromium', KHÔNG dùng 'chrome' — Chrome thật đã bỏ flag side-load).
- `scripts/gen-icons.ps1` → `public/icons/` (16/48/128, được khai trong manifest icons).

## Quy ước quan trọng

- **Không gọi `chrome.*` API trực tiếp trong component UI.** Bọc qua service (`service.ts`/`SendMessage`), UI chỉ gửi message type định nghĩa trong `protocol.ts` (type-safe).
- Giao tiếp popup/manager ↔ background: `chrome.runtime.sendMessage(msg, cb)` — LUÔN 2-arg, kể cả fire-and-forget (tests RTL yêu cầu callback fn).
- **Quy ước H1 token:** mỗi task/commit lớn ghi 1 dòng tóm tắt (H1 token) vào mục "Session plan" của file `AGENTS.md` root — giúp agent sau nối tiếp ngữ cảnh không cần đọc lại toàn bộ plan.
- E2E dispatch qua popup page evaluate: mở `chrome-extension://<id>/src/popup/index.html` → `chrome.runtime.sendMessage`. SW chỉ wake khi có event; profile context phải dùng mkdtemp mới mỗi lần (profile cũ giữ SW cũ → token lỗi).
- **Icon pahts trong manifest phải trỏ file thật** — chỉ khai `icons` khi file đã tồn tại trong `public/icons/`.

## Testing

- Unit test logic thuần (engine: capture/merge/restore) + background handlers bằng Jest + ts-jest (setupFiles: jestChromeSetup → mockStorage; setupFilesAfterEnv: jestDomSetup; jest 27 do peer dep).
- Component React (popup/manager): RTL + @testing-library/jest-dom.
- E2E: Playwright `--load-extension=dist` chống backend local (xem `e2e/`).
- Trước khi báo xong: `npx jest && npx playwright test && npm run build` (đủ 3 lệnh, đọc output).

## Không cần

- Next.js hay bất kỳ framework SSR nào — manager UI chỉ chạy nội bộ trong extension, không cần SEO/SSR. React + Vite thuần là đủ.
# Extension — quy ước riêng

## Stack
- TypeScript, Manifest V3
- Build/dev: Vite + CRXjs (hot reload khi dev, xem README của CRXjs khi setup)
- Manager UI: React (trang quản lý session/group, mở như 1 tab riêng của extension)

## Cấu trúc thư mục dự kiến
- `background/` — service worker, nơi duy nhất được gọi trực tiếp `chrome.tabs`,
  `chrome.tabGroups`, `chrome.storage`
- `popup/` — UI popup nhỏ, thao tác nhanh
- `manager/` — React app, trang quản lý đầy đủ
- `shared/` — type định nghĩa chung (Session, TabGroup, Tab...) dùng chung cho cả 3 phần trên
  và nên khớp với type ở `backend/` (DTO) để tránh lệch schema

## Quy ước quan trọng
- **Không gọi `chrome.*` API trực tiếp trong component UI.** Bọc qua 1 lớp service
  (vd `services/tabService.ts`) để có thể mock được khi test — UI chỉ gọi service, không
  gọi thẳng chrome API.
  
- Giao tiếp giữa popup/manager ↔ background: dùng `chrome.runtime.sendMessage`, định nghĩa
  rõ type cho từng message (tránh string message rời rạc không type-safe).

## Testing
- Unit test logic thuần (parse domain, tính toán group...) bằng Jest, không cần mock gì.
- Unit test phần có gọi `chrome.*`: mock bằng `jest-chrome`.
- E2E: Playwright, launch Chrome kèm `--load-extension` để test thật trên browser
  (mở tab thật, verify tab đóng/gom nhóm đúng).

## Không cần
- Next.js hay bất kỳ framework SSR nào — manager UI chỉ chạy nội bộ trong extension,
  không cần SEO/SSR. React + Vite thuần là đủ.
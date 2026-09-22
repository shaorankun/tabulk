# Chrome Web Store Listing — Tabulk · Tab Session Manager

> Last Updated: 2026-09-23

## Store Listing

**Extension Name** [REQUIRED]
Tabulk — Tab Session Manager

**Short Description** [REQUIRED]
Snapshot, save and restore browser sessions to free up RAM without losing your tabs.

**Detailed Description** [REQUIRED]
Tabulk lưu lại các phiên làm việc của bạn dưới dạng session có thể khôi phục, giúp đóng bớt tab để giải phóng RAM mà không mất context công việc.
Nhấn nút tab trên thanh công cụ để lưu nhanh phiên hiện tại theo một nhúm, hoặc bật auto-snapshot để tự động ghi mỗi N phút.
Khi cần, mở trang quản lý để xem tất cả session, nhóm tab theo chủ đề, tìm nhanh theo tiêu đề/URL, và restore toàn bộ hoặc chỉ những tab còn thiếu.
Tab được khôi phục quay về đúng nhóm của chúng, giữ nguyên ngữ cảnh làm việc.
Ứng dụng chỉ gửi tiêu đề và URL của tab bạn đã lưu về máy chủ của chính bạn khi đồng bộ — không chia sẻ cho bên thứ ba.

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Lưu và khôi phục các phiên tab của trình duyệt để quản lý bộ nhớ.

**Primary Language** [REQUIRED]
English (giao diện song ngữ, hỗ trợ tiếng Việt)

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `public/icons/icon128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 or 640×400 | ⬜ Not created | |
| Screenshot 2 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | |
| Screenshot 3 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | |
| Screenshot 4 | 1280×800 or 640×400 | ⬜ Not created | |
| Screenshot 5 | 1280×800 or 640×400 | ⬜ Not created | |
| Small Promo Tile [RECOMMENDED] | 440×280 | 🟡 Needs update | `public/icons/` (chưa có) |

### Screenshot Notes
<!-- Describe what each screenshot should show. Good screenshots demonstrate the extension
     in action, not just the popup. Include annotations if helpful. -->

- S1: Một cửa sổ Chrome với vài tab đang mở + popup Tabulk hiện trạng thái "chưa sync" và nút "Sync now".
- S2: Trang quản lý (manager) liệt kê các session, mỗi session có group và danh sách tab có favicon.
- S3: Sau khi restore, các tab mở lại trong group có màu/tên tương ứng.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `tabs` | permissions | Đọc title/url của tab để snapshot (lưu session) và để xác định tab nào còn mở khi restore "missing". Không đọc nội dung trang. |
| `tabGroups` | permissions | Tạo/nhóm lại các tab khi restore theo nhóm đã lưu, đặt tên và màu cho group. |
| `storage` | permissions | Lưu settings (interval, apiBaseUrl), token đăng nhập, binding window↔session cục bộ trên máy người dùng. |
| `alarms` | permissions | Chạy auto-snapshot định kỳ theo interval do người dùng cấu hình (mặc định 60s). |
| `http://localhost:3000/*` | host_permissions | Kết nối tới backend self-hosted của người dùng (backend trỏ tới localhost khi chạy local, hoặc URL do user nhập) để đồng bộ session. Không gọi dịch vụ bên thứ ba. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** Yes (tối thiểu, chỉ phục vụ tính năng)

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | Có (email + token đăng nhập) | Có — gửi tới backend của user để xác thực | Đăng nhập/đồng bộ session | No |
| Web history | Có (title/url của tab mở) | Có — gửi tới backend của user khi sync | Lưu/khôi phục session | No |
| Website content | No | No | | |
| Others | No | No | | |

> Ghi chú: backend do người dùng tự vận hành (self-hosted). Dữ liệu chuyển ra khỏi máy chỉ tới backend đó, không có bên thứ ba.

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED — cần host tại URL công khai trước khi submit]

## Distribution

**Visibility**: Public
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]

**Contact Email** [REQUIRED]

**Support URL / Email** [RECOMMENDED]

**Homepage URL** [RECOMMENDED]

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 0.1.0 | 2026-09-23 | Bản đầu: snapshot/merge/restore, popup, manager, search, settings | Draft |

<!-- Status options: Draft | Submitted | In Review | Published | Rejected -->

## Review Notes

### Known Issues / Limitations
- Cần backend self-hosted đang chạy (localhost:3000 mặc định) để đồng bộ; không có cloud managed.
- Auto-snapshot cần interval ≥ 30s (validate ở settings UI).
- MV3 service worker sẽ ngủ sau timeout — restore dài có thể tiếp tục qua restore cursor được lưu trong `storage.session`.

### Rejection History
<!-- N/A lần đầu -->
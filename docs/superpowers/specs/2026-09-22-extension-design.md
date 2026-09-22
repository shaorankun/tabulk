# Tabulk Extension — Sub-project Design Spec

**Ngày:** 2026-09-22
**Trạng thái:** Approved qua brainstorming (extension sub-project của `2026-09-21-tab-manager-design.md`)
**Phụ thuộc:** Backend + AI Service đã deploy local chạy thật (merge/sync cần đổi contract — mục "Contract change" bên dưới)

---

## 1. Mục tiêu & nguyên tắc sản phẩm

Extension là **production-grade**, nhắm user thật (người có hàng chục tab, nhiều phiên làm việc). Hai job cốt lõi:

1. **Tiết kiệm RAM an toàn:** session = *kho lưu (inventory)*. User đóng tab thật trên browser để hạ RAM — tab KHÔNG mất. Khi cần, restore lại tab còn thiếu.
2. **Tổ chức multi-session:** many context (dev / study / shopping...) mỗi cái 1 session; snapshot & restore workspace như cũ, map native Chrome tab group.

**USP:** *"Đóng tab không bao giờ mất"* — tất cả thiết kế được quyết bởi nguyên tắc này.

**Nguyên tắc bất biến:**
- **Merge append-only** — sync/auto-snapshot KHÔNG BAO GIỜ xóa tab đã lưu. Xóa chỉ khi user chủ động (DELETE riêng). (Chống "bấm sync vô tình mất tab đã hạ".)
- **Single-writer (SW)** — service worker là người duy nhất ghi state & gọi chrome.*/API. UI = view mỏng không ghi.
- **Không mất việc khi SW trễ** — mọi long-op (restore) chạy state machine trong `chrome.storage.session`, resume được sau SW restart.
- **A11y** — WCAG AA, `prefers-reduced-motion` đầy đủ, focus-visible.

---

## 2. Surfaces

| Surface | Vai trò |
|---|---|
| **Popup** (extension toolbar, ~360px) | Login/onboarding; action nhanh: Sync now · Restore missing · Close-to-save; list session gần nhất; shortcut mở Manager |
| **Manager** (extension tab riêng, React) | Power tool: full CRUD session/group/tab, vector Search, drill-down Session→Group→Tab, bulk action |
| **Service worker** (MV3) | Capture, merge, restore, auth/API (offline buffer), alarms, badge — *single writer* |

---

## 3. Kiến trúc (Approach A — SW single-writer)

```
extension/
├── background/            # SW: writer duy nhất. Listeners đăng ký đồng bộ top-level.
├── popup/                 # React mini (thao tác nhanh + auth)
├── manager/               # React tab (power UI)
└── shared/
    ├── types/             # Session/Group/TabDTO — KHỚP backend DTO (cùng nguồn contract)
    ├── protocol.ts        # typed messages UI→SW + response types
    ├── storage.ts         # schema + key các tầng storage
    └── engine/            # TS THUẦN, inject ChromeAdapter — KHÔNG gọi chrome.* trực tiếp
        ├── capture.ts     # window tabs → TabDTO[] thuần
        ├── merge.ts       # union append-only (case chống-mất-tab là trọng tâm test)
        ├── restore.ts     # missing + chunk + native tab group mapping
        └── session.ts     # window↔session binding, dirty tracking
```

- **UI→SW:** `chrome.runtime.sendMessage` theo `protocol.ts` (mỗi lệnh = 1 op; SW xử lý tuần tự). Listener async phải `return true`.
- **SW→UI:** trạng thái trong `chrome.storage` + `chrome.storage.onChanged` → React (real-time, sống sót SW restart). Không port.
- **MV3 bắt buộc (skill googlechrome chrome-extensions):** SW không lưu state trong biến toàn cục; dùng `chrome.alarms` (không setTimeout); `"tabs"` permission để đọc tab.title/url; `"action": {}` khai trong manifest; icon file thật đúng kích thước (16/48/128); async/await toàn bộ; không inline script/event handler.
- **Thiết bị:** local `storage.local` chỉ giữ binding + buffer + settings (không mirror inventory — backend là nguồn sự thật).

---

## 4. Data & storage layout

| Tầng | Nội dung | Cỡ |
|---|---|---|
| `chrome.storage.local` | `windowBindings` (windowId→sessionId, dirty, lastSyncAt), `syncBuffer` (payload chờ đẩy FIFO), `token` | 10MB |
| `chrome.storage.session` | `pendingOp` (op-lock), `restoreCursor` (state machine restore — resume sau SW restart) | 10MB (transient) |
| `chrome.storage.sync` | `settings`: `captureMode` auto/manual, `restoreStyle` native/flat, `snapshotIntervalSec` (default 60), `apiBaseUrl`, `onboardingDone` | nhỏ |

- Trạng thái "tab đang mở / đã đóng" **không lưu** — tính live: `missing = saved(GET session) − open URLs (chrome.tabs.query)`.

---

## 5. Flows

### 5.1 Capture (hybrid)
- **Manual:** popup/manager "Sync now" → SW capture active window → merge upstream.
- **Auto** (khi `captureMode=auto`): `tabs.onUpdated/onRemoved/onActivated` chỉ set `dirty` cho window + badge "chưa sync"; `chrome.alarms` flush định kỳ (60s mặc định, chỉ chạy khi dirty). Manual → tắt alarm.
- Capture: `chrome.tabs.query({windowId})` → `{title, url, favIconUrl}` (permission `tabs` trả sẵn `favIconUrl` — tự track, không scrape). Lưu `favIconUrl` kèm tab để hiển thị cả khi tab đóng; site không có icon → fallback letter tile.
- **Window↔session binding KHÔNG theo `windowId`** (reset sau browser restart): binding được đề xuất bằng **URL-structure match** — window có ≥3 tab trùng URL với collection của 1 session saved → đề xuất bind; user xác nhận (popup). Chưa rõ → không tự bind, chỉ nhắc. Trong cùng 1 phiên browser, đã bind rồi thì giữ (windowId tạm thời để theo dõi nhanh).

### 5.2 Merge (append-only — contract change)
- Payload `{sessionId, tabs:[{title,url,favIconUrl?}]}` → **`POST /sessions/:id/sync` đổi ngữ nghĩa: merge upsert-light**.
- Backend: dedupe theo URL trong session; URL mới → **thêm** vào group "Synced"; URL đã có → **update title/favIconUrl** (upsert-light, không tạo bản sao); **không xóa**; tab mới → push embed job; trả `{added:number, duplicates:number, total:number}` (total = số URL unique trong session sau sync).
- Extension: offline/401 → append `syncBuffer` → replay FIFO khi online/token mới.
- **Contract change cần làm BOTH phía** (theo AGENTS.md): backend `sync.service` + tests (đang test overwrite → merge), ai-client giữ nguyên. Extension là consumer đầu tiên của merge.

### 5.3 Restore (native tab group)
- Input: session + mode `missing`(default)/`all`.
- `missing = saved − open URLs` (dedupe toàn browser — tránh lặp tab ở window khác).
- Native: tạo window mới → `chrome.tabs.create` tuần tự theo group → `chrome.tabs.group` → `chrome.tabGroups.update` (title=group.name, màu = `groupColorPalette[stableHash(groupId) % 8]`). Màu chỉ lấy từ **8 màu Chrome cho phép**: `grey, blue, red, yellow, green, pink, purple, cyan`. `restoreStyle=flat` bỏ bước group.
- Chunk 10 tab/tick, progress trong `storage.session`, Cancel, **resume** nếu SW restart.

### 5.4 Close-to-save (RAM enable)
- Nút per session + per group trong manager/popup: đóng các tab **live đang mở** thuộc session đó. Inventory không đổi.
- Tab bị đóng hiển thị trạng thái "đã đóng nhưng đã lưu" (○) trong manager.

---

## 6. Auth & API layer

- Đăng nhập/đăng ký trong **popup** (first-run) → `accessToken` lưu `storage.local` (không sync).
- **Không refresh token, không lưu password** (JWT backend v1 không có refresh). 401/timeout/network fail → payload vào `syncBuffer`, UI chuyển logged-out, user đăng nhập lại → replay.
- **Chỉ SW gọi API** (`shared/apiClient.ts`: fetch wrapper, `apiBaseUrl` từ settings).
- `host_permissions`: chỉ backend URL (dev localhost:3000 + prod domain) — không `<all_urls>`.

---

## 7. UI — design direction (H1 + Chrome-native nuance)

**Design Read:** power-tool browser UI, dense-but-calm, `app-component/dashboard` profile.

**Tokens:**
- Nền cold-paper `#fafaf9`/`#f5f5f4`; ink `#1c1917`; hairline `#e7e5e4` (dùng `divide-y` ngăn dòng — **không card, không shadow**).
- Accent duy nhất vermilion `#e8590c` → chỉ cho "live/open" + primary action. Trạng thái đóng = text muted + glyph `○`.
- Type: **Geist** (UI) + **Geist Mono** cho số đếm tab & URL.
- Grid 8px; radius tối thiểu (button/input ~4-6px, phần còn lại 0) — mượt theo cảm giác Chrome-native (H3) nhưng giữ cá tính H1.
- Motion: chỉ transition trạng thái (live-dot pulse chậm, chevron xoay, progress restore). `prefers-reduced-motion` → tắt.
- Icons: 1 family duy nhất — **`@phosphor-icons/react`** (đứng đầu danh sách cho phép của design-taste skill). Lucide cấm. strokeWidth thống nhất toàn UI.
- States: loading skeleton đúng layout; empty có onboarding; error/offline inline; logged-out màn hình auth.

**Manager drill-down (đã duyệt):** Session → bung Group → bung Tab; per-level action Close/Restore/Remove; top bar Search vector + bulk + sync indicator.

---

## 8. Testing

| Tầng | Công cụ | Nội dung |
|---|---|---|
| Engine unit | Jest + fake ChromeAdapter | merge chống-mất-tab (closed+sync vẫn còn; dedupe URL), capture normalize, restore missing/chunk/map |
| SW | jest-chrome | routing message, alarm flush chỉ khi dirty, buffer replay FIFO |
| API client | fetch mock | 401/offline → buffer, replay |
| UI | Jest + Testing-Library | từng state (loading/empty/error/logged-out), drill-down |
| E2E | Playwright `--load-extension` chống backend local | create/close tab thật, restore, **verify chrome.tabGroups map đúng** |

---

## 9. v1 scope & defer

**v1 (plan này):** auth, hybrid capture, merge sync (+backend merge), restore native+flat, close-to-save, popup quick actions, manager drill-down + search, settings (captureMode/restoreStyle/interval/apiBaseUrl).

**Defer v2:** AI group suggestion (cần clustering service — đang YAGNI ở ai-service), context menu/omnibox, side panel, multi-device conflict (last-write-wins), CWS listing polish. **UI mockup HTML sống** là task đầu tiên của plan (để user duyệt pixel trước khi implement).

---

## 10. Constraint bonus — Chrome Web Store (chuẩn bị sớm)

- `CHROMEWEBSTORE.md` tạo khi code (SKILL googlechrome) — permissions justification từng dòng, privacy disclosure, screenshot 1280×800.
- ZIP publish loại `.git/ node_modules/ .env CHROMEWEBSTORE.md`.
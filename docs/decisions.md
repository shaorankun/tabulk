# Các quyết định (Decision Log)

File này ghi lại các quyết định lớn của người dùng từ đầu dự án — kiến trúc, cách xử lý bài toán,
và các chốt ảnh hưởng lớn. Mỗi mục đều là quyết định có chủ đích, kèm lý do ngắn. Đây là nguồn
tham chiếu cho các agent/cộng tác viên trước khi sửa code.

## A. Kiến trúc tổng thể

| # | Quyết định | Lý do |
|---|---|---|
| A1 | **3 package riêng biệt**: `extension` (TS/MV3), `backend` (NestJS), `ai-service` (Python/FastAPI) | Polyglot có chủ đích — đúng ngôn ngữ cho đúng bài toán, thể hiện đa dạng kỹ năng |
| A2 | **Backend = NestJS**, không phải Java/Spring | Học thêm stack mới cho CV; NestJS map gần 1-1 với Spring Boot (DI, Controller/Service, Module) nên dễ chuyển kiến trúc đã biết |
| A3 | **AI service tách riêng bằng Python** | Hệ sinh thái embedding/clustering (sentence-transformers, scikit-learn) mạnh nhất ở Python |
| A4 | **pgvector trên Postgres có sẵn, không dùng vector DB riêng** (Pinecone/Weaviate) | Giảm 1 hệ thống vận hành; dùng chung Postgres cho cả dữ liệu quan hệ lẫn vector |
| A5 | **ORM: Prisma** (không phải TypeORM) | Type safety cao hơn, migration ít bug, signal hiện đại |
| A6 | **Embedding self-host `sentence-transformers`**, không gọi API ngoài | Không phụ thuộc bên thứ 3, chạy trong infra riêng — phù hợp portfolio scale |
| A7 | **Backend ↔ AI service qua BullMQ + Redis queue** (backend push job, trả 202, AI consume async) | Học công nghệ queue đang hot; có load test ~1000 req validate throughput |
| A8 | **Endpoints nội bộ `/internal/*`** với `x-internal-key` guard (không dùng JWT user) | Ngăn client ngoài có JWT hợp lệ gọi vào API nội bộ; trả 403 nếu sai key |

## B. Contract & xử lý dữ liệu

| # | Quyết định | Lý do |
|---|---|---|
| B1 | Không đổi contract API giữa các package nếu không cập nhật đồng thời cả 2 phía | Tránh extension ↔ backend ↔ ai-service lệch nhau im lặng |
| B2 | **AI split: K=2 cố định client-side**; contract `POST /cluster {vectors,titles,k}` → `{labels,names}` | Đơn giản MVP; số nhóm do client quyết định |
| B3 | **Naming nhóm tách**: chọn keyword từ title với score `freq_in/(1+freq_out)`, fallback "Tach N" | Keyword mang ý nghĩa hơn "nhóm 1/nhóm 2"; fallback khi không tìm được keyword |
| B4 | With pydantic: **bỏ `Field(min_length=2)`, range-check trong `_validate` trả 400** | Spec yêu cầu 400; pydantic default trả 422 cho sai kiểu |
| B5 | **Search hybrid**: vector query trả 0 row → fallback ILIKE lowercase title/url | Tìm vẫn hoạt động khi nhúng chưa có (tab mới chưa embed) |
| B6 | **Embedding dimension mismatch có guard** ở ai-service (`/embed`) | Tránh sai dimension âm thầm khi đổi model |
| B7 | **Prisma không đọc cột `vector`** → dùng `$queryRaw` + `embedding::text AS vector` khi đọc | Giới hạn của Prisma với kiểu `Unsupported("vector(384)")` |
| B8 | Backend trả 404 khi chưa có embedding → **fix bằng cách không throw sớm**, session nhận lỗi 401/409 rõ ràng | Lỗi phải minh bạch phía client, không để 404 tràn ra |

## C. Phiên làm việc (session) & vòng đời tab

| # | Quyết định | Lý do |
|---|---|---|
| C1 | **Close-to-save**: đóng tab thật = lưu thay đổi vào session | MVP mục tiêu "capture → merge → restore" |
| C2 | **Restore mặc định mode `missing`** — chỉ mở lại tab không còn trên cửa sổ | Không tạo duplicate |
| C3 | **"Chuyển session" = đổi live bound window**, không phải di chuyển dữ liệu | Ngữ nghĩa rõ, tránh nhầm với capture/merge |
| C4 | **Remove tab phải xóa khỏi UI liền** (không chờ refetch) | Phản hồi ngay, người dùng thấy kết quả tức thì |
| C5 | **Giai đoạn 2 — 2 luồng remove tab** (đang nợ): mặc định **close-clean** (đóng + xóa khỏi session); **close-restorable** (đóng để tiết kiệm RAM nhưng còn lưu để restore) do user chủ động từ manager | Phân biệt 2 ngữ nghĩa khác nhau; cần spec riêng |
| C6 | Cập nhật marker `sessionTouchedAt` khi TAB_DELETE / TAB_MOVE / GROUP_SPLIT → trigger lại GET_SESSION | UI luôn phản ánh trạng thái mới nhất (fix "remove tab không update liền") |

## D. UX / Giao diện

| # | Quyết định | Lý do |
|---|---|---|
| D1 | **Popup Sync now là nút `primary`** (màu cam accent, cao hơn nút khác) | Hành động chính nhất của popup |
| D2 | **New session chỉ là text "+ New session"**, không icon/box | Đơn giản, khớp mock |
| D3 | **Buttons quan trọng (Tách, Sync now) phải có TOAST xác nhận góc màn hình**, tự biến mất, không cần click | User biết đã được xác nhận; **không dùng modal ở giữa để thông báo** |
| D4 | **Confirm rồi thì form tự đóng** — không để checkbox/dialog mở làm user tưởng chưa hoạt động mà bấm lại | Tránh hành động kép (bấm tách 2 lần) |
| D5 | **Move tabs theo lô**: checkbox nằm inline cùng dòng tên tab (không phải panel checkbox riêng) | Thao tác nhanh, không tách khỏi ngữ cảnh từng tab |
| D6 | **SessionRail hover**: session đang bind không có nút bind → ẩn count khi hover | Không để count "thò ra" khớp với vùng nút |
| D7 | **Search**: link mở tab mới `target=_blank`; **bấm vào tên tab → tự cuộn & flash tới hàng tab đó** trong manager; link là icon `↗` nhỏ (URL dài giấu ở tooltip, không chiếm chỗ tên tab) | Tên tab luôn được ưu tiên hiển thị; link không che title |
| D8 | **Search hiển thị favicon cạnh title** như tab list, fallback là chữ cái đầu | Nhận diện nhanh bằng icon |
| D9 | **Settings gear ở topbar** (không nằm trong statusline); SessionRail có nút bind/delete per-row với confirm | Phân cấp rõ: view-level action vs per-session action |
| D10 | **Manager active session auto-offset khi xóa session đang active** | Tránh active pointer lệch |
| D11 | **Xóa group/session phải confirm dialog custom** (không window.alert) | An toàn + thống nhất UI; sau confirm dialog tự đóng |

## E. Kỹ thuật extension / testing

| # | Quyết định | Lý do |
|---|---|---|
| E1 | **UI không gọi `chrome.*` trực tiếp** — mọi thứ qua `send()` / protocol type-safe (`UiToSw`/`SwResponse`) | Cộng đồng UI ↔ background tách biệt, test bằng mock message |
| E2 | **`sendMessage` luôn 2-arg** (msg, callback) kể cả fire-and-forget | RTL test yêu cầu callback fn; tránh `undefined` callback |
| E3 | **Test stack**: jest 27 + ts-jest + TS 4.9 (peer dep jest-chrome); RTL cuối manager/popup | jest-chrome không tương thích jest 29 |
| E4 | **E2E dùng Chromium bundle, không phải Chrome thật** (`channel: 'chromium'`) | Chrome đã bỏ flag side-load extension |
| E5 | **Playwright profile tạo mới bằng mkdtemp mỗi lần** | Profile cũ giữ service worker cache → token/state cũ |
| E6 | **Icons chỉ khai manifest khi file icon thật đã tồn tại** | Build không vỡ khi chưa gen icon |
| E7 | **`import { chrome } from 'jest-chrome'`** trong GroupRow/popup test; `(globalThis as any).chrome` trong manager handler test | 2 pattern tồn tại song song, giữ nguyên theo từng file |
| E8 | **TDD Iron Law** — RED → GREEN từng task nhỏ, chạy full suite trước khi báo xong; verify tsc + build + playwright | Chất lượng + catch regression (đã bắt được nhiều bug thật) |
| E9 | **Làm từng bước nhỏ, dừng lại để user review trước khi qua bước kế tiếp** | User kiểm soát hướng đi từng bước |
| E10 | **PowerShell UTF-8 quirk**: output jest/tool → temp file `$env:TEMP\opencode\*.txt` rồi đọc lại | Tránh garbled text qua pipeline |

## F. Kill switch / scope (đã quyết KHÔNG làm trong giai đoạn này)

- Không dùng Next.js/SSR cho manager UI (chỉ là trang nội bộ extension, không cần SEO).
- Không cài Redis/AI service cho dev khi chưa cần (chỉ chạy khi test E2E/load-test).
- Không theo đuổi "AI split nhiều nhóm + smart naming" — quay lại sau khi hoàn tất Giai đoạn 2.

## G — Giai đoạn 2: close-clean vs close-restorable (2026-09-24)

- Mặc định close-clean: tab đóng trên trình duyệt → sau CAPTURE_NOW/GET_SESSION, tab
  không mở lại (mọi cửa sổ) VÀ không trong keep set VÀ đã đóng ≥ 120s → tự TAB_DELETE.
- Grace cố định 120s (`engine/cleanup.ts GRACE_MS`) chống churn reload — chỉ xóa tab đóng
  ổn định; `closedSince` key theo URL lưu `storage.local`.
- Close-restorable chủ động từ manager: Keep toggle hoặc nút "Đóng & giữ" per tab
  (TAB_KEEP / TAB_CLOSE_KEEP). Keep persist tới khi user tự tắt; không auto-clear khi mở lại.
- Toàn bộ client-side — không đổi contract backend; "đã đóng" vẫn suy diễn từ openUrls.
- openUrls luôn là toàn bộ windows (tránh xóa nhầm tab mở ở cửa sổ khác).
- Cleanup không fail sync: mỗi deleteTab wrapped try/catch riêng.
- SYNC_FLUSH không chạy cleanup — flushIfDirty chạy CAPTURE_NOW trước, và cleanup chạy trong CAPTURE_NOW/GET_SESSION; buffer offline chỉ replay, không đụng closedSince.
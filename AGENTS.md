# Agents.md

File này dành cho các AI coding tool khác ngoài Claude Code (Cursor, Codex CLI...) — không có
cơ chế nạp phân cấp theo thư mục như `CLAUDE.md` của Claude Code, nên tóm tắt ngắn gọn tại đây.
Nếu chỉ dùng Claude Code, có thể bỏ qua file này — `CLAUDE.md` (root + từng package) đã đủ.

## Tóm tắt
Monorepo 3 package: `extension/` (TS, Manifest V3), `backend/` (NestJS), `ai-service/`
(Python/FastAPI). Chi tiết đầy đủ: xem `CLAUDE.md` ở root và ở từng package, cùng
`docs/architecture.md`.

## Quy tắc chung khi agent chỉnh sửa code
- Conventional Commits — **message tiếng Anh** (quyết định user 2026-09-27, xem `a7e6e8c`)
- Không đổi contract API giữa các package (extension ↔ backend, backend ↔ ai-service)
  mà không cập nhật đồng thời cả 2 phía
- Không commit secrets — dùng `.env`

## Cách làm việc — bắt buộc
- **Làm từng bước nhỏ, dừng lại để người dùng review trước khi qua bước kế tiếp.**
  Không tự chạy 1 mạch nhiều task/nhiều file mà không cho review ở giữa. Ưu tiên viết
  plan (bước cụ thể, file path rõ ràng) trước khi code, thay vì code trực tiếp rồi giải
  thích sau.
- **Khi dùng công nghệ/tool mới mà người dùng chưa quen** (vd 1 API của NestJS,
  1 pattern của FastAPI, 1 API của pgvector...), phải tra cứu/xác nhận qua tài liệu
  chính thức trước khi áp dụng, và giải thích ngắn gọn "cái này là gì, tại sao dùng nó"
  cho người dùng — không giả định người dùng đã biết, và không skip phần giải thích chỉ
  để tiết kiệm token.
- **Khi code không chạy, sửa lỗi xong thì phải test lại.** Chỉ báo "sửa xong" khi 
  đã tự chạy lại build/test và xác nhận không còn lỗi (và báo rõ kết quả test/build cho 
  người dùng). Tuyệt đối không báo xong/sẵn sàng review khi vẫn còn lỗi chưa được sửa hết.

## Skill đang dùng cho mỗi lần thực thi (log)
Ghi chú cho các agent sau — mỗi loại task nên load skill tương ứng trước khi làm
(thư mục `.agents/skills/`):

| Task / loại thực thi | Skill bắt buộc | Ghi chú |
|---|---|---|
| Chạy plan nhiều task backend (inline) | `executing-plans` | Đọc ledger `progress.md`, TDD từng task, final review cả branch |
| Viết feature/bugfix/code mới | `test-driven-development` | RED → GREEN, chạy cả suite trước khi báo xong |
| Debug lỗi lạ / test fail bất ngờ | `systematic-debugging` | Tìm nguyên nhân gốc, không vá triệu chứng |
| Báo "xong/hoàn thành/tests pass" | `verification-before-completion` | Chỉ claim khi đã chạy lệnh và đọc output |
| Giữ code tối giản / chống over-engineering | `ponytail` (lite) | Dùng khi user bật |
| Tiết kiệm token, ngắn gọn | `caveman` (mode) | Dùng khi user bật |
| Viết/điều chỉnh plan | `writing-plans` | Trước khi code nhiều bước |
| Review code / merge | `requesting-code-review` → `receiving-code-review` | Fresh reviewer cho cả branch |
| Audit UI tránh "AI slop" | `avoid-ai-design` / `redesign-existing-projects` | Chỉ áp dụng cho extension/UI |

History thực tế đã áp dụng (backend plan 2026-09-21):
- Task 1-9: `executing-plans` + `test-driven-development` (mỗi task: RED → review → GREEN → full suite → commit)
- Task 7: `systematic-debugging` ×1 (lỗi `callback.apply is not a function` do field/controller shadow)
- Task 11: benchmark k6 + pgvector — tool mới (k6) đã verify qua Grafana docs trước khi cài winget

History ai-service plan 2026-09-22:
- A-1..A-5: `executing-plans` + `test-driven-development` (mỗi task RED → review → GREEN → full suite → commit)
- A-2: `systematic-debugging`* — model dim mismatch guard
- A-3: contract POST /embed + DI override để test không cần model thật
- A-4: worker BLPOP → embed → callback → retry; smoke E2E `integration_smoke.py` chạy tay; metric ghi docs/benchmarks.md
- A-5: cleanup — commit scaffold tools (.agents, docs/superpowers, skills-lock.json), chuẩn hóa README UTF-16 → UTF-8, update AGENTS.md docs

History extension plan 2026-09-22 (plan 15 tasks, TDD RED→GREEN từng task, full suite + tsc + build trước khi báo xong):
- Skills áp dụng: `writing-plans` (từ spec design), `executing-plans` + `test-driven-development` (13 task code), `brainstorming` (Task 1 mockup gate), `chrome-extensions` (Tra cứu Chrome API: websocket mock setup, CRXjs, manifest MV3 permissible patterns), `systematic-debugging` (Task 7: jest-chrome setup; Task 9: prisma migrate no-TTY, PowerShell BOM; Task 13: @types/chrome thiếu storage.session; Task 14: Playwright E2E), `verification-before-completion` (mọi task), `avoid-ai-design` (UI popup/manager, Task 10-13).
- Stack quyết định trong quá trình: jest 27 + ts-jest + TS 4.9 (peer dep jest-chrome); Chromium bundle thay Chrome thật cho Playwright E2E (Chrome đã bỏ flag side-load).
- Bugs bắt được nhờ E2E: apiClient login/register đọc `r.token` trong khi backend trả `accessToken` (unit test mock che); manifest thiếu permission `tabGroups` (jest-chrome hiện toàn bộ API namespace nên unit test không lộ).
- Convention rút ra: sendMessage luôn 2-arg (msg, cb); protocal msg không đổi field mà UI/background dùng chung; icons chỉ khai manifest khi file thật đã có; profile Playwright dùng mkdtemp mới mỗi lần (profile cũ cache SW cũ).
- Quy ước H1 token: mỗi task lớn ghi 1 dòng tóm tắt vào section này để agent sau nối tiếp nhanh.

History Task F — AI auto-split group (2026-09-23, plan 6 task, subagent-driven, commits 18fba22..dc0f4e7, chưa push):
- Skills: `brainstorming` (chốt 4 quyết định), `writing-plans` + `ponytail` (spec+plan 909 dòng), `subagent-driven-development` (mỗi task: brief → implementer subagent TDD RED→GREEN→commit → reviewer fresh → approve). 5/5 task Approved, 0 Critical/0 Important.
- Ruling Task 2: bỏ `Field(min_length=2)`, range-check trong `_validate` trả 400 (spec yêu cầu 400, pydantic min_length cho 422).
- Contract chuẩn hóa: ai-service `POST /cluster {vectors,titles,k?}` → `{labels,names}` (K=2 cố định client-side); backend `POST /groups/:id/split` → session; extension variant `GROUP_SPLIT {sessionId, groupId}` → handler ghi `storage.local.set({lastSplitAt})` trigger manager refresh. Naming: selective keyword từ title (score `freq_in/(1+freq_out)`, fallback "Tach N").
- Tidbits: Prisma không đọc `Unsupported("vector(384)")` → `$queryRaw` + `embedding::text AS vector`; GroupRow.test dùng `import { chrome } from 'jest-chrome'` còn handlers.test dùng `(globalThis as any).chrome`.
- Con số cuối: ai-service pytest 19/19, backend unit 6/6 + e2e 50/50 + oxlint, extension jest 81/81 + tsc + build + playwright 1/1. Report Task F này chạy inline (không subagent).

Task F post-review fix (`d4c5d17`, inline TDD): final review phát hiện 1 Important — após split manager không re-fetch session (result vô hình, D2 chưa đạt) + lỗi 409/403 im lặng. Fix 2 chỗ: (1) App.tsx listener onChanged bọc wrapper, `changes.lastSplitAt` → `setSessionTick(t+1)`, dep thêm vào effect GET_SESSION; (2) GroupRow `send(GROUP_SPLIT).then(res => !res.ok && alert(res.error))`. 2 test mới, verify 84/84 + tsc + build + playwright 1/1. Ledger cập nhật Task 7.

Task G — UI round 1 (2026-09-23, commits `e523f9e` extension + `b4535e0` backend, chưa push):
- Skills: `brainstorming` (chốt 3 quyết định), `test-driven-development` (RED→GREEN từng mục), `verification-before-completion`.
- Quyết định user: (1) New session chỉ text "+ New session" không icon/box; (2) "chuyển session" = đổi live bound window; remove tab phải UI xóa liền; phân biệt tab close-clean vs close-restorable → **Giai đoạn 2 riêng** (đụng semantics capture/merge, chưa làm); (3) search hybrid vector + keyword fallback.
- Popup khớp mock: Sync now `primary` (cam --accent), thêm section `.binding` (tên + count + select → `BIND_SESSION`).
- Manager: Settings gear từ statusline lên topbar; rail head bỏ icon "+"; SessionRail thêm nút bind ("Bind window to …") + delete ("Delete session …", có confirm) per-row → `BIND_SESSION`/`SESSION_DELETE`; active auto-offset khi xóa session đang active.
- Marker refresh: gộp `lastSplitAt` (chỉ GROUP_SPLIT) → **`sessionTouchedAt`** ghi trong TAB_DELETE/TAB_MOVE/GROUP_SPLIT, App listener bump sessionTick → re-fetch GET_SESSION (fix remove-tab không update liền). Manager App.test dùng `(globalThis as any).chrome`; Popup App.test dùng `import { chrome } from 'jest-chrome'`.
- Backend: `search.service.ts` khi vector trả 0 row → fallback ILIKE lowercase title/url (test assert placeholder param `%youtube%`, không assert trong template string — Prisma biến thành param riêng).
- Con số: extension jest 93/93 + tsc + build ✓ + playwright 1/1; backend unit 8/8 + e2e 50/50; ai-service pytest 19/19.

Task E (trước Task F): PATCH /tabs/:id move tab `43d00a6` + extension TAB_MOVE dropdown `55656f1`; backend e2e 47/47, extension jest 78/78.

History Giai đoạn 2 — close-clean/close-restorable (2026-09-24, plan 7 task, commits `afd6ac3`..`259b2d3`):
- Storage helpers keep set + `closedSince`, `planCleanup` (grace 120s, `engine/cleanup.ts GRACE_MS`), handlers `TAB_KEEP`/`TAB_CLOSE_KEEP` (keepUrls trong GET_STATE), cleanup hook sau CAPTURE_NOW/GET_SESSION, TabRow Keep toggle + nút "Đóng & giữ", keepUrls thread GET_STATE → TabRow.
- Toàn bộ client-side, không đổi contract backend. Verify cuối: extension jest 155/155 (21 suites) + tsc 0 lỗi + build ✓ + playwright 1/1.

(Todo ghi chi tiết từng task extension → `.superpowers/sdd/2026-09-22-extension/progress.md`; Task F → `.superpowers/sdd/2026-09-23-split/progress.md`; Giai đoạn 2 → `.superpowers/sdd/2026-09-24-tab-close/progress.md`)

History plan embed pipeline fix (2026-09-26, subagent-driven, 6 task + fix wave, commits f97b1ac..06295ce, chưa push):
- Bug gốc: worker embed không nằm trong compose → ~74k tabs chỉ ~1.1k có embedding → split AI chết im lặng
  (fallback keyword); INTERNAL_API_KEY lệch giữa 2 .env → 403 callback.
- Contract mới: backend POST /groups/:id/split → **201** `{ session, mode }` (mode='ai' khi cluster thật, 'keyword'
  khi fallback); extension SplitResult + handler GROUP_SPLIT → { ok, data: { session, mode } }; toast three-way
  (không giả "keyword" khi mode thiếu). Worker + INTERNAL_API_KEY chung trong docker-compose.
- e2e hermetic: tạo tab qua PrismaService (không enqueue job) + seed embedding; case mode='ai' không cần model thật
  (mock HttpService cluster).
- Ruling 201: giữ impl 201 (house style mọi POST, req nhận mọi 2xx), sửa spec thành 201, không thêm @HttpCode.
- Merge gate smoketest (d050e4e): lộ backend Dockerfile chưa từng build được — fix 3 lỗi: thiếu .dockerignore
  (COPY . . đè node_modules Linux bằng Windows), thiếu `npx prisma generate` (npm install chạy trước schema → hao types),
  Alpine OpenSSL 3 → binaryTargets `linux-musl-openssl-3.0.x` + env PRISMA_QUERY_ENGINE_LIBRARY trỏ engine openssl-3.
- Verify cuối: backend e2e 58/58 + unit 14/14 + tsc 0; extension jest 160/160 + tsc + build ✓; ai-service pytest 21/21;
  smoketest compose: embed thật qua worker container + split mode='ai' ✓ (lần đầu AI chạy thật).
- Backlog mới: BullMQ failed list 156 jobs cũ (embed 401) + ~74k tabs chờ backfill → đề xuất plan nhỏ riêng.

## Đang nợ / chưa làm (thứ tự ưu tiên)
(Tất cả các plan gần nhất đã hoàn tất — commit tại `f28c775`.)
1. AI auto-split v2 HOÀN THÀNH 2026-09-26 — plan: docs/superpowers/plans/2026-09-26-split-v2.md, spec: docs/superpowers/specs/2026-09-26-split-v2-design.md.
2. Embed backfill HOÀN THÀNH 2026-09-26 — plan: docs/superpowers/plans/2026-09-26-embed-backfill.md, ledger: .superpowers/sdd/2026-09-26-embed-backfill/progress.md.
   Verify thật: DB embedded=74,310/74,310 (missing 0), Redis wait=0 failed=0 (chạy lại CLI idempotent đã master 15 tab sót cuối).
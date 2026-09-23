# Agents.md

File này dành cho các AI coding tool khác ngoài Claude Code (Cursor, Codex CLI...) — không có
cơ chế nạp phân cấp theo thư mục như `CLAUDE.md` của Claude Code, nên tóm tắt ngắn gọn tại đây.
Nếu chỉ dùng Claude Code, có thể bỏ qua file này — `CLAUDE.md` (root + từng package) đã đủ.

## Tóm tắt
Monorepo 3 package: `extension/` (TS, Manifest V3), `backend/` (NestJS), `ai-service/`
(Python/FastAPI). Chi tiết đầy đủ: xem `CLAUDE.md` ở root và ở từng package, cùng
`docs/architecture.md`.

## Quy tắc chung khi agent chỉnh sửa code
- Conventional Commits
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

History extension plan — final review pass (2026-09-23, sau 15/15 task, commits f7fe679..c5f431a, đã push origin/main):
- 4 vòng review toàn branch (subagent fresh): vòng 1 Critical (GET_STATE nạp sessions thật, BIND_SESSION bind-first), vòng 2 (GET_STATE resilient sessions/currentWindowId, resume cursor cleanup), vòng 3 (auth error → clear token), vòng 4 gate: Important duy nhất = first-run dead-end → QuickActions `ensureBinding()` auto SESSION_CREATE→BIND→CAPTURE. Kết quả: 0 Critical/0 Important, 7 Minor defer (ghi ledger `progress.md`).
- Fix pass gộp 4 commit: DELETE 204 (apiClient req → 204 = undefined), windows.onRemoved cleanupWindow + badge clear sau sync, flushIfDirty drain buffer mọi mode trước khi capture, Restore/Close-to-save bind-first, popup refresh try/catch, merge favIconUrl null≅undefined.
- Con số cuối: jest 64/64, tsc sạch, build ok, playwright E2E 1/1, backend unit+e2e pass.
- Tidbit: CAPTURE_NOW xong phải `syncBadge()` (badge không tự clear); `chrome.alarms.periodInMinutes` packed min 1 phút (0.5 fail im lặng).

(Todo ghi chi tiết từng task extension → `.superpowers/sdd/2026-09-22-extension/progress.md`)
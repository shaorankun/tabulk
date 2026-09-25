# Embed Pipeline Fix + AI/Fallback Split Mode — Design Spec

**Ngày:** 2026-09-26
**Tác giả:** agent (design chốt cùng user qua brainstorming, approach A)

## Bối cảnh

User phản hồi: **"bấm split thì không có gì xảy ra"** — model AI split không hoạt động thực tế.
Điều tra data thật (DB dev):

- 73.987 tabs nhưng chỉ **255 tab có embedding** trước khi drain
- Queue `bull:embed-jobs:wait` có **950 job kẹt**, 0 failed
- Nguyên nhân: **worker không nằm trong docker-compose** — chỉ chạy khi ai đó chạy tay
  `python -m worker`. Quên chạy → tab không được embed → group không đủ tab có vector →
  `split()` rơi toàn bộ vào fallback keyword (hoặc 409). "Model không hoạt động".
- Thêm nữa: **`INTERNAL_API_KEY` lệch giữa `backend/.env` (len 53) và `ai-service/.env` (len 51)**
  → callback `/internal/vectors/{tabId}` trả 403 → job failed (35 job failed sau drain thử nghiệm).

User cũng muốn **phân biệt khi nào split dùng AI model, khi nào dùng fallback keyword**.

## Quyết định (đã approve qua brainstorming)

| Quyết định | Chọn | Lý do |
|---|---|---|
| Hướng fix gốc | **Fix pipeline embed trước** (worker luôn chạy) | Fallback keyword chỉ là nạng; gốc là tab không được embed |
| Môi trường | **Docker compose fullstack** | User chạy compose là chuẩn; thêm service `worker` để luôn chạy |
| Phân biệt AI vs fallback | **Field riêng `mode`** trong response split | Rõ ràng, không đoán mò; đổi contract 2 phía đồng bộ |
| Approach | **A** — worker trong compose + fix config + field mode | Đầy đủ, portfolio rõ |
| Nguồn key nội bộ | **Compose là nguồn chân lý duy nhất** (`${INTERNAL_API_KEY:-...}` override cả 2 service) | Không còn dựa vào 2 file .env riêng khớp nhau |

## Luồng sau fix

1. `docker compose up -d` → khởi động postgres, redis, backend, ai-service, **worker**
2. Worker (chạy vĩnh viễn, restart unless-stopped) BLPOP queue → embed → callback `/internal/vectors/{tabId}`
3. Tabs được embed dần; group có ≥ 2 tab vector → `POST /groups/:id/split` chạy AI thật
4. Split trả `{ session, mode }`; UI hiển thị badge phân biệt AI / Keyword

## Thay đổi cụ thể

### 1. docker-compose.yml — thêm service `worker` + fix env

Thêm service `worker`:
- Cùng build context `./ai-service` (image giống ai-service — Dockerfile đã COPY cả `worker.py`)
- `command: ["python", "-m", "worker"]`
- `restart: unless-stopped`
- `depends_on: [redis, backend]`
- `environment`:
  - `REDIS_URL: redis://redis:6379`
  - `BACKEND_URL: http://backend:3000`
  - `INTERNAL_API_KEY: ${INTERNAL_API_KEY:-...}` (cùng nguồn với backend)
  - `QUEUE_NAME`, `MODEL_NAME`, `WORKER_RETRY_MAX` nhận default từ `config.py`

Service `backend`:
- Thêm `INTERNAL_API_KEY: ${INTERNAL_API_KEY:-...}` vào `environment` (override `backend/.env`)
- `DATABASE_URL`, `REDIS_URL`, `AI_SERVICE_URL` đã đúng

Service `ai-service`: không đổi (nó không gọi backend; `/embed`, `/cluster` không dùng Redis queue-worker)

> Ghi chú: default key phải ≥ 32 chars, dùng chung cho cả backend + worker trong compose.
> Dev tay (chạy backend/ai-service ngoài compose) vẫn tự khớp 2 `.env` — README đã ghi.

### 2. Backend — `POST /groups/:id/split` trả `{ session, mode }`

`backend/src/groups/groups.service.ts`:
- `split()` trả về `{ session: BackendSession, mode: 'ai' | 'keyword' }`
- Xác định mode:
  - `mode = 'ai'` khi nhánh `/cluster` thành công VÀ `targets.length > 0` (labels từ AI được dùng)
  - `mode = 'keyword'` khi rơi vào `splitByKeyword`: < 2 tab vector, AI lỗi, hoặc AI trả toàn label 0 (targets rỗng)

Tất cả các case khác (create/update/remove) giữ nguyên.

### 3. Backend — response shape trong e2e

`backend/test/split.e2e-spec.ts`: assert response chứa `{ session, mode }`.

### 4. Extension — contract đồng bộ

- `src/shared/apiClient.ts`:
  - type `SplitResult = { session: BackendSession; mode: 'ai' | 'keyword' }`
  - `splitGroup()` → `req<SplitResult>` (đổi từ `req<BackendSession>`)
- `src/background/handlers.ts` `GROUP_SPLIT`: trả `{ ok: true, data: { session, mode } }`
- `src/shared/protocol.ts`: không đổi msg type (GROUP_SPLIT vẫn same shape) — chỉ đổi response shape qua data
- `src/manager/GroupRow.tsx`: sau split, hiển thị badge "AI" nếu `mode==='ai'`, "Keyword" nếu `mode==='keyword'` (nhỏ, bên cạnh tên group mới)
- `src/manager/GroupRow.test.tsx`: test badge hiện đúng mode

## Contract

### Backend `POST /groups/:id/split`
Request: `{}`
Response `201`:
```json
{
  "session": { "id": "...", "name": "...", "updatedAt": 0, "groups": [...] },
  "mode": "ai" | "keyword"
}
```
- `mode='ai'`: split bằng k-means trên vector 384-dim (ai-service `/cluster`)
- `mode='keyword'`: split bằng token keyword local (`splitByKeyword`)

### Extension `GROUP_SPLIT`
`{ type: 'GROUP_SPLIT'; sessionId: string; groupId: string }`
→ `{ ok: true, data: { session: BackendSession; mode: 'ai' | 'keyword' } }`

> Không đổi request side — chỉ đổi data shape response. Cập nhật đồng thời backend + extension (đúng quy tắc AGENTS.md).

## Testing (TDD theo plan)

- Backend unit `groups.service.spec.ts`:
  - mock HttpService trả labels `[0,1,0,1]` → assert `mode: 'ai'`, session trả về
  - mock HttpService throw → assert `mode: 'keyword'`
  - < 2 tab vector → 409 (giữ nguyên)
  - AI trả toàn label 0 → `mode: 'keyword'`
  - response shape `{ session, mode }`
- Backend e2e `split.e2e-spec.ts`: 1 case assert `{ session, mode }` có field `mode` hợp lệ
- Extension `handlers.test.ts`: GROUP_SPLIT → data chứa `{ session, mode }`
- Extension `GroupRow.test.tsx`: badge hiện khi mode='ai'/'keyword', không hiện khi mode thiếu
- Compose: `docker compose config` validate có service worker + key khớp; smoke
  `docker compose up -d redis worker` → đẩy 1 job → bấm split thật → group mới + badge

## Defer (YAGNI)

- Embed tất cả tabs còn thiếu vector hàng loạt (migration/backfill job) — worker rảnh sẽ tự xử dần
- UI tùy chọn K, chọn "chỉ AI"/"luôn keyword", preview trước split, undo split
- Retry/gia hạn job failed (35 job cũ) — xử lý tay khi cần, không nằm trong design này

---

## File map

### Backend
- Modify `src/groups/groups.service.ts` — đổi return type split → `{ session, mode }`, thêm cờ `usedAi`
- Modify `src/groups/groups.service.spec.ts` — case mode ai/keyword + shape
- Modify `test/split.e2e-spec.ts` — assert `{ session, mode }`

### Extension
- Modify `src/shared/apiClient.ts` — `SplitResult` type, `splitGroup` → `req<SplitResult>`
- Modify `src/background/handlers.ts` — GROUP_SPLIT trả `{ session, mode }`
- Modify `src/background/handlers.test.ts` — assert data shape mới
- Modify `src/manager/GroupRow.tsx` — badge AI/Keyword
- Modify `src/manager/GroupRow.test.tsx` — badge tests

### Infra
- Modify `docker-compose.yml` — service `worker` + `INTERNAL_API_KEY` override backend
- Modify `README.md` — cập nhật mục Docker (5 service: thêm worker) + nguồn key nội bộ
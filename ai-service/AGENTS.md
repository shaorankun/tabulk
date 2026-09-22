# AI Service — quy ước riêng (Python/FastAPI)

## Vai trò
Microservice độc lập, chỉ làm 1 việc: nhận danh sách tab (title/url/content snippet),
trả về embedding vector + gợi ý cluster theo chủ đề. Không lưu trữ dữ liệu người dùng lâu dài
(đó là việc của `backend/`), không có logic nghiệp vụ session/group ở đây.

## Stack
- FastAPI, Pydantic cho schema validation
- Nguồn embedding: **self-host `sentence-transformers`** (chốt — không dùng Gemini API)

## Cấu trúc dự kiến
- `main.py` — FastAPI app, mount router
- `routers/embed.py` — endpoint nhận list tab, trả vector
- `services/embedding.py` — gọi model/API embedding thật, tách khỏi router để test được
  độc lập không cần chạy HTTP server
- `services/clustering.py` — logic gom cluster (k-means hoặc tương đương) từ tập vector

## Testing
- pytest cho `services/` (business logic thuần, không cần mock HTTP)
- Test router bằng `TestClient` của FastAPI cho phần contract API

## Lưu ý khi làm việc ở package này
- Không tự ý đổi format response mà không cập nhật `backend/AGENTS.md` và
  `docs/architecture.md` — 2 bên giao tiếp qua contract, lệch schema sẽ gãy phía backend.
- Luồng giao tiếp với backend:
  1. Đọc job từ Redis queue bằng **`redis-py`** (không cần BullMQ Python package)
  2. Embed xong → gọi `POST /internal/vectors/{jobId}` về backend (REST callback)
  3. Backend tự lưu vector — AI service không lưu DB trực tiếp

## Auth giữa ai-service ↔ backend
- Mọi request tới `/internal/*` phải kèm header **`x-internal-key: <INTERNAL_API_KEY>`**
  (đọc từ env). Thiếu/sai key → 403.
- `INTERNAL_API_KEY` phải khớp với giá trị đặt ở backend (`.env` / môi trường deploy).
# AI Service — quy ước riêng (Python/FastAPI)

## Vai trò
Microservice độc lập, chỉ làm 1 việc: nhận danh sách tab (title/url/content snippet),
trả về embedding vector + gợi ý cluster theo chủ đề. Không lưu trữ dữ liệu người dùng lâu dài
(đó là việc của `backend/`), không có logic nghiệp vụ session/group ở đây.

## Stack
- FastAPI, Pydantic cho schema validation
- Nguồn embedding: **self-host `sentence-transformers`** (chốt — không dùng Gemini API)

## Cấu trúc đã có
- `main.py` — FastAPI app (uvicorn), mount router, expose `/health`
- `config.py` — pydantic-settings đọc `.env`
- `routers/embed.py` — `POST /embed` `{text}` → `{vector: list[float]}` (384 dim), DI `get_embedding_service`
- `services/embedding.py` — `EmbeddingService.encode(text) -> list[float]`; swap point để thay model riêng
  (class duy nhất, model tải lazy lần gọi đầu ~26s). Test dùng FakeEmbedding override DI.
- `worker.py` — CLI consumer: BLPOP `bull:embed-jobs:wait` → HGETALL `bull:embed-jobs:<id>` → embed
  `title + " " + url` → `POST {BACKEND_URL}/internal/vectors/{tabId}` (x-internal-key) → DEL hash.
  Retry qua key `ai-service:retry:<queue>:<jobId>` (tối đa `WORKER_RETRY_MAX`, mặc định 3) →
  quá số lần thì LPUSH `bull:embed-jobs:failed`. Chạy giới hạn: `worker.py --max-jobs N`.
- `services/clustering.py` — **chưa làm** (defer, YAGNI — chưa có consumer cho nó)

## Testing
- pytest cho `services/` + `worker.parse_job`/`build_text` (business logic, mock model) — chạy:
  `.\.venv\Scripts\python.exe -m pytest -q` (hiện 11 passed)
- `tests/integration_smoke.py` — smoke E2E thật (cần backend+Redis+model cache):
  tạo tab → worker → verify search trả tab. Không phải pytest, chạy tay: `python tests/integration_smoke.py`
- Venv local: `ai-service\.venv` (Python 3.14). Model cache: `C:\Users\PC\.cache\huggingface`.

## Lưu ý khi làm việc ở package này
- Không tự ý đổi format response mà không cập nhật `backend/AGENTS.md` và
  `docs/architecture.md` — 2 bên giao tiếp qua contract, lệch schema sẽ gãy phía backend.
- Luồng giao tiếp với backend:
  1. `worker.py` đọc job từ Redis queue bằng **`redis-py`** (không cần BullMQ Python package)
     — layout BullMQ raw: `bull:<queue>:wait` = LIST jobId; `bull:<queue>:<id>` = HASH
     `{name: "embed", data: JSON {tabId,title,url}, opts, timestamp}`
  2. Embed xong → gọi `POST /internal/vectors/{tabId}` về backend (REST callback)
  3. Backend tự lưu vector — AI service không lưu DB trực tiếp

## Auth giữa ai-service ↔ backend
- Mọi request tới `/internal/*` phải kèm header **`x-internal-key: <INTERNAL_API_KEY>`**
  (đọc từ env). Thiếu/sai key → 403.
- `INTERNAL_API_KEY` phải khớp với giá trị đặt ở backend (`.env` / môi trường deploy).
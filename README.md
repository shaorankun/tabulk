# Tabulk

Tabulk is a Chrome extension for intelligent tab and group management, powered by AI.

## Architecture

The project follows a polyglot microservices architecture with three distinct components:

- **Extension (TypeScript)**: A Chrome Extension using **Vite** + **CRXjs** for build and hot-reload during development. It handles user interaction via a **Popup** and a comprehensive **Manager UI** (React).
- **Backend (NestJS)**: A **NestJS** application serving as the central hub. It manages user authentication, sessions, and groups. It communicates with the AI Service to fetch embeddings and clustering suggestions.
- **AI Service (Python)**: A **FastAPI** application responsible for machine learning tasks. It generates embeddings for tabs and suggests relevant groups using AI models.

## Project Structure

The monorepo is organized into three main directories:

```
.
├── extension/         # Chrome Extension (TypeScript, Vite + CRXjs, Manifest V3)
├── backend/           # NestJS Application (Node.js, Prisma, BullMQ)
├── ai-service/        # FastAPI Application (Python, sentence-transformers)
├── docker-compose.yml # Orchestration for Postgres, Redis, Backend, AI Service, Worker
├── AGENTS.md          # AI Agent Configuration Guide
└── docs/             # Documentation
    └── architecture.md
```

## Prerequisites

- **Node.js** (v20 or higher)
- **Python** (v3.10 or higher) + `venv`
- **Docker** (recommended, for Postgres and Redis)
- **npm**

## Getting Started

### 1. Start Postgres + Redis

```bash
docker compose up -d db redis
```

### 2. Backend

```bash
cd backend
npm install

# Tạo .env từ mẫu (chỉnh JWT_SECRET nếu cần)
cp .env.example .env

# Chạy migration tạo schema DB
npx prisma migrate deploy
npx prisma generate

# Development (watch mode) — chạy ở http://localhost:3000
npm run start:dev
```

### 3. AI Service

```bash
cd ai-service
python -m venv .venv

# Windows: .venv\Scripts\activate
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt

# Tạo .env từ mẫu
cp .env.example .env

# Development — chạy ở http://localhost:8000
# Lần đầu tiên sẽ tự tải model embedding (~26s), cache tại ~/.cache/huggingface
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

**Yêu cầu quan trọng:** `INTERNAL_API_KEY` trong `ai-service/.env` và `backend/.env` **phải giống nhau** — ai-service gọi `POST /internal/*` về backend kèm header `x-internal-key`.

> Lưu ý: phần "đồng bộ `.env` ở trên" chỉ áp dụng khi chạy tay (ngoài docker compose). Dưới `docker compose`, `INTERNAL_API_KEY` của backend và worker được compose inject từ biến môi trường root (`${INTERNAL_API_KEY:-...}`), nên khai báo trong `backend/.env` sẽ bị ghi đè (no-op) — set `INTERNAL_API_KEY` trong file `.env` ở thư mục root để cả hai khớp.

### 4. Extension

```bash
cd extension
npm install

# Development (Vite + CRXjs hot-reload)
npm run dev
```

- Mở `chrome://extensions`
- Bật **Developer mode**
- Click **Load unpacked**
- Chọn thư mục `extension/dist` (CRXjs viết manifest + code đã build vào đây khi chạy)
- _Lưu ý:_ không load thư mục `extension/` — đó là source TS chưa được build

> Icon extension (16/48/128) đã có sẵn trong `extension/public/icons/`, không cần chạy thêm script.

## Docker

Chạy toàn bộ stack infra + 3 service (không gồm extension — nó chạy trong Chrome):

```bash
docker compose up --build
```

| Service      | Port     |                                 |
|--------------|----------|---------------------------------|
| Postgres     | `5432`   | pgvector/pgvector:pg16          |
| Redis        | `6379`   | redis:7-alpine                  |
| Backend      | `3000`   | NestJS                          |
| AI Service   | `8000`   | FastAPI                         |
| Worker       | —        | AI worker (consume embed queue) |

> Worker không expose port — chạy ngầm consume queue embed. `INTERNAL_API_KEY` mặc định từ `${INTERNAL_API_KEY:-...}`; set env var này (root compose) để override. Dev tay (chạy ngoài compose) phải đảm bảo `backend/.env` và `ai-service/.env` có cùng `INTERNAL_API_KEY`.

## Testing

```bash
# Backend — unit + e2e
cd backend
npm run test          # unit (Vitest)
npm run test:e2e      # e2e API (Vitest + supertest)
npm run lint          # oxlint

# AI Service — pytest
cd ai-service
python -m pytest -q

# Extension — jest unit + Playwright E2E
cd extension
npm run test          # jest
npx playwright test    # E2E (cần backend + Redis chạy)
npm run build          # build dist
```

## API Docs

Backend tự sinh OpenAPI spec — truy cập `http://localhost:3000/docs` (Swagger UI).

## License

MIT
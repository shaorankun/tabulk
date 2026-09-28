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

# Create .env from the template (edit JWT_SECRET if needed)
cp .env.example .env

# Run the migration to create the DB schema
npx prisma migrate deploy
npx prisma generate

# Development (watch mode) — runs at http://localhost:3000
npm run start:dev
```

### 3. AI Service

```bash
cd ai-service
python -m venv .venv

# Windows: .venv\Scripts\activate
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt

# Create .env from the template
cp .env.example .env

# Development — runs at http://localhost:8000
# The first run downloads the embedding model automatically (~26s), cached at ~/.cache/huggingface
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

**Important requirement:** `INTERNAL_API_KEY` in `ai-service/.env` and `backend/.env` **must be identical** — the ai-service calls `POST /internal/*` on the backend with the header `x-internal-key`.

> Note: the "`.env` syncing above" only applies when running by hand (outside docker compose). Under `docker compose`, the backend's and worker's `INTERNAL_API_KEY` are injected by compose from the root environment variable (`${INTERNAL_API_KEY:-...}`), so declaring it in `backend/.env` gets overwritten (a no-op) — set `INTERNAL_API_KEY` in the `.env` file at the root directory so both match.

### 4. Extension

```bash
cd extension
npm install

# Development (Vite + CRXjs hot-reload)
npm run dev
```

- Open `chrome://extensions`
- Turn on **Developer mode**
- Click **Load unpacked**
- Select the `extension/dist` directory (CRXjs writes the manifest + the built code there when running)
- _Note:_ do not load the `extension/` directory — that is the unbuilt TS source

> The extension icons (16/48/128) already exist in `extension/public/icons/`, no extra script needed.

## Docker

Runs the whole infra stack + 3 services (the extension is not included — it runs in Chrome):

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

> The worker exposes no port — it runs in the background consuming the embed queue. `INTERNAL_API_KEY` defaults from `${INTERNAL_API_KEY:-...}`; set this env var (root compose) to override. Manual dev (running outside compose) must make sure `backend/.env` and `ai-service/.env` have the same `INTERNAL_API_KEY`.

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
npx playwright test    # E2E (needs backend + Redis running)
npm run build          # build dist
```

## API Docs

The backend generates its own OpenAPI spec — visit `http://localhost:3000/docs` (Swagger UI).

## License

MIT
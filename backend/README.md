# Tabulk Backend

NestJS application — central hub of the Tabulk system: user auth, sessions, groups, tab sync, and AI-powered embeddings/clustering via the AI service.

## Stack

- **NestJS** + TypeScript
- **Postgres + pgvector** (extension-enabled) via **Prisma** ORM
- **Bull + Redis** for async embedding jobs
- **JWT + Passport.js** auth
- **@nestjs/swagger** for auto API docs

## Project setup

```bash
npm install
npx prisma generate
```

## Configuration

```bash
cp .env.example .env
```

Key vars (see `.env.example`):

| Var                | Purpose                                        |
|--------------------|------------------------------------------------|
| `DATABASE_URL`     | Postgres URL (matches docker-compose)          |
| `REDIS_URL`        | Redis URL                                      |
| `JWT_SECRET`       | JWT signing secret (≥32 chars in prod)         |
| `AI_SERVICE_URL`   | `http://localhost:8000` when running locally   |
| `INTERNAL_API_KEY` | Internal key — must match `ai-service/.env`    |
| `PORT`             | `3000`                                         |

## Database

```bash
npx prisma migrate deploy   # apply migrations
npx prisma generate         # regen client after schema change
```

Postgres/Redis must be running first — from the repo root: `docker compose up -d db redis`.

## Compile and run

```bash
# development
npm run start:dev       # watch mode (local dev)

# production
npm run build           # → dist/
npm run start:prod      # node dist/main
```

## Module structure (by domain)

- `auth/` — registration, login, JWT guard
- `sessions/` — session CRUD (large tab groups)
- `groups/` — CRUD for the small groups inside a session, plus AI/keyword split (`POST /groups/:id/split`)
- `tabs/` — tab CRUD (delete, move between groups)
- `sync/` — session sync across multiple devices (`POST /sessions/:id/sync`)
- `search/` — cross-session search (`GET /search`, `GET /sessions/:id/search`)
- `operations/` — undo/redo log: `DELETE /tabs/:id` and the delete/split actions log an `OperationLog` row; `GET /operations` + `POST /operations/:id/undo`
- `savings/` — RAM savings event ingestion and daily/domain summary (`POST /savings/events`, `GET /savings/summary`)
- `ai-client/` — receives the REST callback from the AI service after embedding, stores the vector in pgvector
- `backfill/` — one-off CLI (`backfill.cli.ts`) to enqueue embeddings for tabs that are still missing one

## Run tests

```bash
# unit tests (Vitest)
npm run test

# e2e API tests (Vitest + supertest)
npm run test:e2e

# lint
npm run lint            # oxlint
```

## Talking to the AI service

1. The backend pushes a job into the Redis queue (Bull)
2. The AI service (Python, `redis-py`) consumes it, embeds title+url
3. Once embedding is done → it calls `POST /internal/vectors/{tabId}` back to the backend with the header **`x-internal-key`**
4. The backend stores the vector in pgvector

> `/internal/*` does not use the user JWT — it uses `InternalKeyGuard`; missing/wrong key → `403`.

## API Docs

The OpenAPI spec is generated automatically at `http://localhost:3000/api` (Swagger UI); `http://localhost:3000/api-json` serves the raw document.

## License

MIT
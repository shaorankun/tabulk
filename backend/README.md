# Tabulk Backend

NestJS application — central hub of the Tabulk system: user auth, sessions, groups, tab sync, and AI-powered embeddings/clustering via the AI service.

## Stack

- **NestJS** + TypeScript
- **Postgres + pgvector** (extension-enabled) via **Prisma** ORM
- **BullMQ + Redis** for async embedding jobs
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
| `DATABASE_URL`     | Postgres URL (khớp docker-compose)             |
| `REDIS_URL`        | Redis URL                                      |
| `JWT_SECRET`       | JWT signing secret (≥32 chars in prod)        |
| `AI_SERVICE_URL`   | `http://localhost:8000` khi chạy local         |
| `INTERNAL_API_KEY` | Key nội bộ — phải khớp `ai-service/.env`       |
| `PORT`             | `3000`                                         |

## Database

```bash
npx prisma migrate deploy   # apply migrations
npx prisma generate         # regen client after schema change
```

Postgres/Redis phải chạy trước — từ repo root: `docker compose up -d db redis`.

## Compile and run

```bash
# development
npm run start:dev       # watch mode (local dev)

# production
npm run build           # → dist/
npm run start:prod      # node dist/main
```

## Module structure (theo domain)

- `auth/` — đăng ký, đăng nhập, JWT guard
- `sessions/` — CRUD session (nhóm tab lớn)
- `groups/` — CRUD group nhỏ trong session
- `sync/` — đồng bộ session giữa nhiều thiết bị (`POST /sessions/:id/sync`)
- `ai-client/` — nhận REST callback từ AI service sau khi embed, lưu vector vào pgvector

## Run tests

```bash
# unit tests (Vitest)
npm run test

# e2e API tests (Vitest + supertest)
npm run test:e2e

# lint
npm run lint            # oxlint
```

## Giao tiếp với AI service

1. Backend push job vào Redis queue (BullMQ)
2. AI service (Python, `redis-py`) consume, embed title+url
3. Embed xong → gọi `POST /internal/vectors/{tabId}` về backend kèm header **`x-internal-key`**
4. Backend lưu vector vào pgvector

> `/internal/*` không dùng JWT user — dùng `InternalKeyGuard`, thiếu/sai key → `403`.

## API Docs

OpenAPI spec tự sinh tại `http://localhost:3000/docs` (Swagger UI).

## License

MIT
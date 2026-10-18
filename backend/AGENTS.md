# Backend — package-specific conventions (NestJS)

## Stack
- NestJS + TypeScript
- DB: Postgres (pgvector extension already enabled) via Supabase
- ORM: **Prisma** (decided — see the reasoning in docs/architecture.md)
- Queue: **BullMQ + Redis** (Kafka is not used — with only 1 consumer BullMQ is enough)
- Auth: JWT + Passport.js

## Module structure by domain (not by layer)
- `auth/` — registration, login, JWT guard
- `sessions/` — session CRUD (large tab groups)
- `groups/` — CRUD for the small groups inside a session, grouped by domain or custom, plus `POST /groups/:id/split` (AI, or keyword fallback)
- `tabs/` — tab CRUD: create, `PATCH /tabs/:id` (move), `DELETE /tabs/:id` (optional `?source=cleanup`)
- `sync/` — session sync across multiple devices
- `search/` — cross-session search (`GET /search`, `GET /sessions/:id/search`), pgvector + keyword fallback
- `operations/` — the undo/redo log (`OperationLog`): destructive delete/split actions log a row; `GET /operations`, `POST /operations/:id/undo`
- `ai-client/` — receives the REST callback from the AI service once embedding is done, stores the vector in pgvector.
  Expose the internal endpoint `POST /internal/vectors/:tabId`. Never import Python code.
- `backfill/` — one-off CLI (`backfill.cli.ts` / `backfill.service.ts`) to enqueue embeddings for tabs still missing one

Spring Boot equivalent: each module here is like a domain package (`@Module` ~ package,
`@Injectable()` ~ `@Service`, `@Controller()` ~ `@RestController`).

## Conventions
- **All code, comments and test names are English.** Verify with
  `node scripts/check-english.mjs` from the repo root (or `node ../scripts/check-english.mjs`
  from this directory — the path depends on the cwd, the script does not).

## Testing
- Unit tests: **Vitest** (config `vitest.config.ts`, `*.spec.ts` files under `src/`),
  mocking repository/service via the `@nestjs/testing` `TestingModule`
- API E2E tests: **Vitest** (`vitest.config.e2e.ts`) + `supertest` + `@nestjs/testing`
  (same style as `@SpringBootTest` + `MockMvc` on the Java side) — run `npm run test:e2e`
- Concurrency load test: **k6** — simulate ~1000 req/s against the queue endpoint to
  validate BullMQ + Redis throughput. Already run; see `docs/benchmarks.md`.
- Benchmark results (p95 latency, throughput, pgvector query time) are recorded in
  `docs/benchmarks.md` — used as concrete numbers for a CV.

## API docs
- Use `@nestjs/swagger` to generate the OpenAPI doc from the decorators — mandatory, because the extension
  and the backend are 2 separate codebases and need an explicit contract.

## Talking to ai-service
Flow: **Backend pushes job → Redis → Python reads Redis (`redis-py`) → embed → REST callback back to the backend**

1. The backend uses BullMQ to push a job (`name: 'embed'`, queue `embed-jobs`, data `{tabId, title, url}`) into Redis
2. The AI service (Python, `redis-py`) consumes the job — it does not need to understand the BullMQ protocol
3. Once embedding is done, the AI service calls `POST /internal/vectors/{tabId}` to return the vector to the backend
4. The backend receives the callback and stores the vector in pgvector

### Internal auth (/internal/*)
- `/internal/*` **does not use the user JWT** — it uses `InternalKeyGuard`:
  the `x-internal-key` header is mandatory and must match `INTERNAL_API_KEY` (env); wrong → 403.
- The AI service must send this header on every callback to the backend.

### NestJS pitfall already hit
- **A controller method must NOT share its name with an instance field** (DI service). E.g.
  `private readonly sync: SyncService` + method `sync()` → the Nest route returns
  `TypeError: callback.apply is not a function` (the instance field shadows the prototype method).
  Give them different names (method `syncTabs` / property `sync`).
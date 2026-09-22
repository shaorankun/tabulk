# Backend — quy ước riêng (NestJS)

## Stack
- NestJS + TypeScript
- DB: Postgres (pgvector extension bật sẵn) qua Supabase
- ORM: **Prisma** (chốt — xem lý do ở docs/architecture.md)
- Queue: **BullMQ + Redis** (không dùng Kafka — chỉ có 1 consumer nên BullMQ đủ)
- Auth: JWT + Passport.js

## Cấu trúc module theo domain (không theo layer)
- `auth/` — đăng ký, đăng nhập, JWT guard
- `sessions/` — CRUD session (nhóm tab lớn)
- `groups/` — CRUD group nhỏ trong session, gom theo domain hoặc custom
- `sync/` — đồng bộ session giữa nhiều thiết bị
- `ai-client/` — nhận REST callback từ AI service sau khi embed xong, lưu vector vào pgvector.
  Expose endpoint nội bộ `POST /internal/vectors/:jobId`. Không import code Python.

Tương đương Spring Boot: mỗi module ở đây giống 1 package domain (`@Module` ~ package,
`@Injectable()` ~ `@Service`, `@Controller()` ~ `@RestController`).

## Testing
- Unit test: **Vitest** (config `vitest.config.ts`, file `*.spec.ts` trong `src/`),
  mock repository/service qua `@nestjs/testing` `TestingModule`
- E2E test API: **Vitest** (`vitest.config.e2e.ts`) + `supertest` + `@nestjs/testing`
  (giống style `@SpringBootTest` + `MockMvc` bên Java) — chạy `npm run test:e2e`
- Load test concurrency: **k6** — simulate ~1000 req/s vào queue endpoint để
  validate throughput BullMQ + Redis. Chạy khi feature embed hoàn chỉnh.
- Kết quả benchmark (p95 latency, throughput, pgvector query time) ghi vào
  `docs/benchmarks.md` — dùng làm số liệu cụ thể cho CV.

## API docs
- Dùng `@nestjs/swagger` để tự sinh OpenAPI doc từ decorator — bắt buộc có, vì extension
  và backend là 2 codebase tách biệt, cần contract rõ ràng.

## Giao tiếp với ai-service
Luồng: **Backend push job → Redis → Python đọc Redis (`redis-py`) → embed → REST callback về backend**

1. Backend dùng BullMQ push job `{jobId, tabs[]}` vào Redis queue
2. AI service (Python, `redis-py`) consume job — không cần hiểu BullMQ protocol
3. Embed xong, AI service gọi `POST /internal/vectors/{jobId}` trả vector về backend
4. Backend nhận callback, lưu vector vào pgvector

### Auth nội bộ (/internal/*)
- `/internal/*` **không dùng JWT user** — dùng `InternalKeyGuard`:
  bắt buộc header `x-internal-key` trùng `INTERNAL_API_KEY` (env), sai → 403.
- AI service phải gửi header này trong mọi callback về backend.

### Pitfall NestJS đã gặp
- **Controller method KHÔNG được trùng tên instance field** (DI service). VD
  `private readonly sync: SyncService` + method `sync()` → Nest route trả về
  `TypeError: callback.apply is not a function` (instance field shadow prototype method).
  Đặt tên khác nhau (`syncTabs` method / `sync` property).
# Tab Manager — System Design Spec

**Ngày:** 2026-09-21  
**Trạng thái:** Đã approved qua brainstorming session

---

## Mục tiêu

Portfolio project: Chrome Extension quản lý tab thông minh, giải quyết 2 vấn đề thực tế:
1. **Khôi phục tab/session** khi vô tình tắt trình duyệt mà chưa save — user có thể snapshot bất kỳ lúc nào, restore lại bất kỳ khi nào.
2. **Phân nhóm tab thông minh** theo chủ đề bằng AI, không phải thủ công.

Mục tiêu kèm: showcase polyglot microservices trên CV với số liệu benchmark cụ thể.

---

## Hệ thống con (3 sub-projects độc lập)

| Sub-project | Tech | Phụ thuộc |
|-------------|------|-----------|
| **Backend** | NestJS, Prisma, BullMQ, Redis | Postgres/Supabase, Redis |
| **AI Service** | Python, FastAPI, sentence-transformers | Redis, gọi callback về Backend |
| **Extension** | TypeScript, React, Vite, Manifest V3 | Backend REST API |

Build theo thứ tự: **Backend → AI Service → Extension** (extension phụ thuộc backend API).

---

## Backend

### Stack đã chốt
- NestJS + TypeScript
- Prisma ORM (Postgres/Supabase + pgvector)
- BullMQ + Redis (async queue, không dùng Kafka)
- JWT + Passport.js
- `@nestjs/swagger` (OpenAPI doc tự sinh)

### Module structure (domain-based)
```
backend/
├── src/
│   ├── auth/          # đăng ký, đăng nhập, JWT guard
│   ├── sessions/      # CRUD session (nhóm tab lớn)
│   ├── groups/        # CRUD group nhỏ trong session
│   ├── sync/          # đồng bộ session giữa thiết bị
│   ├── ai-client/     # push job vào queue + nhận REST callback
│   └── prisma/        # PrismaService (shared)
├── prisma/
│   └── schema.prisma
└── test/
```

### Data model (Prisma schema — chính xác)
```prisma
model User {
  id        String    @id @default(cuid())
  email     String    @unique
  password  String
  sessions  Session[]
  createdAt DateTime  @default(now())
}

model Session {
  id        String   @id @default(cuid())
  name      String
  userId    String
  user      User     @relation(fields: [userId], references: [id])
  groups    Group[]
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}

model Group {
  id        String   @id @default(cuid())
  name      String
  sessionId String
  session   Session  @relation(fields: [sessionId], references: [id])
  tabs      Tab[]
  createdAt DateTime @default(now())
}

model Tab {
  id        String                 @id @default(cuid())
  title     String
  url       String
  groupId   String
  group     Group                  @relation(fields: [groupId], references: [id])
  embedding Unsupported("vector(384)")?  // sentence-transformers all-MiniLM-L6-v2 = 384 dims
  createdAt DateTime               @default(now())
}
```

### Async queue flow
1. POST `/sessions/:id/tabs` → backend lưu tab → push job `{jobId: tab.id, tabs: [{title, url}]}` vào BullMQ queue `embed-jobs`
2. AI service consume job từ Redis bằng `redis-py`
3. AI service embed xong → `POST /internal/vectors/{jobId}` với body `{vector: float[]}`
4. Backend nhận callback → `prisma.tab.update({ embedding: vector })`

### API contract (endpoints cần có)

**Auth:**
- `POST /auth/register` — `{email, password}` → `{accessToken}`
- `POST /auth/login` — `{email, password}` → `{accessToken}`

**Sessions:**
- `GET /sessions` — list sessions của user (JWT required)
- `POST /sessions` — `{name}` → Session
- `GET /sessions/:id` — Session với groups + tabs
- `DELETE /sessions/:id`

**Groups:**
- `POST /sessions/:sessionId/groups` — `{name}` → Group
- `PUT /groups/:id` — `{name}`
- `DELETE /groups/:id`

**Tabs:**
- `POST /groups/:groupId/tabs` — `{title, url}` → Tab + push embed job
- `DELETE /tabs/:id`

**AI Client (internal):**
- `POST /internal/vectors/:jobId` — `{vector: number[]}` → 200

**Sync (manual):**
- `POST /sessions/:id/sync` — body: `{tabs: [{title, url}]}` (danh sách tabs hiện tại của browser window) → overwrite tabs trong session, push embed jobs cho tabs mới
- **Không auto sync** — user chủ động bấm "Sync" khi đang trong context của session đó
- Flow: Extension bắt current window tabs → gọi endpoint này → backend overwrite → user có thể restore bất kỳ lúc

**Restore:**
- `GET /sessions/:id` đã có — extension đọc tab list rồi `chrome.tabs.create()` từng tab

**Vector Search:**
- `GET /sessions/:id/search?q=text` — embed query → pgvector cosine search → trả tabs gần nhất

### Testing
- Unit: Jest + `@nestjs/testing`
- E2E: supertest
- Load: k6 (~1000 req/s vào queue endpoint)
- Benchmark kết quả → `docs/benchmarks.md`

---

## AI Service

### Stack đã chốt
- FastAPI + Pydantic
- `sentence-transformers` model: `all-MiniLM-L6-v2` (384 dims, nhẹ, phù hợp self-host)
- `redis-py` để consume job từ BullMQ queue (đọc raw Redis list, không cần BullMQ Python package)

### File structure
```
ai-service/
├── main.py              # FastAPI app
├── worker.py            # Redis consumer loop (chạy song song với FastAPI)
├── routers/
│   └── health.py        # GET /health
├── services/
│   ├── embedding.py     # load model, encode(texts) → vector[]
│   └── clustering.py    # k-means từ tập vector → gợi ý group
└── tests/
```

### Worker flow (redis-py)
```python
# Pseudo-code — chi tiết trong implementation plan
while True:
    job = redis.blpop("bull:embed-jobs:wait")
    tabs = parse(job)
    vectors = embedding_service.encode([t.title + " " + t.url for t in tabs])
    requests.post(f"{BACKEND_URL}/internal/vectors/{job_id}", json={"vector": vectors[0]})
```

### Testing
- pytest cho `services/`
- `TestClient` cho FastAPI routes
- Benchmark embedding throughput → `docs/benchmarks.md`

---

## Extension

### Stack đã chốt
- TypeScript, Manifest V3, Vite + CRXjs
- React (Manager UI)
- `chrome.*` API chỉ gọi qua service layer

### Structure
```
extension/
├── background/     # service worker: chrome.tabs, chrome.tabGroups, chrome.storage
├── popup/          # UI popup nhỏ
├── manager/        # React app (trang quản lý)
└── shared/         # types dùng chung (phải khớp với backend DTO)
```

### Testing
- Jest + `jest-chrome` (mock chrome.*)
- Playwright E2E (launch Chrome + `--load-extension`)

---

## Benchmark targets (CV goals)

| Metric | Target | Tool |
|--------|--------|------|
| Queue throughput | ≥ 500 req/s | k6 |
| p95 push-job latency | ≤ 50ms | k6 |
| pgvector search (HNSW, 10k rows) | ≤ 10ms | EXPLAIN ANALYZE |
| Embedding throughput | ≥ 30 tabs/sec | Python benchmark |

---

## Deploy (định hướng)
- Backend + AI: Railway/Render/Fly.io (free tier)
- DB: Supabase Postgres (free tier, pgvector built-in)
- Extension: Chrome Web Store (Unlisted trước khi public)

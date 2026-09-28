# Tab Manager — System Design Spec

**Date:** 2026-09-21  
**Status:** Approved via a brainstorming session

---

## Goals

Portfolio project: a Chrome Extension that manages tabs intelligently, solving 2 practical problems:
1. **Restoring tabs/sessions** after accidentally closing the browser without saving — the user can snapshot at any moment and restore at any moment.
2. **Smart tab grouping** by topic using AI, instead of doing it by hand.

Secondary goal: showcase polyglot microservices on a CV with concrete benchmark numbers.

---

## Sub-systems (3 independent sub-projects)

| Sub-project | Tech | Depends on |
|-------------|------|-----------|
| **Backend** | NestJS, Prisma, BullMQ, Redis | Postgres/Supabase, Redis |
| **AI Service** | Python, FastAPI, sentence-transformers | Redis, callback into the Backend |
| **Extension** | TypeScript, React, Vite, Manifest V3 | The Backend REST API |

Build order: **Backend → AI Service → Extension** (the extension depends on the backend API).

---

## Backend

### Decided stack
- NestJS + TypeScript
- Prisma ORM (Postgres/Supabase + pgvector)
- BullMQ + Redis (async queue, Kafka is not used)
- JWT + Passport.js
- `@nestjs/swagger` (auto-generated OpenAPI docs)

### Module structure (domain-based)
```
backend/
├── src/
│   ├── auth/          # registration, login, JWT guard
│   ├── sessions/      # session CRUD (the large group of tabs)
│   ├── groups/        # CRUD for the small groups inside a session
│   ├── sync/          # synchronise sessions between devices
│   ├── ai-client/     # push jobs onto the queue + receive REST callbacks
│   └── prisma/        # PrismaService (shared)
├── prisma/
│   └── schema.prisma
└── test/
```

### Data model (Prisma schema — exact)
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
1. POST `/sessions/:id/tabs` → the backend stores the tab → pushes the job `{jobId: tab.id, tabs: [{title, url}]}` onto the BullMQ queue `embed-jobs`
2. The AI service consumes the job from Redis using `redis-py`
3. The AI service finishes embedding → `POST /internal/vectors/{jobId}` with the body `{vector: float[]}`
4. The backend receives the callback → `prisma.tab.update({ embedding: vector })`

### API contract (the endpoints that are needed)

**Auth:**
- `POST /auth/register` — `{email, password}` → `{accessToken}`
- `POST /auth/login` — `{email, password}` → `{accessToken}`

**Sessions:**
- `GET /sessions` — list the user's sessions (JWT required)
- `POST /sessions` — `{name}` → Session
- `GET /sessions/:id` — Session with groups + tabs
- `DELETE /sessions/:id`

**Groups:**
- `POST /sessions/:sessionId/groups` — `{name}` → Group
- `PUT /groups/:id` — `{name}`
- `DELETE /groups/:id`

**Tabs:**
- `POST /groups/:groupId/tabs` — `{title, url}` → Tab + push an embed job
- `DELETE /tabs/:id`

**AI Client (internal):**
- `POST /internal/vectors/:jobId` — `{vector: number[]}` → 200

**Sync (manual):**
- `POST /sessions/:id/sync` — body: `{tabs: [{title, url}]}` (the current list of tabs in the browser window) → overwrite the tabs in the session, push embed jobs for the new tabs
- **No auto sync** — the user deliberately presses "Sync" while in the context of that session
- Flow: the Extension captures the current window's tabs → calls this endpoint → the backend overwrites → the user can restore at any time

**Restore:**
- `GET /sessions/:id` already exists — the extension reads the tab list and then calls `chrome.tabs.create()` for each tab

**Vector Search:**
- `GET /sessions/:id/search?q=text` — embed the query → pgvector cosine search → return the nearest tabs

### Testing
- Unit: Jest + `@nestjs/testing`
- E2E: supertest
- Load: k6 (~1000 req/s into the queue endpoint)
- Benchmark results → `docs/benchmarks.md`

---

## AI Service

### Decided stack
- FastAPI + Pydantic
- `sentence-transformers` model: `all-MiniLM-L6-v2` (384 dims, light, suitable for self-hosting)
- `redis-py` to consume jobs from the BullMQ queue (reads the raw Redis list, no need for the BullMQ Python package)

### File structure
```
ai-service/
├── main.py              # FastAPI app
├── worker.py            # Redis consumer loop (runs alongside FastAPI)
├── routers/
│   └── health.py        # GET /health
├── services/
│   ├── embedding.py     # load the model, encode(texts) → vector[]
│   └── clustering.py    # k-means over a set of vectors → group suggestions
└── tests/
```

### Worker flow (redis-py)
```python
# Pseudo-code — details in the implementation plan
while True:
    job = redis.blpop("bull:embed-jobs:wait")
    tabs = parse(job)
    vectors = embedding_service.encode([t.title + " " + t.url for t in tabs])
    requests.post(f"{BACKEND_URL}/internal/vectors/{job_id}", json={"vector": vectors[0]})
```

### Testing
- pytest for `services/`
- `TestClient` for the FastAPI routes
- Benchmark embedding throughput → `docs/benchmarks.md`

---

## Extension

### Decided stack
- TypeScript, Manifest V3, Vite + CRXjs
- React (Manager UI)
- The `chrome.*` API is only called through the service layer

### Structure
```
extension/
├── background/     # service worker: chrome.tabs, chrome.tabGroups, chrome.storage
├── popup/          # small popup UI
├── manager/        # React app (the management page)
└── shared/         # shared types (must match the backend DTO)
```

### Testing
- Jest + `jest-chrome` (mocks chrome.*)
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

## Deploy (the direction)
- Backend + AI: Railway/Render/Fly.io (free tier)
- DB: Supabase Postgres (free tier, pgvector built-in)
- Extension: Chrome Web Store (Unlisted before going public)

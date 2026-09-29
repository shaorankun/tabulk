# Benchmark Results

Goal: concrete numbers for the CV — "I achieved X", not just "I did Y".

## How to run the benchmarks

### 1. Queue throughput — k6
```bash
k6 run tests/load/queue-throughput.js
```
Metrics to record: `http_req_duration p(95)`, `http_reqs` (req/s), error rate.

### 2. Async vs Sync response time — k6
```bash
k6 run tests/load/async-vs-sync.js
```
Compare: the endpoint that returns 202 (async) vs an endpoint that waits for the embedding to finish (if a sync version exists as a baseline).

### 3. pgvector query — EXPLAIN ANALYZE
```sql
EXPLAIN ANALYZE
SELECT id, title, embedding <=> '[...]' AS distance
FROM tabs
ORDER BY distance
LIMIT 10;
```
Run before and after creating the HNSW index. Record the `Execution Time` of both.

### 4. Embedding throughput — Python
```bash
cd ai-service && python benchmarks/embedding_speed.py
```

---

## Results (measured 2026-09-22, Windows dev machine, Postgres+Redis via Docker)

### Queue (BullMQ + Redis) — k6 load test
Script: `backend/test/load/queue-throughput.js` — `POST /groups/:id/tabs` (JWT auth + ownership check + insert tab + push embed job).
Stage: ramp 0→100 (10s) → 100→1000 (30s) → 0 (10s), sleep 10ms.
- **Total requests**: 72,799, peak **1455.8 req/s** (target 1000 req/s)
- **p95 latency (push job)**: **587.8 ms** — **exceeds the threshold**, target <200ms (honestly: the bottleneck is the DB insert + ownership query, not the queue)
- **avg latency**: 293 ms (min 4ms, med 283ms, max 846ms)
- **Error rate**: 0.00% (72,799/72,799 returned 201)

> Note: the number is high because the VU=1000 is "real" — each request is one Postgres insert plus a queued job. This is an honest figure that comes with a threshold failure; improving p95 requires optimizing the insert (batch) or removing the ownership query.

### pgvector Search — EXPLAIN ANALYZE
Scale: **10,000 tabs with 384-dim embeddings** (150 tables plus isolated NULL-embedding rows). Query once, warm case:
```sql
SELECT id, (embedding <=> '<vector>'::vector) AS dist FROM "Tab"
WHERE embedding IS NOT NULL ORDER BY dist ASC LIMIT 10;
```
- **No index (seq scan + sort)**: **7.79 ms**
- **HNSW index** (`vector_cosine_ops`, m=16, ef_construction=64): **0.09 ms**
- **Improvement**: **~85x** (≈98.8% query time reduction)

| Plan | Execution Time |
|---|---|
| Seq Scan 10,017 rows → Sort | 7.785 ms |
| Index Scan `Tab_embedding_hnsw_idx` | 0.091 ms |

### Embedding (sentence-transformers) — really measured 2026-09-22
Model `all-MiniLM-L6-v2`, Python 3.14 venv, CPU.
- **Output dim**: **384** ✓ (matches the backend's `vector(384)` — a model mismatch will throw)
- **Model load time (first time, must download ~90MB from the HF Hub)**: **26.5s**; later runs hit the cache and are faster
- **Pure encode (250 encodes, batch 1, no network)**: **153.8 tabs/sec** — meets the target of ≥30 tabs/s
- **End-to-end worker → backend callback (200 real jobs, run `worker.py --max-jobs 200`)**:
  **avg 73.9ms/embed, 13.5 tabs/sec**, 0 fail (model load amortizes when the batch is large enough)
  → the bottleneck is the backend HTTP callback (1 POST + 1 pgvector UPDATE per job), not the encode.

> Improvements if needed: (1) keep one HTTP session (keep-alive) instead of creating a new request per job; (2) more concurrent worker processes; (3) batch encode if the contract changes to many texts per request.
> Smoke E2E: `python tests/integration_smoke.py` (needs backend+Redis+model) — PASS: create tab → worker → embedding stored → search returns the tab.

> **Verified limitation**: vector search = **semantic**, NOT exact string matching — the query "topic 199" may return "topic 101" (distance 0.48) because MiniLM merges numeric tokens. To restore tabs by exact string, use GET session (match by title); vector search is meant for "grouping by topic".

### Extension bundle — cost of the bilingual (vi/en) layer — measured 2026-09-27
The i18n work (commit range `2e70f27` → `1bcc44c`) ships a second copy of every UI
string, so the honest cost question is what that adds to the shipped extension. Measured
by checking out the merge base in a scratch worktree, building both with the same Vite
config, and summing `dist/assets/*.js`:

| | base `2e70f27` | with i18n `1bcc44c` | delta |
|---|---|---|---|
| JS, raw | 186.57 kB | 200.17 kB | **+13.60 kB (+7.29%)** |
| JS, gzip | 59.92 kB | 63.80 kB | **+3.88 kB (+6.48%)** |

- The catalog source (`extension/src/shared/i18n/messages.ts`) is **13.61 kB raw** and
  holds 118 keys. The `i18n/` directory is **19.97 kB** excluding tests, **35.74 kB**
  including them — quote the source figure, not the total.
- **Caveat on attribution**: chunk boundaries moved, so this is not all catalog. The
  build gained a `storage-*.js` chunk and the `styles-*.js` React vendor chunk grew
  139.94 → 152.54 kB, so part of the delta is re-partitioning, not new strings. Treat
  +3.88 kB gzip as the upper bound on the i18n feature's cost.
- Runtime cost is a context read plus an object lookup per label — not measured, because
  the bundle growth is the only number a reader can act on. The language switch itself is
  a storage read + re-render, with no reload and no network call.
- Backend, ai-service and database behaviour are **unchanged** by this work (comments,
  docs, and test names only), so every benchmark above still stands unaltered.

---

## CV format (wording suggestions based on the numbers)

> "Implemented async job queue (BullMQ + Redis) reducing API response time by **X%** (___ms → ___ms) under 1000 concurrent users"

> "Optimized vector similarity search with pgvector HNSW index, achieving **X%** query time reduction (___ms → ___ms) on 10k embeddings"

> "Built a bilingual (vi/en) UI with a typed message catalog that makes a missing translation key a **compile error** rather than a runtime blank, at a cost of **+3.88 kB gzip (+6.5%)** bundle, enforced by a CI guard that fails the build on untranslated content"

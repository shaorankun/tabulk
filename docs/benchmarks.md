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

---

## CV format (wording suggestions based on the numbers)

> "Implemented async job queue (BullMQ + Redis) reducing API response time by **X%** (___ms → ___ms) under 1000 concurrent users"

> "Optimized vector similarity search with pgvector HNSW index, achieving **X%** query time reduction (___ms → ___ms) on 10k embeddings"

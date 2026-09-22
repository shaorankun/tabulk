# Benchmark Results

Mục tiêu: số liệu cụ thể để ghi CV — "tôi đạt được X, không chỉ nói tôi đã làm Y".

## Cách chạy benchmark

### 1. Queue throughput — k6
```bash
k6 run tests/load/queue-throughput.js
```
Metric cần ghi: `http_req_duration p(95)`, `http_reqs` (req/s), error rate.

### 2. Async vs Sync response time — k6
```bash
k6 run tests/load/async-vs-sync.js
```
So sánh: endpoint trả 202 (async) vs endpoint đợi embed xong (nếu có bản sync để baseline).

### 3. pgvector query — EXPLAIN ANALYZE
```sql
EXPLAIN ANALYZE
SELECT id, title, embedding <=> '[...]' AS distance
FROM tabs
ORDER BY distance
LIMIT 10;
```
Chạy trước và sau khi tạo HNSW index. Ghi `Execution Time` của cả 2.

### 4. Embedding throughput — Python
```bash
cd ai-service && python benchmarks/embedding_speed.py
```

---

## Kết quả (đo ngày 2026-09-22, máy Windows dev, Postgres+Redis qua Docker)

### Queue (BullMQ + Redis) — k6 load test
Script: `backend/test/load/queue-throughput.js` — `POST /groups/:id/tabs` (JWT auth + ownership check + insert tab + push embed job).
Stage: ramp 0→100 (10s) → 100→1000 (30s) → 0 (10s), sleep 10ms.
- **Tổng request**: 72,799, peak **1455.8 req/s** (mục tiêu 1000 req/s)
- **p95 latency (push job)**: **587.8 ms** — **vượt threshold** mục tiêu <200ms (thành thật: bottleneck là DB insert + ownership query, không phải queue)
- **avg latency**: 293 ms (min 4ms, med 283ms, max 846ms)
- **Error rate**: 0.00% (72,799/72,799 trả 201)

> Ghi chú: số cao vì VU=1000 "thật" — mỗi request là 1 insert Postgres kèm queued job. Đây là số liệu trung thực có kèm threshold fail; nâng p95 cần tối ưu insert (batch) hoặc gỡ ownership query.

### pgvector Search — EXPLAIN ANALYZE
Scale: **10,000 tabs có embedding 384-dim** (150 bảng plus NULL-embedding rows cách ly). Query 1 lần warm-case:
```sql
SELECT id, (embedding <=> '<vector>'::vector) AS dist FROM "Tab"
WHERE embedding IS NOT NULL ORDER BY dist ASC LIMIT 10;
```
- **Không index (seq scan + sort)**: **7.79 ms**
- **HNSW index** (`vector_cosine_ops`, m=16, ef_construction=64): **0.09 ms**
- **Cải thiện**: **~85x** (≈98.8% giảm thời gian query)

| Plan | Execution Time |
|---|---|
| Seq Scan 10,017 rows → Sort | 7.785 ms |
| Index Scan `Tab_embedding_hnsw_idx` | 0.091 ms |

### Embedding (sentence-transformers) — đo thật 2026-09-22
Model `all-MiniLM-L6-v2`, Python 3.14 venv, CPU, batch encode đơn (single encode/request như worker thật).
- **Output dim**: **384** ✓ (khớp `vector(384)` backend — model mismatch sẽ throw)
- **Model load time (lần đầu, phải tải từ HF Hub ~90MB)**: **26.5s**; lần sau vào cache nhanh hơn
- **Throughput**: **153.8 tabs/sec** (1 CPU) — vượt target ≥30 tabs/sec

> Để tăng throughput khi cần: batch encode (gộp nhiều text 1 lần call model) hoặc dùng GPU.
> Cảnh báo HF cache: máy Windows thiếu symlink (không bật Developer Mode) → HF giảm hiệu năng cache; không ảnh hưởng correctness.

---

## CV format (gợi ý viết dựa trên số liệu)

> "Implemented async job queue (BullMQ + Redis) reducing API response time by **X%** (___ms → ___ms) under 1000 concurrent users"

> "Optimized vector similarity search with pgvector HNSW index, achieving **X%** query time reduction (___ms → ___ms) on 10k embeddings"

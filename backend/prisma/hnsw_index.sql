-- The HNSW index was DROPPED by migration 20260926000000_drop_hnsw_index
-- (search no longer uses it — it always filters the session first via a MATERIALIZED CTE).
-- This is the manual recreate recipe for whenever global KNN is needed (e.g. similar-tabs).
CREATE INDEX IF NOT EXISTS "Tab_embedding_hnsw_idx"
ON "Tab" USING hnsw (embedding vector_cosine_ops)
WITH (m = 16, ef_construction = 64);
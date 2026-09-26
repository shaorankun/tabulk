-- HNSW index đã bị DROP bởi migration 20260926000000_drop_hnsw_index
-- (search không còn dùng — luôn filter session trước qua MATERIALIZED CTE).
-- Đây là recipe recreate thủ công khi nào cần KNN toàn cục (VD: similar-tabs).
CREATE INDEX IF NOT EXISTS "Tab_embedding_hnsw_idx"
ON "Tab" USING hnsw (embedding vector_cosine_ops)
WITH (m = 16, ef_construction = 64);
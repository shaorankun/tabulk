CREATE INDEX IF NOT EXISTS "Tab_embedding_hnsw_idx"
ON "Tab" USING hnsw (embedding vector_cosine_ops)
WITH (m = 16, ef_construction = 64);

-- DropIndex (no query uses HNSW any more — search now filters the session
-- first (MATERIALIZED CTE) so the planner always does a Seq Scan + Sort.
-- The write overhead on every embedding UPDATE is wasted cost; drop it to save disk.
-- If global KNN is ever needed again, recreate it from prisma/hnsw_index.sql.
DROP INDEX IF EXISTS "Tab_embedding_hnsw_idx";
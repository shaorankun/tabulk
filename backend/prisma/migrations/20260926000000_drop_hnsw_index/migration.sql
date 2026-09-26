-- DropIndex (HNSW không còn được query nào dùng — search đã chuyển sang
-- filter session trước (MATERIALIZED CTE) nên planner luôn Seq Scan + Sort.
-- Write overhead mỗi lần UPDATE embedding là phí vô ích; bỏ để tiết kiệm disk.
-- Nếu sau này cần KNN toàn cục, recreate từ prisma/hnsw_index.sql.
DROP INDEX IF EXISTS "Tab_embedding_hnsw_idx";
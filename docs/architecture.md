# Kiến trúc hệ thống

## Sơ đồ

```mermaid
flowchart TB
    subgraph Client["Chrome Extension (TypeScript)"]
        BG[Background Service Worker]
        POPUP[Popup]
        MGR[Manager UI - React + Vite]
    end

    subgraph BE["Backend - NestJS"]
        API[REST API: Auth / Sessions / Groups / Sync]
        DB[(Postgres + pgvector - Supabase)]
    end

    subgraph AI["AI Service - Python / FastAPI"]
        EMB[Embedding + Clustering]
    end

    QUEUE[(Redis Queue - BullMQ)]

    POPUP -->|chrome.runtime message| BG
    MGR -->|REST + JWT| API
    BG -->|REST + JWT| API
    API -->|persist| DB
    API -->|push job| QUEUE
    QUEUE -->|consume| EMB
    EMB -->|sentence-transformers| EMB
    EMB -->|vectors via REST| API
```

## Vì sao chọn kiến trúc này

- **Extension bắt buộc TypeScript/JS** — giới hạn kỹ thuật của trình duyệt, không phải lựa chọn.
- **Backend chính = NestJS thay vì Java/Spring** — chủ động chọn để đa dạng ngôn ngữ cho CV,
  đồng thời NestJS map gần 1-1 với tư duy Spring Boot (DI, Controller/Service, Module) nên
  transfer kiến trúc đã biết sang nhanh, không phải học lại từ đầu.
- **AI service tách riêng bằng Python** — hệ sinh thái embedding/clustering (sentence-transformers,
  scikit-learn) mạnh nhất ở Python, không cố nhồi vào Node. Đây là kiến trúc polyglot microservices
  có chủ đích: đúng ngôn ngữ cho đúng bài toán.
- **pgvector thay vì vector DB riêng (Pinecone/Weaviate)** — dùng chung Postgres đã có cho cả dữ
  liệu quan hệ (user, session, tab) lẫn vector, giảm 1 hệ thống phải vận hành.
- **ORM: Prisma** — type safety cao hơn TypeORM, migration ít bug hơn, signal hiện đại trên CV Node.js stack.
- **Embedding: self-host `sentence-transformers`** — không phụ thuộc API ngoài, chạy hoàn toàn
  trong infra của mình, phù hợp portfolio scale.
- **Backend ↔ AI Service: Async Queue (BullMQ + Redis)** — backend push job vào queue, trả 202
  ngay, AI Service consume và embed async. Chọn để học công nghệ queue có nhu cầu cao hiện tại;
  kèm load test concurrency (~1000 req) để validate throughput.
- **Auth nội bộ `/internal/*`** — không dùng JWT user; `InternalKeyGuard` yêu cầu header
  `x-internal-key` trùng `INTERNAL_API_KEY` (env) → trả 403 nếu sai. AI service callback phải
  kèm header này. Bảo vệ endpoint nội bộ khỏi client ngoài có JWT hợp lệ.

## Quyết định còn mở

_(Tất cả các quyết định ban đầu đã được chốt — xem mục "Vì sao chọn kiến trúc này" ở trên.)_

## Deploy (định hướng, chưa triển khai)
- Extension: `chrome://extensions` (dev) → Chrome Web Store, chế độ Unlisted trước khi public
- Backend + AI service: Railway/Render/Fly.io (free tier đủ cho portfolio scale)
- DB: Supabase Postgres (free tier, có sẵn pgvector)
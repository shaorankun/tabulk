# System architecture

## Diagram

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

## Why this architecture

- **The Extension must be TypeScript/JS** — a hard technical constraint of the browser, not a choice.
- **Main backend = NestJS instead of Java/Spring** — a deliberate choice to add language variety to the CV;
  NestJS also maps nearly 1-1 to Spring Boot thinking (DI, Controller/Service, Module), so known
  architecture transfers fast and does not have to be learned from scratch.
- **The AI service is split out in Python** — the embedding/clustering ecosystem (sentence-transformers,
  scikit-learn) is strongest in Python, and there is no point forcing it into Node. This is a deliberate
  polyglot microservices architecture: the right language for the right problem.
- **pgvector instead of a separate vector DB (Pinecone/Weaviate)** — reuse the Postgres already in place for
  both relational data (user, session, tab) and vectors, removing one system to operate.
- **ORM: Prisma** — better type safety than TypeORM, fewer migration bugs, a modern signal on a Node.js CV stack.
- **Embedding: self-hosted `sentence-transformers`** — no dependency on an external API, runs entirely
  on our own infrastructure, and fits portfolio scale.
- **Backend ↔ AI Service: Async Queue (BullMQ + Redis)** — the backend pushes a job into the queue and returns
  202 immediately; the AI Service consumes and embeds asynchronously. Chosen to learn a queue technology that
  is in high demand right now; it comes with a concurrency load test (~1000 req) to validate throughput.
- **Internal auth `/internal/*`** — does not use the user JWT; `InternalKeyGuard` requires the header
  `x-internal-key` to match `INTERNAL_API_KEY` (env) → returns 403 if wrong. AI service callbacks must
  carry this header. This protects the internal endpoints from outside clients holding a valid JWT.

## Open decisions

_(All the initial decisions have been settled — see the "Why this architecture" section above.)_

## Deploy (direction, not yet deployed)
- Extension: `chrome://extensions` (dev) → Chrome Web Store, Unlisted mode before going public
- Backend + AI service: Railway/Render/Fly.io (the free tier is enough for portfolio scale)
- DB: Supabase Postgres (free tier, pgvector already available)
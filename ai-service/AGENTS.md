# AI Service — package-specific conventions (Python/FastAPI)

## Role
Standalone microservice that does exactly one thing: take a list of tabs (title/url/content snippet),
return an embedding vector + topic-based cluster suggestions. It does not store user data
long-term (that is `backend/`'s job); there is no session/group business logic here.

## Stack
- FastAPI, Pydantic for schema validation
- Embedding source: **self-hosted `sentence-transformers`** (decided — the Gemini API is not used)

## Existing structure
- `main.py` — FastAPI app (uvicorn), mounts the routers, exposes `/health`
- `config.py` — pydantic-settings reading `.env`
- `routers/health.py` — `GET /health`
- `routers/embed.py` — `POST /embed` `{text}` → `{vector: list[float]}` (384 dim), DI `get_embedding_service`
- `routers/cluster.py` — `POST /cluster` `{vectors, titles, k?}` → `{labels, names}`; `k` optional
  (auto-selected via `allocate_k` when omitted, else `kmeans`); returns `names: [""]` when every
  vector lands in one cluster. DI `get_clustering_service`. **400** on <2 vectors/titles, a
  length mismatch, or inconsistent vector dimensions (not 422).
- `services/embedding.py` — `EmbeddingService.encode(text) -> list[float]`; the swap point for
  substituting your own model (the only class; the model loads lazily on the first call, ~26s). Tests use FakeEmbedding to override DI.
- `worker.py` — CLI consumer: BLPOP `bull:embed-jobs:wait` → HGETALL `bull:embed-jobs:<id>` → embed
  `title + " " + url` → `POST {BACKEND_URL}/internal/vectors/{tabId}` (x-internal-key) → DEL hash.
  Retries go through the key `ai-service:retry:<queue>:<jobId>` (at most `WORKER_RETRY_MAX`, default 3) →
  once the limit is exceeded, LPUSH `bull:embed-jobs:failed`. Bounded run: `worker.py --max-jobs N`.
- `services/clustering.py` — `kmeans`, `allocate_k`, `suggest_names` (keyword-based group names);
  consumed by `routers/cluster.py` (the backend's AI split).

## Conventions
- **All code, comments, docstrings and test names are English.** Verify with
  `node scripts/check-english.mjs` from the repo root (or `node ../scripts/check-english.mjs`
  from this directory — the path depends on the cwd, the script does not).

## Testing
- pytest for `services/` + `routers/` + `worker.parse_job`/`build_text` (business logic, mocked model) — run:
  `.\.venv\Scripts\python.exe -m pytest -q` (currently 32 passed)
- `tests/integration_smoke.py` — a real E2E smoke test (needs backend+Redis+cached model):
  create tab → worker → verify search returns the tab. Not a pytest test, run by hand: `python tests/integration_smoke.py`
- Local venv: `ai-service\.venv` (Python 3.14). Model cache: `C:\Users\PC\.cache\huggingface`.

## Notes for working in this package
- Do not change the response format on your own without updating `backend/AGENTS.md` and
  `docs/architecture.md` — the two sides talk through a contract, and a schema mismatch breaks the backend.
- The flow for talking to the backend:
  1. `worker.py` reads jobs from the Redis queue using **`redis-py`** (no BullMQ Python package needed)
     — raw BullMQ layout: `bull:<queue>:wait` = LIST of jobId; `bull:<queue>:<id>` = HASH
     `{name: "embed", data: JSON {tabId,title,url}, opts, timestamp}`
  2. Once embedding is done → call `POST /internal/vectors/{tabId}` back to the backend (REST callback)
  3. The backend stores the vector itself — the AI service does not write to the DB directly

## Auth between ai-service ↔ backend
- Every request to `/internal/*` must carry the header **`x-internal-key: <INTERNAL_API_KEY>`**
  (read from env). Missing/wrong key → 403.
- `INTERNAL_API_KEY` must match the value set on the backend (`.env` / deploy environment).
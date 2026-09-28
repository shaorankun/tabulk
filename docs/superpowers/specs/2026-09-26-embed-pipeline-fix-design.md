# Embed Pipeline Fix + AI/Fallback Split Mode — Design Spec

**Date:** 2026-09-26
**Author:** agent (design settled together with the user via brainstorming, approach A)

## Context

User feedback: **"pressing split does nothing"** — the AI split model does not actually work.
Investigating real data (dev DB):

- 73.987 tabs but only **255 tabs have an embedding** before draining the queue
- The `bull:embed-jobs:wait` queue has **950 stuck jobs**, 0 failed
- Root cause: **the worker is not in docker-compose** — it only runs when someone starts `python -m worker`
  by hand. Forgetting to run it → the tabs are not embedded → the group does not have enough tabs with a
  vector → `split()` falls through entirely into the keyword fallback (or 409). "The model does not work".
- Furthermore: **`INTERNAL_API_KEY` differs between `backend/.env` (len 53) and `ai-service/.env` (len 51)**
  → the callback `/internal/vectors/{tabId}` returns 403 → the job fails (35 jobs failed after the trial drain).

The user also wants **to distinguish when a split uses the AI model and when it uses the keyword fallback**.

## Decisions (approved via brainstorming)

| Decision | Choice | Rationale |
|---|---|---|
| Fix direction | **Fix the embed pipeline first** (the worker always runs) | The keyword fallback is only a symptom; the root cause is tabs not being embedded |
| Environment | **Docker compose fullstack** | The user running compose is the norm; add a `worker` service so it always runs |
| Distinguishing AI from fallback | **A separate `mode` field** in the split response | Explicit, no guessing; the contract change is made on both sides together |
| Approach | **A** — worker in compose + fix the config + the mode field | Complete, and clear on a portfolio |
| Source of the internal key | **Compose is the single source of truth** (`${INTERNAL_API_KEY:-...}` overrides both services) | No more relying on 2 separate .env files matching each other |

## Flow after the fix

1. `docker compose up -d` → starts postgres, redis, backend, ai-service, **worker**
2. The worker (runs forever, restart unless-stopped) BLPOPs the queue → embeds → callback `/internal/vectors/{tabId}`
3. Tabs get embedded gradually; a group with ≥ 2 vector tabs → `POST /groups/:id/split` runs the real AI
4. The split returns `{ session, mode }`; the UI shows a badge that distinguishes AI / Keyword

## Concrete changes

### 1. docker-compose.yml — add the `worker` service + fix the env

Add the `worker` service:
- The same build context `./ai-service` (the same image as ai-service — the Dockerfile already COPYs `worker.py` too)
- `command: ["python", "-m", "worker"]`
- `restart: unless-stopped`
- `depends_on: [redis, backend]`
- `environment`:
  - `REDIS_URL: redis://redis:6379`
  - `BACKEND_URL: http://backend:3000`
  - `INTERNAL_API_KEY: ${INTERNAL_API_KEY:-...}` (the same source as the backend)
  - `QUEUE_NAME`, `MODEL_NAME`, `WORKER_RETRY_MAX` take their defaults from `config.py`

The `backend` service:
- Add `INTERNAL_API_KEY: ${INTERNAL_API_KEY:-...}` to `environment` (overriding `backend/.env`)
- `DATABASE_URL`, `REDIS_URL`, `AI_SERVICE_URL` are already correct

The `ai-service` service: unchanged (it does not call the backend; `/embed`, `/cluster` do not use the Redis queue-worker)

> Note: the default key must be ≥ 32 chars, shared by both the backend + the worker in compose.
> Manual dev (running backend/ai-service outside compose) still has to match the 2 `.env` files itself — the README already states that.

### 2. Backend — `POST /groups/:id/split` returns `{ session, mode }`

`backend/src/groups/groups.service.ts`:
- `split()` returns `{ session: BackendSession, mode: 'ai' | 'keyword' }`
- How the mode is determined:
  - `mode = 'ai'` when the `/cluster` branch succeeds AND `targets.length > 0` (the labels from the AI are used)
  - `mode = 'keyword'` when it falls through to `splitByKeyword`: < 2 vector tabs, the AI errors, or the AI returns only label 0 (empty targets)

All the other cases (create/update/remove) stay as they are.

### 3. Backend — the response shape in e2e

`backend/test/split.e2e-spec.ts`: assert that the response contains `{ session, mode }`.

### 4. Extension — the contract is brought in sync

- `src/shared/apiClient.ts`:
  - type `SplitResult = { session: BackendSession; mode: 'ai' | 'keyword' }`
  - `splitGroup()` → `req<SplitResult>` (changed from `req<BackendSession>`)
- `src/background/handlers.ts` `GROUP_SPLIT`: returns `{ ok: true, data: { session, mode } }`
- `src/shared/protocol.ts`: the msg type does not change (GROUP_SPLIT keeps the same shape) — only the response shape changes through data
- `src/manager/GroupRow.tsx`: after a split, show the "AI" badge if `mode==='ai'`, "Keyword" if `mode==='keyword'` (small, next to the new group name)
- `src/manager/GroupRow.test.tsx`: test that the badge shows the right mode

## Contract

### Backend `POST /groups/:id/split`
Request: `{}`
Response `201`:
```json
{
  "session": { "id": "...", "name": "...", "updatedAt": 0, "groups": [...] },
  "mode": "ai" | "keyword"
}
```
- `mode='ai'`: the split is done with k-means over the 384-dim vectors (ai-service `/cluster`)
- `mode='keyword'`: the split is done with local keyword tokens (`splitByKeyword`)

### Extension `GROUP_SPLIT`
`{ type: 'GROUP_SPLIT'; sessionId: string; groupId: string }`
→ `{ ok: true, data: { session: BackendSession; mode: 'ai' | 'keyword' } }`

> The request side does not change — only the response data shape. Update the backend + the extension at the same time (exactly as the AGENTS.md rule says).

## Testing (TDD following the plan)

- Backend unit `groups.service.spec.ts`:
  - mock HttpService to return the labels `[0,1,0,1]` → assert `mode: 'ai'` and the returned session
  - mock HttpService to throw → assert `mode: 'keyword'`
  - < 2 vector tabs → 409 (unchanged)
  - the AI returns only label 0 → `mode: 'keyword'`
  - the response shape `{ session, mode }`
- Backend e2e `split.e2e-spec.ts`: 1 case asserting that `{ session, mode }` has a valid `mode` field
- Extension `handlers.test.ts`: GROUP_SPLIT → the data contains `{ session, mode }`
- Extension `GroupRow.test.tsx`: the badge shows for mode='ai'/'keyword', does not show when mode is missing
- Compose: `docker compose config` validates that there is a worker service + a matching key; smoke
  `docker compose up -d redis worker` → push 1 job → press split for real → the new group + the badge

## Defer (YAGNI)

- Embedding all the tabs that are still missing a vector in bulk (migration/backfill job) — the worker will handle them gradually when it is idle
- Optional K in the UI, choosing "AI only"/"always keyword", a preview before splitting, undo split
- Retrying/requeueing failed jobs (the 35 old ones) — handled by hand when needed, not part of this design

---

## File map

### Backend
- Modify `src/groups/groups.service.ts` — change the split return type → `{ session, mode }`, add a `usedAi` flag
- Modify `src/groups/groups.service.spec.ts` — the ai/keyword mode cases + the shape
- Modify `test/split.e2e-spec.ts` — assert `{ session, mode }`

### Extension
- Modify `src/shared/apiClient.ts` — the `SplitResult` type, `splitGroup` → `req<SplitResult>`
- Modify `src/background/handlers.ts` — GROUP_SPLIT returns `{ session, mode }`
- Modify `src/background/handlers.test.ts` — assert the new data shape
- Modify `src/manager/GroupRow.tsx` — the AI/Keyword badge
- Modify `src/manager/GroupRow.test.tsx` — the badge tests

### Infra
- Modify `docker-compose.yml` — the `worker` service + the `INTERNAL_API_KEY` override for the backend
- Modify `README.md` — update the Docker section (5 services: worker added) + the source of the internal key
# AI Auto-Split Group — Design Spec

**Date:** 2026-09-23
**Author:** agent (design settled together with the user via brainstorming)

## Context

The feature was deferred in v1 ("AI group suggestion — clustering is YAGNI for now"). Real user testing showed groups
growing too large, and a wish to press one button that splits a group automatically into 2 topic-based groups.

## Decisions (approved)

| Decision | Choice | Rationale |
|---|---|---|
| Algorithm | Embedding clustering (k-means over the 384-dim vectors already stored in pgvector) | It genuinely means "AI", and it reuses the embeddings we already have |
| Outcome | Always self-execute (create group + move tabs + return the session, UI refresh) | One click and it is done |
| Number of clusters | Fixed K=2 | Simple, easy to understand; the user clicks again if they want to split further |
| New group name | Selective keyword from the title (a token characteristic of the cluster), fallback domain → "Tách N" | Cheap, explainable, testable |

## Flow

1. UI: GroupRow action "Tự tách" → `GROUP_SPLIT {sessionId, groupId}`
2. Backend `POST /groups/:id/split`:
   - Verify ownership (group.session.userId === user.id), 404/403.
   - Read the group's tabs **that have a non-NULL embedding** (raw SQL — Prisma cannot read an Unsupported field).
   - If the number of tabs with a vector is < 2 → `ConflictException` 409 "chưa đủ tab để tách".
   - Call ai-service `POST /cluster {vectors, titles}` (HttpService, `AI_SERVICE_URL`).
   - Receive `{labels, names}`. Create 1 new group in the same session, named `names[1]` (or the fallback "Tách N").
   - Move the tabs with label = 1 into the new group (raw SQL update of `groupId`), keep label 0 in the old group.
   - Return the session (so the UI can refresh).
3. ai-service `POST /cluster`:
   - Hand-written k-means using **numpy** (K defaults to 2), no new sklearn dependency.
   - Generate each cluster's name with a selective keyword.

## Contract

### ai-service `POST /cluster`
Request:
```json
{ "vectors": [[0.1, 0.2, ...], ...], "titles": ["Prisma schema", "NestJS guard", ...], "k": 2 }
```
- `vectors`: array of 384-dim vectors, length ≥ 2.
- `titles`: same order, used for naming.
- `k`: optional, defaults to 2.
Response:
```json
{ "labels": [0, 1, ...], "names": ["schema", "api"] }
```
- `labels[i]` = the cluster of vector i (int).
- `names[c]` = the proposed name for cluster c, possibly empty if nothing could be extracted.
- Validation: vectors < 2 → 400; inconsistent vector dimensions → 400; titles length ≠ vectors length → 400.

### Backend `POST /groups/:id/split`
- 403 when not the owner, 404 when the group does not exist, 409 when < 2 tabs have an embedding.
- 201 → returns the full `BackendSession` after the split.

### Extension `GROUP_SPLIT`
`{ type: 'GROUP_SPLIT'; sessionId: string; groupId: string }` → `{ ok: true, data: BackendSession }`.

## Naming — selective keyword

For each cluster:
1. Split the title into tokens (lowercase, drop stopwords/punctuation, len ≥ 3).
2. Count the token frequency in **this cluster (freq_in)** and in **the other cluster (freq_out)**.
3. Score = `freq_in / (1 + freq_out)` — a token characteristic of the cluster.
4. Pick the highest-scoring token of a reasonable length; keep the form in which it appears (capitalize).
5. Fallback: the most common domain in the cluster (take the hostname from the title? — the titles carry no URL → the backend sends the titles along, the fallback is "Tách N").

> Note: the domain fallback needs a URL. Decision: the backend sends extra `urls` if needed. Ponytail — the titles are usually enough; the fallback is only "Tách N". Do not add urls to the contract unless it turns out to be needed.

## Testing (TDD for every task)

- ai-service: pytest — k-means splits 2 clearly distinct synthetic clusters; < 2 vectors → 400; uneven dimensions → 400; naming picks the right characteristic token; names empty when the title is all digits.
- backend: unit test for `split` (mock HttpService to return labels, assert the new group + the tab move + the returned session); 409 when < 2 tabs have a vector; 403/404. E2E: 1 case, a group with 1 tab → 409.
- extension: handlers.test (mock splitGroup → ok/data session); GroupRow RTL (click "Tự tách" → confirm → GROUP_SPLIT sent 2-arg; confirm false → not sent).

## Defer (YAGNI)

- Preview before splitting, choosing K, optional per-instance splitting, undo split.

---

## File map

### ai-service
- Create `services/clustering.py` — `kmeans(vectors, k) -> labels`, `suggest_names(labels, titles, k) -> list[str]`.
- Create `routers/cluster.py` — `POST /cluster`, DI `get_clustering_service`.
- Modify `main.py` — include the cluster router.
- Create `tests/test_clustering.py` — pure unit tests (no DI needed).
- Create `tests/test_cluster_api.py` — TestClient, override DI.

### backend
- Modify `src/groups/groups.service.ts` — add `split(groupId, userId)`.
- Modify `src/groups/groups.controller.ts` — add `POST groups/:id/split`.
- Modify `src/groups/groups.module.ts` — import `HttpModule` (to call ai-service); ConfigModule is already global.
- Create `src/groups/groups.service.spec.ts` — unit test for split (mock PrismaService + HttpService).
- Modify `test/groups.e2e-spec.ts` (if it exists) or create `test/split.e2e-spec.ts`.
- Create DTO `src/groups/dto/split.dto.ts` if needed (no — there is no body).

### extension
- Modify `src/shared/protocol.ts` — add the `GROUP_SPLIT` variant.
- Modify `src/shared/apiClient.ts` — `splitGroup(token, sessionId, groupId)`.
- Modify `src/background/handlers.ts` — the `GROUP_SPLIT` case.
- Modify `src/background/handlers.test.ts` — the test case + mock splitGroup.
- Modify `src/manager/GroupRow.tsx` — the "Tự tách" action (sparkle icon), confirm, send, refresh.
- Modify `src/manager/GroupRow.test.tsx` — 2 new tests.
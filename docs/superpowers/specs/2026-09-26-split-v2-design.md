# AI Auto-Split v2 — Design Spec

**Date:** 2026-09-26
**Base:** 2026-09-23-split-design.md (Task F has shipped) — this plan **upgrades the clustering model**

## Context

Task F (2026-09-23) shipped the basic split: `POST /groups/:id/split` → the backend calls
ai-service `POST /cluster {vectors, titles, k=2}` → `{labels, names}` → creates **1** new
group from label 1, the rest stays label 0. Now that there are real embeddings for more than
74k tabs, re-evaluating showed the model is weak in 3 places (the user set these as the goal):

1. **Fixed K = 2** — a group that has grown large (there are sessions with 72k tabs) can hold 3-5 clearly
   distinct topics, but can only be split into 2.
2. **k-means in pure Python** (`max_iter=10`, init farthest-first) — slow / no guaranteed convergence
   with hundreds of 384-dim vectors; there is no "cannot split" mechanism.
3. **Naming only catches Latin tokens** — the regex `[a-z]+` + English STOPWORDS → a Vietnamese title with
   diacritics / numbers produces an empty string → the cluster name defaults to the meaningless "Tách N".

## Decisions (approved with the user)

| Decision | Choice | Rationale |
|---|---|---|
| Algorithm | **scikit-learn** `KMeans` (k-means++, n_init=10, random_state=0) | Industry standard, fast, guaranteed convergence; sklearn is already in the image (transitively via sentence-transformers) |
| Number of clusters | **Automatic K** scanning `2..8` via `silhouette_score`, choosing the k with the highest silhouette **and ≥ 0.2** | A large group is split thoroughly by real topic; silh < 0.2 (weak structure) → **do not split** |
| Split behaviour | **Split into K-1 new groups** — label 0 stays in the old group, each label 1..K-1 becomes its own group | It truly means "automatically classify by topic" |
| Quality threshold | A fixed `silhouette_score` of **0.2** (the standard "weak structure") | A known value, testable, an explicit fail-safe |
| Naming | A **Unicode regex** `[\w\u00E0-\u1EF9]+` keeping tokens with Vietnamese diacritics + Vietnamese STOPWORDS added | Vietnamese titles no longer produce an empty string |
| k param | **Do not send k** — ai-service picks 2..8 itself (k stays optional in the schema, the default is dropped) | It truly means auto |
| What the backend sends | It does not send `k` in the /cluster body | Simple, truly auto |
| Response | ai-service keeps `{labels, names}`; the backend response adds **`groupsCreated: number`** | The extension toast "Đã tách → N nhóm (AI)" is then accurate |
| Extension toast | Confirm text "thành nhiều nhóm theo chủ đề"; toast `Đã tách → N nhóm (mode)` | The user immediately sees the real result |

## New flow

1. UI GroupRow "Tự tách" → `GROUP_SPLIT {sessionId, groupId}` (the protocol is unchanged).
2. Backend `POST /groups/:id/split`:
   - Verify ownership 404/403 (unchanged).
   - Read the tabs with `embedding IS NOT NULL` (raw SQL) — if < 2 → `ConflictException` 409 (unchanged).
   - Call ai-service `POST /cluster {vectors, titles}` — **do not send k**.
   - Receive `{labels, names}`:
     - check that `labels` is an array of the same length; `names` an array whose length equals the number of distinct labels.
     - label `0` → stays in the old group.
     - for each label `j>0`: create 1 new group named `names[j] || 'Tách N'` in the same session;
       move every tab with label === j into it.
   - **No label >0 at all** (no-split / ai error) → local keyword fallback (unchanged), mode=`keyword`.
   - ≥1 new group → mode=`ai`, `groupsCreated` = the number of new groups created.
   - Return `{ session, mode, groupsCreated }`.
3. ai-service `POST /cluster`:
   - `_validate` unchanged (≥2 vectors/titles, even dimensions).
   - `allocate_k(vectors, k_max=8)`: scan `k=2..min(k_max, n//2)`. With `n` elements, the sklearn
     silhouette is only valid when every cluster has ≥ 2 elements, so hard-limit `k ≤ n//2`
     (e.g. n=4 → at most k=2, 2 elements per cluster), and at the same time `k_max = min(8, n//2)`.
     If `k_max < 2` → no-split. For each k: fit KMeans, compute `silhouette_score`. Choose the k with the
     highest silhouette. If `max_silh < 0.2` or the silhouette is NaN → **no-split**: all labels 0, names `[""]`.
   - `suggest_names` with Unicode tokens.
   - Response `{labels, names}` — a no-split has only label 0.

### Edge cases

- **n = 2 or 3 tabs**: `min(8, n//2) < 2` → no scan → no-split → the backend falls back to keyword. (This guard also blocks a silhouette that is undefined for a 1-element cluster.)
- **Selected K = n** (1 cluster per tab)? The scan's `k ≤ n//2` limit prevents this case.
- **Naming finds no characteristic token** → `names[j]=""` → the backend's `Tách N` (unchanged).
- **409**: a group with < 2 tabs that have an embedding — unchanged.

## Contract — final

### ai-service `POST /cluster`
Request (k is **not sent**):
```json
{ "vectors": [[0.1,0.2,...], ...], "titles": ["Prisma schema", "...", ...] }
```
Response:
```json
{ "labels": [0, 0, 1, 2, ...], "names": ["schema", "react", "pho bien"] }
```
- no-split: `{"labels": [0, 0, ...], "names": [""]}`.
- `names[i]` = the name of the cluster with label i (i = 0..K-1) — the name of label 0 does not matter (the old group keeps its name).

### backend `POST /groups/:id/split`
Response:
```json
{ "session": { ... }, "mode": "ai" | "keyword", "groupsCreated": 2 }
```

### extension
`SplitResult` adds `groupsCreated: number`; the toast reads `Đã tách → {groupsCreated} nhóm (AI|keyword)`.

## Testing (TDD for every task)

### ai-service pytest
- `allocate_k`: scans k correctly; picks the k with the highest silhouette; max k < 2 → no-split; max_silh < 0.2 → no-split.
- `kmeans` calls sklearn's KMeans (a fake KMeans to assert the right k/n_iter... configuration).
- `suggest_names` Unicode: the title "Hướng dẫn NestJS guard" → the tokens "hướng"/"dẫn"/"nestjs".
- Vietnamese STOPWORDS + tokens with diacritics.
- `cluster_api`: a request with no k → auto; a no-split returns all labels 0 + names `[""]`.

### backend unit + e2e
- unit `groups.service.spec.ts`:
  - mock /cluster to return `{labels:[0,0,1,1,2,2], names:['','react','vue']}` → creates **2** new groups,
    moves the right tabs, `groupsCreated:2`, mode ai.
  - /cluster returns a no-split `{labels:[0,0],names:['']}` → keyword fallback, mode keyword.
  - /cluster network error → keyword fallback (unchanged).
  - 409 when < 2 vector tabs (unchanged).
- e2e `split.e2e-spec.ts`: hermetic (seeded through prisma, HttpService mocked) — 1 case: labels for 3 clusters
  → 2 new groups + the returned session has the right total group count; assert `groupsCreated`.

### extension
- `handlers.test.ts`: GROUP_SPLIT returns `{session, mode, groupsCreated}` — pass-through.
- `GroupRow.test.tsx`: the new confirm text; the toast shows `N nhóm`.

## Not doing (YAGNI — unchanged from Task F)

- A preview before splitting, choosing K by hand, undo split.
- Raising Kmax above 8, choosing K via elbow/inertia instead of silhouette.
- Improving the embedding model (all-MiniLM-L6-v2 stays as is).
- IPv6/several instances splitting in parallel.

## File map

### ai-service
- `services/clustering.py` — sklearn KMeans + `allocate_k` scan 2..8 by silhouette + MinSilhouette 0.2 + Unicode `suggest_names` + Vietnamese STOPWORDS.
- `routers/cluster.py` — drop the `k` default (keep the optional schema), wire up `allocate_k`.
- `requirements.txt` — add `scikit-learn>=1.5` (import: it shares the existing image, declare the constraint explicitly).
- `tests/test_clustering.py` — allocate_k, the sklearn call, Unicode, Vietnamese stopwords.
- `tests/test_cluster_api.py` — a request with no k, no-split.
- `tests/__init__.py` if it does not exist yet (check the current state).

### backend
- `src/groups/groups.service.ts` — drop k, loop over label>0 creating a group, `groupsCreated`.
- `src/groups/groups.service.spec.ts` — the K=3 + no-split cases.
- `test/split.e2e-spec.ts` — hermetic, assert groupsCreated.

### extension
- `src/shared/apiClient.ts` — `SplitResult` + `groupsCreated`.
- `src/manager/GroupRow.tsx` — the confirm text + the toast count.
- `src/background/handlers.test.ts` — pass-through groupsCreated.
- `src/manager/GroupRow.test.tsx` — the toast count + the new text.

## Other notes

- Process: writing-plans → executing (inline, commit straight to main — the repo convention).
- Update `docs/architecture.md` if it describes the current split contract (check).
- Ledger: `.superpowers/sdd/2026-09-26-split-v2/progress.md`.
# Cross-Session, Time-Filtered Search (P4) — Design

**Date:** 2026-10-08
**Status:** approved by user (design sections and decisions) before writing
**Plan:** `docs/superpowers/plans/2026-10-08-cross-session-search.md` (to be written)
**Roadmap:** `docs/superpowers/plans/2026-10-01-feature-roadmap.md` — P4

## Goal

"What was I reading yesterday?" — not just "what is in the session I happen to have open".
A user can search their **whole** tab history across every session, filtered by time, and jump
straight to the result's row by switching to the session that holds it.

## Context (what exists today)

- **Endpoint:** `GET /sessions/:id/search?q=` — the session id is a path parameter, so search is
  hard-scoped to one session; ownership is enforced with `sessions.findOne` (403 on another
  owner's id).
- **Service** (`backend/src/search/search.service.ts`): hybrid. First a pgvector cosine query in a
  `MATERIALIZED` CTE over `Tab JOIN Group WHERE g."sessionId" = $id AND t.embedding IS NOT NULL`,
  `ORDER BY distance ASC LIMIT 10`. If that returns 0 rows, a keyword fallback
  `LOWER(title) ILIKE %q% OR LOWER(url) ILIKE %q%` in the same session, `ORDER BY "createdAt" ASC
  LIMIT 10`. The whole vector path failure falls back to keyword.
- **Response shape:** `[{ id, title, url, distance? }]` — `distance` only on vector hits. No session
  metadata, no time columns.
- **Schema:** `Tab.lastAccessedAt DateTime?` (P3), not null-constrained, **no index** (only the PK
  exists). P3 semantics: a null `lastAccessedAt` means "unknown, not old".
- **UI** (`extension/src/manager/SearchBar.tsx`, rendered in the topbar of `App.tsx`): one
  `SEARCH { sessionId, q }` message, hard-bound to the active session id; 250 ms debounce;
  results list where clicking the name fires `onReveal(tabId)` -> `App.tsx` sets
  `{ revealTabId, revealNonce }` -> `GroupRow` auto-expands the group and flashes/scrolls to the
  row. This **reveal is a manager-UI highlight, it does not activate a Chrome tab**; each result
  row also carries an external link `↗`.
- **Embedding coverage:** the 2026-09-26 backfill embedded 74,310/74,310 rows, but any **new** tab
  is invisible to the vector path until its embed job lands; keyword fallback only fires when the
  whole vector pass returns 0 rows.

## Decisions

### P4-D1 — Add `GET /search`, keep `/sessions/:id/search` as a thin wrapper

New route `GET /search?q=&sessionId=&since=&until=` with **all filter params optional**; the
existing route stays and simply delegates with the path id forced in, so no published contract
breaks. The extension switches to `/search`.

**Reason:** additive changes only (B1 is about changing existing contracts without updating both
sides; adding a route is safe), and one route can serve both scopes.

### P4-D2 — `sessionId` absent means "all sessions owned by this user"

When `sessionId` is present the current ownership check is kept (`sessions.findOne`, 403). When
absent, the query adds `Session.userId = $userId` so a user can only ever search their own rows.
The user id always comes from the JWT, never from a parameter.

**Reason:** the whole feature is "my history", and per-session ownership was already the rule.

### P4-D3 — `since`/`until` are inclusive ISO-8601 bounds on `lastAccessedAt`; null rows are excluded when a bound is present

Both optional; when only one is given the other side is unbounded. Bounds are inclusive
(`>= since AND <= until`). A row with `lastAccessedAt = null` is **excluded** from a filtered
query (it cannot satisfy a range) and **included** when no bound is given. If both are given and
`since > until` the service returns **400** with a clear message.

**Reason:** matches P3's "null means unknown, not old"; a tab that was never accessed cannot be
said to satisfy "last accessed within the last 24h/7d/30d".

### P4-D4 — Every hit gains `sessionId` and `sessionName`; `distance` stays vector-only

Response: `[{ id, title, url, sessionId, sessionName, distance? }]`. The keyword fallback
selects the same two extra columns (without `distance`). `sessionName` is read from a
`Session` join in both queries.

**Reason:** a cross-session result is meaningless without saying where it lives (roadmap
decision: "a result shows which session it came from").

### P4-D5 — `LIMIT 10`, no pagination

Both scopes keep `LIMIT 10`.

**Reason:** YAGNI; the roadmap's P4 has no pagination requirement and a 10-result answer is
already beyond what a person reads in one glance.

### P4-D6 — Clicking a cross-session result switches the active session, then reveals the row

`onReveal` becomes `(tabId, sessionId)`. In `App.tsx`: if `sessionId !== activeId`, first switch
the active session (`setActiveId`), then bump the reveal nonce as today. `GroupRow`'s reveal
effect already auto-expands and flashes the row when its group data arrives, so a fresh session
mount reveals on arrival; same-session results behave exactly as today (no switch).

**Reason:** user's explicit choice (2026-10-08); it reuses the existing reveal machinery and
keeps in-session and cross-session clicks consistent.

### P4-D7 — UI defaults stay backward-compatible: scope `'session'`, range `none`

The scope switch offers `This session` / `All sessions` (default **This session**) and a range
select `none / 24h / 7d / 30d` (default **none**). The range control maps to `since = now - N`
(date-only is not a range shortcut); `until` is never sent by the UI and stays an API-only
capability. Both controls sit next to the search box in the topbar.

**Reason:** the default scope must not change what existing users experience; time shortcuts are
the 24h/7d/30d the roadmap names.

### P4-D8 — Measure with `EXPLAIN ANALYZE` on the real table before shipping; index only if the measurement says so

Before any code is accepted, the plan's first backend task runs `EXPLAIN ANALYZE` against the
real ~74k-row table for the two cross-session queries (vector CTE without the session filter;
keyword ILIKE), each once with and once without a `since` bound, and records the plans. The only
index on the table is migration-ready: `@@index([lastAccessedAt])` on `Tab` is added **if and only
if** the measurement shows the time-filtered query seq-scans when it should not. A vector ANN
index (`ivfflat`/`hnsw`) is **explicitly out of scope**.

**Reason:** the roadmap names query cost over 74k rows as "the whole risk, measurable rather than
arguable"; the unfiltered cross-session cosine pass is expected to be a few tens of ms and must
be proven so, not assumed.

### P4-D9 — Search remains history presentation; it never activates a Chrome tab

As today, reveal highlights the row in the manager. No tab activation, no window raise.

**Reason:** results are database history, not necessarily live tabs; keep the interaction surface
unchanged and predictable.

### P4-D10 — Extension protocol change is additive

`SEARCH` becomes `{ type: 'SEARCH'; q: string; sessionId?: string; since?: string; until?: string }`
and `apiClient.search` gains the same optional params (omitted from the URL when absent). The
extension-internal message type has no cross-vendor contract, but both sides change in the same
branch (B1 discipline kept).

**Reason:** zero other message types depend on `SEARCH`'s shape; making the params optional lets
the UI control the scope with a fixed type.

### P4-D11 — Catalog keys are plain Vietnamese, no English gloss (H9/H12, L1)

New keys under `search.scope*` / `search.range*` in both catalogs; `vi === en` for the two
technical-term titles (`This session` / `All sessions`) stays allowed under H12, all other copy
is translated to plain Vietnamese.

**Reason:** L1 — the user ruled English glosses out in 2026-10-06.

## Data flow / shapes

```
backend           GET /search?q=&sessionId?=&since?=&until?
                  -> 200 [{id,title,url,sessionId,sessionName,distance?}]
                  -> 400 (empty q / malformed ISO / since > until)
                  -> 403 (sessionId present but not owned)
extension         SEARCH {q, sessionId?, since?, until?}  (message)
                  apiClient.search(token, {q, sessionId?, since?, until?})
                  SearchHit = BackendTab-ish {id,title,url,sessionId?,sessionName?,distance?}
UI                 scope: 'session' | 'all'   range: 0 | 24h | 7d | 30d
                  click result -> onReveal(tabId, sessionId) -> maybe setActiveId -> reveal flash
```

## File map

- `backend/src/search/search.controller.ts` — new `GET /search` route + `SearchQueryDto`
  (`@IsOptional` `@IsISO8601` for since/until).
- `backend/src/search/search.service.ts` — params `(userId, query, scope)`; both SQL queries gain
  the user filter (when unscoped) and the optional bounds, and return `sessionId`/`sessionName`.
  `since > until` -> `BadRequestException`.
- `backend/test/search.e2e-spec.ts` — new cases for scoped/unscoped/time-filtered.
- `backend/prisma/schema.prisma` + a migration — `@@index([lastAccessedAt])` **only if D8's
  measurement requires it**.
- `extension/src/shared/protocol.ts`, `shared/apiClient.ts`, `shared/types.ts` — SEARCH shape,
  `search()` signature, `sessionId?`/`sessionName?` on the search result type.
- `extension/src/background/handlers.ts` — SEARCH case forwards the new params.
- `extension/src/manager/SearchBar.tsx` + `.test.tsx` — scope/range controls, session-name chip,
  `onReveal(tabId, sessionId)`.
- `extension/src/manager/App.tsx` (+ `App.test.tsx`) — session-switch-then-reveal.
- `extension/src/shared/i18n/messages.ts` — new keys (en + vi).
- `extension/e2e/search.spec.ts` — cross-session + time-filter E2E.

## Non-goals

- No ANN vector index (`ivfflat`/`hnsw`), no pagination, no fuzzy matching, no result
  highlighting/snippets, no grouping of results by session (they stay a flat ranked list with a
  session chip), no live Chrome-tab activation.
- The vector path's blindness to not-yet-embedded rows is pre-existing and unchanged.

## Risks

- **Query cost over 74k rows** — mitigated by P4-D8's mandatory measurement and the conditional
  index.
- **Reveal-after-switch race** — the reveal effect runs when the new session's groups mount;
  pinned by the E2E and by a SearchBar/App unit test.
- **Nullable `lastAccessedAt` semantics** — pinned by a backend e2e case with a null row in both
  a filtered and an unfiltered query.
# Cross-Session, Time-Filtered Search (P4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a user search their whole tab history across every session, filtered by time, and jump to a result by switching to the session that holds it.

**Architecture:** The backend gains an additive `GET /search` route with optional `sessionId` / `since` / `until` filters (`/sessions/:id/search` stays as a thin wrapper) and returns `sessionId` + `sessionName` on every hit. The extension sends an optional-param `SEARCH` message, the topbar `SearchBar` gains a scope switch and a time-range select, and clicking a cross-session result switches the active session before revealing the row (reusing the existing group-mount reveal flash).

**Tech Stack:** NestJS + Prisma + Postgres/pgvector (backend), TypeScript + React + Manifest V3 (extension), Playwright with the Chromium bundle (E2E).

**Spec:** `docs/superpowers/specs/2026-10-08-cross-session-search-design.md` — the plan argues from the spec; read both. Decisions are `P4-D1`..`P4-D11` in the spec and in `docs/decisions.md`.

## Global Constraints

- Never change the API contract between packages without updating both sides at the same time (B1). This plan changes the `SEARCH` message and `apiClient.search` in the extension and the search controller/service in the backend **in the same branch**, task by task.
- All code, comments and test names are **English**. Only `extension/src/shared/i18n/messages.ts` may carry Vietnamese. Run `node scripts/check-english.mjs` from the repo root before reporting a task done (91-key catalogs: new keys go into **both** `en` and `vi` objects or `catalogParity.test.ts` fails).
- Messages under `search.*` are translated to plain Vietnamese with **no English gloss** (H12/H9/L1).
- A controller method must not share a name with its DI field (NestJS pitfall in the backend AGENTS.md). The `SearchController` field is `search`; the new handler method is named **`searchAll`**.
- The existing `q không được rỗng` literal in `SearchController` is an allowlisted runtime product string — leave it untouched; new 400/validation messages are English.
- E2E requires the backend Docker stack on `:3000` (`docker compose up -d --build backend`) and `npm run build` in `extension/`; the Chromium profile must be a fresh `mkdtemp` every run (the old profile caches the old service worker).
- Do not use `git add -A`; never stage the 4 root `*.zip` backups. Commit messages carry no double quotes.

## Review Focus

The spec is a vision document. These are the inputs it does not spell out that are most likely to bite a person using this software, each with the test that pins it (added to the owning task):

1. **A `since` bound must NOT silently include never-accessed tabs.** `lastAccessedAt = null` is P3's "unknown, not old". A filtered search that returns a never-accessed tab would read as "last accessed inside the window". → Backend Task 2 e2e `'GET /search with since excludes stale and never-accessed rows'`.
2. **A malformed or inverted time range must be a clean 400, not a 500 or silent wrong-answer.** `since = 2026-99-99` and `since > until` are user-visible inputs (the UI only sends valid `since`, but the API is public). → Backend Task 2 e2e tests 5 and 6.
3. **`sessionId: undefined` must stay *absent*, not become the literal string `"undefined"` in the URL.** The whole cross-session feature dies if the scope filter is wrong. → Extension Task 3 `apiClient.test.ts` test 2 asserts the URL is exactly `/search?q=...` with no `sessionId` key.
4. **The default scope and range must keep today's behaviour.** A user who never touches the new controls must still search only the current session. → Extension Task 4 test 1 (default scoped, no `since`).
5. **A cross-session result click on a row whose session is *not* the active one must actually switch the session.** The reveal must happen on the arrived session, not flash nothing. → Extension Task 5 `App.test.tsx` test asserts the detail header shows the target session and the row gets `.flash` after the switch.

---

### Task 1: Measure the real cross-session query cost, then decide on an index

**Files:**
- Modify: `backend/prisma/schema.prisma:40-55` (Tab model) — **only if the measurement says so**
- Create: `backend/prisma/migrations/*_add_last_accessed_index/migration.sql` — only if needed
- Docs: `.superpowers/sdd/2026-10-08-cross-session-search/progress.md` — record the plans

**Interfaces:**
- Consumes: the running compose DB (port `5432`, user/db `tabmanager`), the real ~74k-row `Tab` table.
- Produces: a recorded ruling (`index needed` or `no index needed`) that Task 2 and the ledger rely on, and (if needed) a migration the deploy already runs via `prisma migrate deploy`.

- [ ] **Step 1: Run the four EXPLAIN ANALYZE queries against the real table**

Run from the repo root, one at a time, reading the `Execution Time` and the top plan node of each:

```bash
docker compose exec -T db psql -U tabmanager -d tabmanager -c "EXPLAIN ANALYZE WITH \"session_tabs\" AS MATERIALIZED (SELECT t.id, t.title, t.url, t.embedding, s.name AS \"sessionName\", g.\"sessionId\" FROM \"Tab\" t JOIN \"Group\" g ON t.\"groupId\" = g.id JOIN \"Session\" s ON g.\"sessionId\" = s.id WHERE t.embedding IS NOT NULL) SELECT id, title, url, \"sessionName\", \"sessionId\", (embedding <=> (('[' || repeat('0.1,', 383) || '0.1]')::vector)) AS distance FROM \"session_tabs\" ORDER BY distance ASC LIMIT 10;"
```

```bash
docker compose exec -T db psql -U tabmanager -d tabmanager -c "EXPLAIN ANALYZE WITH \"session_tabs\" AS MATERIALIZED (SELECT t.id, t.title, t.url, t.embedding, s.name AS \"sessionName\", g.\"sessionId\" FROM \"Tab\" t JOIN \"Group\" g ON t.\"groupId\" = g.id JOIN \"Session\" s ON g.\"sessionId\" = s.id WHERE t.embedding IS NOT NULL AND t.\"lastAccessedAt\" >= now() - interval '7 days') SELECT id, title, url, \"sessionName\", \"sessionId\", (embedding <=> (('[' || repeat('0.1,', 383) || '0.1]')::vector)) AS distance FROM \"session_tabs\" ORDER BY distance ASC LIMIT 10;"
```

```bash
docker compose exec -T db psql -U tabmanager -d tabmanager -c "EXPLAIN ANALYZE SELECT t.id, t.title, t.url, s.name AS \"sessionName\", g.\"sessionId\" FROM \"Tab\" t JOIN \"Group\" g ON t.\"groupId\" = g.id JOIN \"Session\" s ON g.\"sessionId\" = s.id WHERE LOWER(t.title) ILIKE '%youtube%' OR LOWER(t.url) ILIKE '%youtube%' ORDER BY t.\"createdAt\" ASC LIMIT 10;"
```

```bash
docker compose exec -T db psql -U tabmanager -d tabmanager -c "EXPLAIN ANALYZE SELECT t.id, t.title, t.url, s.name AS \"sessionName\", g.\"sessionId\" FROM \"Tab\" t JOIN \"Group\" g ON t.\"groupId\" = g.id JOIN \"Session\" s ON g.\"sessionId\" = s.id WHERE (LOWER(t.title) ILIKE '%youtube%' OR LOWER(t.url) ILIKE '%youtube%') AND t.\"lastAccessedAt\" >= now() - interval '7 days' ORDER BY t.\"createdAt\" ASC LIMIT 10;"
```

Expected: four plan dumps; expect (but verify, do not assume) the unfiltered vector pass to seq-scan the embedding column with a sort, and each time-filtered variant to show whether the `"lastAccessedAt"` bound is applied while seq-scanning the whole table.

- [ ] **Step 2: Record the plans and apply the decision gate**

Append the four plans, their `Execution Time` figures and this ruling to `.superpowers/sdd/2026-10-08-cross-session-search/progress.md` (create the file, following the maintenance-live ledger format: date, task, what was measured, ruling).

Ruling (spec P4-D8): add `@@index([lastAccessedAt])` **iff** a time-filtered query's `Execution Time` is materially worse than its unfiltered twin (>2x) **and** its plan shows a `Seq Scan on "Tab"` whose only purpose is applying the `"lastAccessedAt"` bound (Filter lines contain the date comparison) while the unfiltered twin does not filter that column. Otherwise write "no index needed".

- [ ] **Step 3: If the gate says yes — add the index and re-measure**

In `backend/prisma/schema.prisma`, on `model Tab`, add to the model body:

```prisma
  @@index([lastAccessedAt])
```

Then from `backend/`:

```bash
npx prisma migrate dev --name add_last_accessed_index
```

If Prisma cannot open a TTY, create the migration file by hand (`CREATE INDEX "Tab_lastAccessedAt_idx" ON "Tab"("lastAccessedAt");`) and apply with `npx prisma migrate deploy`. Re-run the two time-filtered queries, record the new `Execution Time` in the ledger next to the old, and note the `Index Scan` replacing the `Seq Scan` if that is what happened.

- [ ] **Step 4: Verify nothing else moved, and commit**

Run from `backend/`: `npm test`, then from the repo root `node scripts/check-english.mjs`. Expected: backend tests green, guard clean. If the migration was added, also confirm `git status` shows the two migration files.

```bash
git add backend/prisma/schema.prisma backend/prisma/migrations .superpowers/sdd/2026-10-08-cross-session-search/progress.md
git commit -m "feat(backend): measure cross-session search cost and index lastAccessedAt if needed"
```

Commit even if the gate said "no index" — the measurement and the ruling are the deliverable (anything not staged is ignored by `git add` of these three paths).

---

### Task 2: Backend `GET /search` with optional scope and time filters

**Files:**
- Modify: `backend/src/search/search.controller.ts`
- Modify: `backend/src/search/search.service.ts`
- Test: `backend/test/search.e2e-spec.ts`

**Interfaces:**
- Consumes: `SearchService.search` currently `(sessionId, userId, query)`. `SessionsService.findOne(sessionId, userId)` throws 404/403. `HttpService.post` to `${AI_SERVICE_URL}/embed` returns `{ data: { vector: number[] } }` (mocked in e2e).
- Produces: `GET /search?q=&sessionId?=&since?=&until?` → `200 [{ id, title, url, sessionId, sessionName, distance? }]`, `400` (bad q / malformed ISO / `since > until`), `403` (sessionId of another user), `404` (unknown sessionId). `/sessions/:id/search` keeps its exact response shape (*plus* the two new fields).

- [ ] **Step 1: Extend the DTO and swap the controller to a scoped search service call**

`backend/src/search/search.controller.ts`:

```ts
import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsISO8601, IsOptional, IsString, MinLength } from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { SearchService } from './search.service.js';

class SearchQueryDto {
  @ApiProperty({ example: 'youtube music' })
  @IsString()
  @MinLength(1, { message: 'q không được rỗng' })
  q: string;

  @ApiPropertyOptional({ example: 'b10a2186-0182-4c8c-8d64-5c9c83d6b6a0' })
  @IsOptional()
  @IsString()
  sessionId?: string;

  @ApiPropertyOptional({ example: '2026-10-01T00:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  since?: string;

  @ApiPropertyOptional({ example: '2026-10-08T00:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  until?: string;
}

@ApiTags('search')
@ApiBearerAuth()
@Controller()
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get('search')
  @ApiOperation({ summary: 'Search tabs across the user sessions with optional session and time filters' })
  searchAll(@CurrentUser() user: { id: string }, @Query() dto: SearchQueryDto) {
    return this.search.run({
      userId: user.id,
      sessionId: dto.sessionId,
      q: dto.q,
      since: dto.since,
      until: dto.until,
    });
  }

  @Get('sessions/:id/search')
  @ApiOperation({ summary: 'Vector search tabs in the session by cosine distance' })
  searchTabs(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
    @Query() dto: SearchQueryDto,
  ) {
    return this.search.run({ userId: user.id, sessionId: id, q: dto.q, since: dto.since, until: dto.until });
  }
}
```

The service method is named **`run`** (the controller's DI field is `search`, and a method sharing a field name breaks Nest's callback dispatch — the backend pitfall rule).

- [ ] **Step 2: Run the e2e spec to see it fail**

Run from `backend/`: `npm run test:e2e -- search`. Expected: compile error — `SearchService` has no `run` yet.

- [ ] **Step 3: Rework the service**

`backend/src/search/search.service.ts` (full replacement):

```ts
import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service.js';
import { SessionsService } from '../sessions/sessions.service.js';

interface SearchRow {
  id: string;
  title: string;
  url: string;
  sessionId: string;
  sessionName: string;
  distance?: number;
}

@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  async run(params: {
    userId: string;
    sessionId?: string;
    q: string;
    since?: string;
    until?: string;
  }) {
    const { userId, sessionId, q, since, until } = params;
    if (sessionId) await this.sessions.findOne(sessionId, userId); // 403 on another owner, 404 on unknown

    const sinceDate = since ? new Date(since) : null;
    const untilDate = until ? new Date(until) : null;
    if (sinceDate && untilDate && sinceDate > untilDate) {
      throw new BadRequestException('since must not be later than until');
    }

    const scope = sessionId
      ? Prisma.sql`g."sessionId" = ${sessionId}`
      : Prisma.sql`s."userId" = ${userId}`;
    const sinceClause = sinceDate ? Prisma.sql`AND t."lastAccessedAt" >= ${sinceDate}` : Prisma.empty;
    const untilClause = untilDate ? Prisma.sql`AND t."lastAccessedAt" <= ${untilDate}` : Prisma.empty;

    let vectorHits: SearchRow[] = [];
    try {
      const aiUrl = this.config.get<string>('AI_SERVICE_URL') ?? 'http://localhost:8000';
      const { data } = await firstValueFrom(
        this.http.post<{ vector: number[] }>(`${aiUrl}/embed`, { text: q }),
      );
      const vectorStr = `[${data.vector.join(',')}]`;

      vectorHits = await this.prisma.$queryRaw<SearchRow[]>`
        WITH "session_tabs" AS MATERIALIZED (
          SELECT t.id, t.title, t.url, t.embedding, s.name AS "sessionName", g."sessionId"
          FROM "Tab" t
          JOIN "Group" g ON t."groupId" = g.id
          JOIN "Session" s ON g."sessionId" = s.id
          WHERE ${scope}
            AND t.embedding IS NOT NULL
            ${sinceClause}
            ${untilClause}
        )
        SELECT id, title, url, "sessionName", "sessionId",
               (embedding <=> ${vectorStr}::vector) AS distance
        FROM "session_tabs"
        ORDER BY distance ASC
        LIMIT 10
      `;
    } catch {
      // embed failed (network) or the vector query failed → skip it, fall back to keyword
    }

    if (vectorHits.length > 0) return vectorHits;

    const pattern = `%${q.toLowerCase()}%`;
    return this.prisma.$queryRaw<SearchRow[]>`
      SELECT t.id, t.title, t.url, s.name AS "sessionName", g."sessionId"
      FROM "Tab" t
      JOIN "Group" g ON t."groupId" = g.id
      JOIN "Session" s ON g."sessionId" = s.id
      WHERE ${scope}
        AND (LOWER(t.title) ILIKE ${pattern} OR LOWER(t.url) ILIKE ${pattern})
        ${sinceClause}
        ${untilClause}
      ORDER BY t."createdAt" ASC
      LIMIT 10
    `;
  }
}
```

Keep the method under a different name than the old `search` so the existing `SearchModule` wiring (controller injects `SearchService`) stays untouched. `Prisma` comes from `@prisma/client` (already a dependency).

- [ ] **Step 4: Run the existing e2e to see the shape change, then extend it**

Run from `backend/`: `npm run test:e2e -- search`. The 4 existing tests must stay green (`/sessions/:id/search` still works). `beforeAll` needs one more session and tab for the time/ownership cases — see Step 6 for the full new `beforeAll`.

- [ ] **Step 5: Write the failing cross-session e2e tests**

Append inside `describe('Search (e2e)')` a new `sessB`/`sessC` setup and the tests below. Concretely, replace the current `beforeAll` with the one in Step 6 and add `sessionBId`, `oldTabId`, `nullAccessedTabId`, `keywordSessionId` in the outer scope.

```ts
it('GET /search (unscoped) returns hits from every session, each carrying sessionId + sessionName', async () => {
  const res = await request(app.getHttpServer())
    .get('/search')
    .set('Authorization', `Bearer ${token}`)
    .query({ q: 'youtube' })
    .expect(200);

  expect(res.body).toHaveLength(3);
  expect(res.body).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ title: 'YouTube', sessionId, sessionName: 'Search session', url: 'https://youtube.com' }),
      expect.objectContaining({ title: 'Old research', sessionName: 'Search B', url: 'https://old-research.example.com' }),
      expect.objectContaining({ title: 'Unknown access', sessionName: 'Search B', url: 'https://never-accessed.example.com' }),
    ]),
  );
  expect(typeof res.body[0].distance).toBe('number');
});

it('GET /search with since excludes stale and never-accessed rows', async () => {
  const res = await request(app.getHttpServer())
    .get('/search')
    .set('Authorization', `Bearer ${token}`)
    .query({ q: 'youtube', since: new Date(Date.now() - 30 * 86_400_000).toISOString() })
    .expect(200);

  expect(res.body).toHaveLength(1);
  expect(res.body[0]).toMatchObject({ title: 'YouTube', sessionName: 'Search session', sessionId });
});

it('GET /search with until keeps only the old row (null access rows excluded)', async () => {
  const res = await request(app.getHttpServer())
    .get('/search')
    .set('Authorization', `Bearer ${token}`)
    .query({
      q: 'youtube',
      since: new Date(Date.now() - 400 * 86_400_000).toISOString(),
      until: new Date(Date.now() - 30 * 86_400_000).toISOString(),
    })
    .expect(200);

  expect(res.body).toHaveLength(1);
  expect(res.body[0]).toMatchObject({ title: 'Old research', sessionName: 'Search B', sessionId: sessionBId });
});

it('GET /search with sessionId scopes to that session and still enforces ownership', async () => {
  const scoped = await request(app.getHttpServer())
    .get('/search')
    .set('Authorization', `Bearer ${token}`)
    .query({ q: 'youtube', sessionId: sessionBId })
    .expect(200);
  expect(scoped.body).toHaveLength(2);

  await request(app.getHttpServer())
    .get('/search')
    .set('Authorization', `Bearer ${otherToken}`)
    .query({ q: 'youtube', sessionId: sessionBId })
    .expect(403);
});

it('400 when since is after until', () => {
  return request(app.getHttpServer())
    .get('/search')
    .set('Authorization', `Bearer ${token}`)
    .query({ q: 'youtube', since: '2026-10-08T00:00:00.000Z', until: '2026-10-01T00:00:00.000Z' })
    .expect(400);
});

it('400 when since is not an ISO date', () => {
  return request(app.getHttpServer())
    .get('/search')
    .set('Authorization', `Bearer ${token}`)
    .query({ q: 'youtube', since: '2026-99-99' })
    .expect(400);
});

it('keyword fallback serves a session with no embeddings, with session metadata', async () => {
  const res = await request(app.getHttpServer())
    .get('/search')
    .set('Authorization', `Bearer ${token}`)
    .query({ q: 'pending', sessionId: keywordSessionId })
    .expect(200);

  expect(res.body).toHaveLength(1);
  expect(res.body[0]).toMatchObject({
    title: 'Keyboard-only tab',
    url: 'https://pending-c.example.net',
    sessionName: 'Search C keyword',
    sessionId: keywordSessionId,
  });
  expect(res.body[0].distance).toBeUndefined();
});
```

- [ ] **Step 6: Replace the e2e `beforeAll`/scope setup**

Add the outer variables `let sessionBId: string; let oldTabId: string; let nullAccessedTabId: string; let keywordSessionId: string;`. In `beforeAll`, after the existing session A / group / tab seeding, append:

```ts
const sessB = await request(app.getHttpServer())
  .post('/sessions')
  .set('Authorization', `Bearer ${token}`)
  .send({ name: 'Search B' });
sessionBId = sessB.body.id;

const grpB = await request(app.getHttpServer())
  .post(`/sessions/${sessionBId}/groups`)
  .set('Authorization', `Bearer ${token}`)
  .send({ name: 'G2' });

const tOld = await prisma.tab.create({
  data: {
    title: 'Old research',
    url: 'https://old-research.example.com',
    groupId: grpB.body.id,
    lastAccessedAt: new Date(Date.now() - 40 * 86_400_000),
  },
  select: { id: true },
});
oldTabId = tOld.id;

const tNull = await prisma.tab.create({
  data: {
    title: 'Unknown access',
    url: 'https://never-accessed.example.com',
    groupId: grpB.body.id,
  },
  select: { id: true },
});
nullAccessedTabId = tNull.id;

// Vector-seed both B tabs (no embed job fires via Prisma direct writes), with the same
// uniform-fill trick as session A's seeded tab.
await prisma.$executeRaw`
  UPDATE "Tab" SET embedding = ${`[${Array.from({ length: 384 }, () => 0.1).join(',')}]`}::vector
  WHERE id = ${oldTabId}
`;
await prisma.$executeRaw`
  UPDATE "Tab" SET embedding = ${`[${Array.from({ length: 384 }, () => 0.1).join(',')}]`}::vector
  WHERE id = ${nullAccessedTabId}
`;

// A third session with NO embedded tab at all: the vector path returns zero rows there,
// so the keyword fallback has to fire and still return session metadata.
const sessC = await request(app.getHttpServer())
  .post('/sessions')
  .set('Authorization', `Bearer ${token}`)
  .send({ name: 'Search C keyword' });
keywordSessionId = sessC.body.id;

const grpC = await request(app.getHttpServer())
  .post(`/sessions/${keywordSessionId}/groups`)
  .set('Authorization', `Bearer ${token}`)
  .send({ name: 'G3' });

await prisma.tab.create({
  data: {
    title: 'Keyboard-only tab',
    url: 'https://pending-c.example.net',
    groupId: grpC.body.id,
  },
});
```

Also change session A's first seeded tab so it *has* an access time (the time-filter tests rely on it):

```ts
const t1 = await prisma.tab.create({
  data: {
    title: 'YouTube',
    url: 'https://youtube.com',
    groupId: grp.body.id,
    lastAccessedAt: new Date(),
  },
  select: { id: true },
});
```

With three uniformly-filled 384-dim embeddings (all `0.1`), the vector distances are effectively tied, so `LIMIT 10` over 3 candidate rows returns all of them — the `expect.arrayContaining` assertions do not depend on row order (see the "query must not depend on tie order" comment inside the test file if this trips).

- [ ] **Step 7: Run the full backend test suite**

Run from `backend/`: `npm test` then `npm run test:e2e`. Expected: unit tests green, e2e green (the 4 original search tests plus the new ones). Also run `npx tsc --noEmit` in `backend/` — expected 0 errors.

- [ ] **Step 8: Commit**

```bash
git add backend/src/search/search.controller.ts backend/src/search/search.service.ts backend/test/search.e2e-spec.ts
git commit -m "feat(backend): add GET /search with optional session and time filters"
```

---

### Task 3: Extension contract — SEARCH message, apiClient, types, handler

**Files:**
- Modify: `extension/src/shared/protocol.ts:36`
- Modify: `extension/src/shared/types.ts` (add `SearchHit` after `BackendTab`)
- Modify: `extension/src/shared/apiClient.ts:30,121-124`
- Modify: `extension/src/background/handlers.ts:587-594`
- Test: `extension/src/shared/apiClient.test.ts`
- Test: `extension/src/background/handlers.test.ts` (add `search` to the mocked apiClient + a test)

**Interfaces:**
- Consumes: `SwResponse` (`{ ok: true, data? } | { ok: false, error }`), `BackendTab`.
- Produces: `SearchHit { id; title; url; sessionId: string; sessionName: string; distance?: number }`; `ApiClient.search(token, { q, sessionId?, since?, until? }): Promise<SearchHit[]>`; protocol `SEARCH { type; q; sessionId?; since?; until? }`. Tasks 4 and 5 use these exact names.

- [ ] **Step 1: Extend the message type**

`extension/src/shared/protocol.ts:36`:

```ts
  | { type: 'SEARCH'; q: string; sessionId?: string; since?: string; until?: string }
```

- [ ] **Step 2: Add the result type**

`extension/src/shared/types.ts`, after the `BackendTab` interface:

```ts
/** One row of /search. sessionId/sessionName are always present (even scoped search returns them). */
export interface SearchHit {
  id: string;
  title: string;
  url: string;
  sessionId: string;
  sessionName: string;
  distance?: number;
}
```

- [ ] **Step 3: Re-point the client at `/search` with optional params**

`extension/src/shared/apiClient.ts` — replace the interface line:

```ts
  search(token: string, params: { q: string; sessionId?: string; since?: string; until?: string }): Promise<SearchHit[]>;
```

and the implementation:

```ts
    search: (token, { q, sessionId, since, until }) => {
      const sp = new URLSearchParams({ q });
      if (sessionId) sp.set('sessionId', sessionId);
      if (since) sp.set('since', since);
      if (until) sp.set('until', until);
      return req<SearchHit[]>(`/search?${sp.toString()}`, { headers: authHeaders(token) });
    },
```

Update the import on line 1 to add `SearchHit`. `URLSearchParams` exists in the service worker and jsdom.

- [ ] **Step 4: Write the failing unit tests**

`extension/src/shared/apiClient.test.ts`, append:

```ts
test('search builds /search with every provided filter and parses hits', async () => {
  const fetchMock = jest.fn().mockResolvedValue(ok([
    { id: 't1', title: 'GitHub', url: 'https://github.com', sessionId: 's1', sessionName: 'Work' },
  ]));
  const client = createApiClient('http://localhost:3000', fetchMock);
  const r = await client.search('tok', { q: 'git', sessionId: 's1', since: '2026-10-01T00:00:00.000Z', until: '2026-10-08T00:00:00.000Z' });
  expect(fetchMock).toHaveBeenCalledWith(
    'http://localhost:3000/search?q=git&sessionId=s1&since=2026-10-01T00%3A00%3A00.000Z&until=2026-10-08T00%3A00%3A00.000Z',
    expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer tok' }) }),
  );
  expect(r).toEqual([{ id: 't1', title: 'GitHub', url: 'https://github.com', sessionId: 's1', sessionName: 'Work' }]);
});

test('search omits absent filters entirely - undefined stays absent, not "undefined"', async () => {
  const fetchMock = jest.fn().mockResolvedValue(ok([]));
  const client = createApiClient('http://localhost:3000', fetchMock);
  await client.search('tok', { q: 'git' });
  expect(fetchMock).toHaveBeenCalledWith(
    'http://localhost:3000/search?q=git',
    expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer tok' }) }),
  );
});
```

`extension/src/background/handlers.test.ts` — add `search` to the mocked `apiClientFor` object (right after `splitGroup`):

```ts
    search: jest.fn().mockResolvedValue([
      { id: 't1', title: 'GitHub', url: 'https://github.com', sessionId: 's1', sessionName: 'S1' },
    ]),
```

and a test:

```ts
test('SEARCH forwards q and the optional filters to the apiClient', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor as jest.Mock;
  const client = m.mock.results[0].value;
  const res = await handleMessage({
    type: 'SEARCH',
    q: 'git',
    sessionId: 's1',
    since: '2026-10-01T00:00:00.000Z',
  });
  expect(client.search).toHaveBeenCalledWith('tok', {
    q: 'git',
    sessionId: 's1',
    since: '2026-10-01T00:00:00.000Z',
    until: undefined,
  });
expect(res).toEqual({ ok: true, data: [{ id: 't1', title: 'GitHub', url: 'https://github.com', sessionId: 's1', sessionName: 'S1' }] });

  jest.clearAllMocks();
  await handleMessage({ type: 'SEARCH', q: 'git' });
  expect(client.search).toHaveBeenCalledWith('tok', { q: 'git', sessionId: undefined, since: undefined, until: undefined });
});
```

- [ ] **Step 5: Run to see them fail**

From `extension/`: `npx jest apiClient handlers`. Expected: the apiClient tests fail (the mock URL is the old `/sessions/:id/search` shape — or, if the tests were added first, the method signature), and the handlers test fails (`search` is not a function on the mocked client).

- [ ] **Step 6: Update the handler**

`extension/src/background/handlers.ts:587-594`:

```ts
      case 'SEARCH': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        const results = await client.search(token, {
          q: msg.q,
          sessionId: msg.sessionId,
          since: msg.since,
          until: msg.until,
        });
        return { ok: true, data: results };
      }
```

- [ ] **Step 7: Run the whole extension Jest suite and tsc**

From `extension/`: `npx jest`, then `npx tsc --noEmit`. Expected: all suites green, tsc 0 errors. From the repo root: `node scripts/check-english.mjs` — clean.

- [ ] **Step 8: Commit**

```bash
git add extension/src/shared/protocol.ts extension/src/shared/types.ts extension/src/shared/apiClient.ts extension/src/background/handlers.ts extension/src/shared/apiClient.test.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): SEARCH message and apiClient support optional session and time filters"
```

---

### Task 4: SearchBar scope switch, time range, session chip

**Files:**
- Modify: `extension/src/manager/SearchBar.tsx`
- Test: `extension/src/manager/SearchBar.test.tsx`
- Modify: `extension/src/shared/i18n/messages.ts` (en + vi catalog, `search.*` block)

**Interfaces:**
- Consumes: `SearchHit` from Task 3, `send` from `./service`, protocol `SEARCH` from Task 3, `t()` from `I18nProvider`.
- Produces: `SearchBar` props change — `onReveal?: (tabId: string, sessionId: string) => void`; the component now sends `SEARCH` with the optional fields. Task 5 consumes the new `onReveal`. Catalog keys: `search.scopeThis`, `search.scopeAll`, `search.rangeAria`, `search.rangeNone`, `search.range24h`, `search.range7d`, `search.range30d` (both locales).

- [ ] **Step 1: Add the catalog keys**

In `extension/src/shared/i18n/messages.ts`, inside the `en` `search.*` block (after `search.revealAria`):

```ts
  'search.scopeThis': 'This session',
  'search.scopeAll': 'All sessions',
  'search.rangeAria': 'Time filter',
  'search.rangeNone': 'Any time',
  'search.range24h': 'Last 24 h',
  'search.range7d': 'Last 7 days',
  'search.range30d': 'Last 30 days',
```

and in the `vi` block the same **7** keys (key order does not matter, key presence must match — `catalogParity.test.ts`):

```ts
  'search.scopeThis': 'Phiên này',
  'search.scopeAll': 'Tất cả phiên',
  'search.rangeAria': 'Lọc theo thời gian',
  'search.rangeNone': 'Mọi lúc',
  'search.range24h': '24 giờ qua',
  'search.range7d': '7 ngày qua',
  'search.range30d': '30 ngày qua',
```

- [ ] **Step 2: Write the failing UI tests**

`extension/src/manager/SearchBar.test.tsx`, append:

```ts
test('default scope stays the current session, with no time filter', async () => {
  const calls: unknown[] = [];
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    calls.push(m);
    cb?.({ ok: true, data: [] });
    return true;
  });
  render(<SearchBar sessionId="s1" />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'git' } });
  await waitFor(() => {
    const search = calls.find((m) => (m as any)?.type === 'SEARCH') as any;
    expect(search).toMatchObject({ q: 'git', sessionId: 's1' });
    expect(search.since).toBeUndefined();
    expect(search.until).toBeUndefined();
  });
});

test('switching the scope to All sessions drops sessionId from the message', async () => {
  const calls: unknown[] = [];
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    calls.push(m);
    cb?.({ ok: true, data: [] });
    return true;
  });
  render(<SearchBar sessionId="s1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Tất cả phiên' }));
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'git' } });
  await waitFor(() => {
    const search = calls.find((m) => (m as any)?.type === 'SEARCH') as any;
    expect(search).toMatchObject({ q: 'git' });
    expect(search.sessionId).toBeUndefined();
  });
});

test('a range selection sends since = now - N as an ISO string, keeping the session scope', async () => {
  const calls: unknown[] = [];
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    calls.push(m);
    cb?.({ ok: true, data: [] });
    return true;
  });
  render(<SearchBar sessionId="s1" />);
  fireEvent.change(screen.getByRole('combobox', { name: 'Lọc theo thời gian' }), {
    target: { value: '24h' },
  });
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'git' } });
  await waitFor(() => {
    const search = calls.find((m) => (m as any)?.type === 'SEARCH') as any;
    expect(typeof search.since).toBe('string');
    const sinceMs = new Date(search.since).getTime();
    expect(sinceMs).toBeGreaterThan(Date.now() - 24 * 3600_000 - 5_000);
    expect(sinceMs).toBeLessThanOrEqual(Date.now());
    expect(search.sessionId).toBe('s1');
  });
});

test('a cross-session result shows its session chip and its click calls onReveal(tabId, sessionId)', async () => {
  const onReveal = jest.fn();
  mockSend(() => [
    { id: 't9', title: 'Wiki', url: 'https://wiki.example.com', sessionId: 's2', sessionName: 'Research' },
  ]);
  render(<SearchBar sessionId="s1" onReveal={onReveal} />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'wiki' } });
  expect(await screen.findByText('Wiki')).toBeInTheDocument();
  expect(screen.getByText('Research')).toHaveClass('search-session');
  fireEvent.click(screen.getByText('Wiki'));
  expect(onReveal).toHaveBeenCalledWith('t9', 's2');
});
```

The strips above reuse the file's existing `mockSend` helper and the vi default locale (`Tìm tab`, `Tất cả phiên`, `Lọc theo thời gian`).

- [ ] **Step 3: Run to see them fail**

From `extension/`: `npx jest SearchBar`. Expected: the new tests fail (no controls rendered, `onReveal` called with one arg, no `since`).

- [ ] **Step 4: Implement the SearchBar changes**

In `extension/src/manager/SearchBar.tsx`:

- Local `SearchHit` type becomes an alias of the shared one:

```ts
import type { SearchHit } from '../shared/types';
```

(remove the local `type SearchHit = {...}` line).

- New props signature:

```ts
export function SearchBar({
  sessionId,
  session,
  onReveal,
  inputRef,
}: {
  sessionId: string;
  session?: BackendSession | null;
  onReveal?: (tabId: string, sessionId: string) => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
```

- New state after `q`:

```ts
  const [scope, setScope] = useState<'session' | 'all'>('session');
  const [range, setRange] = useState<'none' | '24h' | '7d' | '30d'>('none');
```

- Build the message in the debounced effect:

```ts
    const handle = window.setTimeout(() => {
      setStatus('searching');
      const msg: { type: 'SEARCH'; q: string; sessionId?: string; since?: string } = {
        type: 'SEARCH',
        q: value,
        ...(scope === 'all' ? {} : { sessionId }),
        ...(range === 'none' ? {} : { since: new Date(Date.now() - RANGE_MS[range]).toISOString() }),
      };
      send(msg)
```

with a module-level map next to the types:

```ts
const RANGE_MS = { '24h': 24 * 3600_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000 } as const;
```

and add `scope`, `range` to the effect dependency array `}, [q, sessionId, scope, range]);`.

- The result row click (line ~115):

```ts
                  onClick={() => onReveal?.(r.id, r.sessionId)}
```

and the session chip inside the `<li>`, between the link and the distance:

```tsx
                {scope === 'all' && r.sessionName && (
                  <span className="search-session" title={r.sessionName}>{r.sessionName}</span>
                )}
```

- The two controls, between the input and the status block:

```tsx
      <div className="search-controls">
        <div className="search-scope" role="group" aria-label={t('search.aria')}>
          <button
            type="button"
            aria-pressed={scope === 'session'}
            onClick={() => setScope('session')}
          >
            {t('search.scopeThis')}
          </button>
          <button
            type="button"
            aria-pressed={scope === 'all'}
            onClick={() => setScope('all')}
          >
            {t('search.scopeAll')}
          </button>
        </div>
        <select
          className="search-range"
          aria-label={t('search.rangeAria')}
          value={range}
          onChange={(e) => setRange(e.target.value as typeof range)}
        >
          <option value="none">{t('search.rangeNone')}</option>
          <option value="24h">{t('search.range24h')}</option>
          <option value="7d">{t('search.range7d')}</option>
          <option value="30d">{t('search.range30d')}</option>
        </select>
      </div>
```

- [ ] **Step 5: Run the suite and update the old fixtures, re-run**

From `extension/`: `npx jest SearchBar`. Expected: all SearchBar tests green (existing ones keep passing — scope/copy defaults preserve them; the 'clicking the name → onReveal(tabId)' test must be updated to expect the second argument, since the handler now takes `(tabId, sessionId)`):

```ts
  expect(onReveal).toHaveBeenCalledWith('t1', 's1');  // scoped results carry the active session id
```

Hmm — reconcile: the mock returns `{ id: 't1', title: 'GitHub', url: 'https://github.com' }` without `sessionId`/`sessionName`. That would render `r.sessionId` as `undefined` in the click handler. **Update that test's fixture** to send `sessionId: 's1', sessionName: 'S1'`, because the real backend always returns them (Task 2). The click assertion then reads:

```ts
  expect(onReveal).toHaveBeenCalledWith('t1', 's1');
```

Also update the existing favicon test's fixtures and the `style`/`class` helpers in the two older tests to include `sessionId`/`sessionName` on every canned hit (only the fields this component reads — `sessionName` is only rendered when `scope === 'all'`, so the older tests remain green without it; the click test is the one that needs `sessionId`).

- [ ] **Step 6: Run the whole extension suite, tsc, and the guard**

From `extension/`: `npx jest`, `npx tsc --noEmit`, then from the repo root `node scripts/check-english.mjs`. Expected: all green, tsc 0, guard clean.

- [ ] **Step 7: Commit**

```bash
git add extension/src/manager/SearchBar.tsx extension/src/manager/SearchBar.test.tsx extension/src/shared/i18n/messages.ts
git commit -m "feat(extension): search scope switch, time range and session chip in the search bar"
```

---

### Task 5: App switches session then reveals for cross-session hits

**Files:**
- Modify: `extension/src/manager/App.tsx:293-300`
- Test: `extension/src/manager/App.test.tsx`

**Interfaces:**
- Consumes: the `onReveal(tabId, sessionId)` prop from Task 4, `activeId`/`setActiveId`, `session`/`setSession`, `reveal`/`setReveal` in `App`.
- Produces: the cross-session click behaviour — the active session becomes the result's session, then the existing group-mount reveal flash runs on the arrived rows.

- [ ] **Step 1: Write the failing App test**

`extension/src/manager/App.test.tsx`, inside a new top-level test (after the rail describe block):

```ts
test('clicking a cross-session search result switches the active session, then reveals the row', async () => {
  const redirect = {
    id: 'tb',
    title: 'Wiki',
    url: 'https://wiki.example.com',
    sessionId: 's2',
    sessionName: 'Research',
  };
  const sessionB = {
    id: 's2',
    name: 'Research',
    updatedAt: 1758412800000,
    groups: [
      {
        id: 'g2',
        name: 'Reading',
        tabs: [{ id: 'tb', title: 'Wiki', url: 'https://wiki.example.com', groupId: 'g2' }],
      },
    ],
  };
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: sessionB });
    else if (msg.type === 'SEARCH') cb?.({ ok: true, data: [redirect] });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  const input = await screen.findByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'wiki' } });
  fireEvent.click(await screen.findByText('Wiki'));

  // The session switched: the detail header now shows the target session's name.
  await screen.findByText('Research');
  // The reveal fired on the arrived session: the owning group auto-expanded and the row flashed.
  await waitFor(() => {
    const row = document.querySelector('[data-tab-id="tb"]');
    expect(row?.closest('.tab-row')?.classList.contains('flash')).toBe(true);
  });
});
```

Note `twoSessionsState()` (already defined in the file) lists `s2` as 'Research', so `state.sessions` already names it; the mock `GET_SESSION` returns `sessionB` for any id, which is fine for this test.

- [ ] **Step 2: Run to see it fail**

From `extension/`: `npx jest App`. Expected: the new test fails (the click calls `onReveal(tabId, undefined)` → `setReveal` only, no session switch — the header never shows `Research`).

- [ ] **Step 3: Implement the switch-then-reveal handler**

`extension/src/manager/App.tsx:293-300`:

```tsx
                onReveal={(tabId, fromSessionId) => {
                  if (fromSessionId && fromSessionId !== activeId) setActiveId(fromSessionId);
                  setReveal({ tabId, at: Date.now() });
                }}
```

The order matters: `setActiveId` triggers the `GET_SESSION` effect for the new session; the `GroupRow` reveal effect (deps `[revealTabId, revealNonce, group]`) runs on the new session's rows as they mount, auto-expands the group and flashes the row. A same-session hit (`fromSessionId === activeId`, or `undefined`) behaves exactly as today.

- [ ] **Step 4: Run the suite and the whole chain**

From `extension/`: `npx jest App`, then `npx jest`, `npx tsc --noEmit`, and from the repo root `node scripts/check-english.mjs`. Expected: all green, tsc 0, guard clean.

- [ ] **Step 5: Commit**

```bash
git add extension/src/manager/App.tsx extension/src/manager/App.test.tsx
git commit -m "feat(extension): switch to the result session before revealing a cross-session hit"
```

---

### Task 6: E2E — real browser, real backend, both scopes and the time filter

**Files:**
- Create: `extension/e2e/search.spec.ts`
- Modify: `docs/AGENTS.md` (History block for this round)
- Modify: `docs/superpowers/plans/2026-10-01-feature-roadmap.md` (P4 status)
- Docs: `.superpowers/sdd/2026-10-08-cross-session-search/progress.md`

**Interfaces:**
- Consumes: the real backend (Docker `:3000`), the real ai-service embed (part of the compose stack), the extension `dist/` build, the E2E harness conventions from `e2e/maintenance.spec.ts` (fresh mkdtemp profile, popup-page login, manager page).
- Produces: proof that the shipped feature works in a real browser, and the round's docs/ledger close.

- [ ] **Step 1: Verify the stack, then write the failing spec**

Ensure the backend is serving current source:

```bash
docker compose up -d --build backend
```

(If the image takes >7 min to build, the follow-up `docker compose up -d` alone recreates the container — the backend has no source mount.)

Create `extension/e2e/search.spec.ts`:

```ts
import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync } from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API = 'http://localhost:3000';

async function api(p: string, init?: RequestInit) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers ?? {}) };
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body };
}

/**
 * The P4 chain in one real browser against the real backend. Two real sessions are seeded
 * through the sync endpoint - the active one (two tabs) and a second one the user is not
 * looking at (one tab). The spec then proves, in order:
 *  1. the default scope searches only the active session (no cross-session result);
 *  2. toggling to All sessions surfaces the other session's tab, with its session-name chip;
 *  3. the 24h range hides a tab that was last accessed 40 days ago but keeps a recent one;
 *  4. clicking the cross-session result switches the active session and reveals (scrolls+flashes) the row.
 * No result is planted in storage or mocked in the browser: the sequence only passes if the
 * real service worker, real backend and real pgvector search agree.
 */
test('cross-session search: scope switch, time filter, and switch-then-reveal', async () => {
  test.setTimeout(180_000);

  const uid = Date.now();
  const email = `search_up_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };

  const sessA = await api('/sessions', { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Main' }) });
  expect(sessA.status).toBe(201);
  const sidA = (sessA.body as { id: string }).id;

  const sessB = await api('/sessions', { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Research notes' }) });
  expect(sessB.status).toBe(201);
  const sidB = (sessB.body as { id: string }).id;

  const nowIso = new Date().toISOString();
  const fortyDaysAgo = new Date(Date.now() - 40 * 86_400_000).toISOString();
  const syncA = await api(`/sessions/${sidA}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      tabs: [
        { title: 'Recent article', url: 'https://example.com/recent-article', lastAccessedAt: nowIso },
        { title: 'Aged article', url: 'https://example.com/aged-article', lastAccessedAt: fortyDaysAgo },
      ],
    }),
  });
  expect(syncA.status).toBe(200);
  const syncB = await api(`/sessions/${sidB}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      tabs: [{ title: 'Cornerstone research', url: 'https://research.example.com/cornerstone', lastAccessedAt: nowIso }],
    }),
  });
  expect(syncB.status).toBe(200);

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-search-'));
  const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: false,
    reducedMotion: 'reduce',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 1280, height: 800 },
  });

  try {
    const [sw] = context.serviceWorkers();
    const worker = sw ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }));
    const extId = new URL(worker.url()).host;

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extId}/src/popup/index.html`);
    const login = await popup.evaluate(
      async ({ email, password }) =>
        new Promise<any>((r) => chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, r)),
      { email, password },
    );
    expect(login).toMatchObject({ ok: true });

    const manager = await context.newPage();
    const pageErrors: string[] = [];
    manager.on('pageerror', (e) => pageErrors.push(e.message));
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });

    const search = manager.locator('.search-bar input');

    // 1. Default scope: the current session only. "article" exists only in session A, so the
    // other session's tab must never appear in the results.
    await search.fill('article');
    await manager.locator('.search-results').waitFor({ timeout: 15_000 });
    await expect(manager.locator('.search-results li', { hasText: 'Recent article' })).toBeVisible();
    await expect(manager.locator('.search-results li', { hasText: 'Cornerstone research' })).toHaveCount(0);

    // 2. Switch to All sessions (debounced re-search), then the other session appears with
    // its session-name chip.
    await manager.getByRole('button', { name: 'Tất cả phiên' }).click();
    await search.fill('cornerstone');
    await expect(manager.locator('.search-results li', { hasText: 'Cornerstone research' })).toBeVisible({ timeout: 15_000 });
    await expect(manager.locator('.search-results .search-session')).toContainText('Research notes');

    // 3. The 24h range hides the 40-day-old tab and keeps the recent one (scope stays All).
    await manager.getByRole('combobox', { name: 'Lọc theo thời gian' }).selectOption('24h');
    await search.fill('article');
    await manager.locator('.search-results').waitFor({ timeout: 15_000 });
    await expect(manager.locator('.search-results li', { hasText: 'Recent article' })).toBeVisible();
    await expect(manager.locator('.search-results li', { hasText: 'Aged article' })).toHaveCount(0);

    // 4. Back to Any time, search the other session's tab and click its title button: the
    // active session switches (header collapses to only that session's groups) and the row is
    // revealed (the flash class appears on the data-tab-id row).
    await manager.getByRole('combobox', { name: 'Lọc theo thời gian' }).selectOption('none');
    await search.fill('cornerstone');
    await expect(manager.locator('.search-results li', { hasText: 'Cornerstone research' })).toBeVisible({ timeout: 15_000 });
    await manager.locator('.search-results li', { hasText: 'Cornerstone research' }).locator('.search-title').click();

    const row = manager.locator('[data-tab-id]', { hasText: 'Cornerstone research' });
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(row).toHaveClass(/flash/);

    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});
```

Note on the fill/select race: the search box debounces 250 ms, so each `fill` is followed by waiting for `.search-results` — the spec never asserts on a stale pending request.

- [ ] **Step 2: Build and run the spec against the real stack**

From `extension/`: `npm run build`, then `npx playwright test e2e/search.spec.ts`. Expected: the spec initially fails at step 2 or 3 — the exact failure depends on the DB state; read the output, do not guess. If `docker compose ps` shows the backend image was built from pre-P4 source (no source mount), rebuild it (`docker compose up -d --build backend`) and re-run rather than debugging a stale container again.

- [ ] **Step 3: Fix, rebuild, re-run until green**

Iterate: adjust the spec or the code until `npx playwright test e2e/search.spec.ts` passes. Keep the planted data ASCII, assert on shapes not on exact distances, and never pin `distance` values (real embeddings differ per run).

- [ ] **Step 4: Mutation-proof the reveal path**

Temporarily change `App.tsx` line ~295 `if (fromSessionId && fromSessionId !== activeId) setActiveId(fromSessionId);` to `if (fromSessionId && fromSessionId !== activeId) { /* no-op */ }`, rebuild, and run the spec — expect it to fail at step 4 (the row never mounts). Revert, rebuild, run again — expect green. Read both outputs.

- [ ] **Step 5: Run the full verification chain**

From `extension/`: `npx jest`, `npx tsc --noEmit`, `npm run build`, `npx playwright test`. From `backend/`: `npm test`, `npm run test:e2e`, `npx tsc --noEmit`. From the repo root: `node scripts/check-english.mjs` then `node scripts/check-english.test.mjs`. Expected: every command green with read output; `git diff --stat -- backend` shows only the search + prisma files from Tasks 1-2, `ai-service` untouched.

- [ ] **Step 6: Close the docs and ledger**

- `.superpowers/sdd/2026-10-08-cross-session-search/progress.md`: mark every task done, add the Task 1 numbers as recorded, note the rulings (which became ledger rulings and which were plan-vs-code fixes), and note the e2e mutations shown in Step 4.
- `docs/AGENTS.md`: append a `History of the 2026-10-08 cross-session search round (P4) ...` block under the existing History sections — one line per notable ruling (P4-D1 additive route, P4-D3 null-time semantics, P4-D6 switch-then-reveal, P4-D8 measured/no-AN-index) with the task counts from Step 5, the same shape as the P3/maintenance-live blocks. Update the intro `## Owed / not done yet` paragraph: P4 moves from "specced but no task-level plan" to COMPLETED (keep P5 as the remaining specced item).
- `docs/superpowers/plans/2026-10-01-feature-roadmap.md`: P4 section — mark the tasks done, fill the Outcome, and point the plan path at `2026-10-08-cross-session-search.md`.

- [ ] **Step 7: Commit the docs**

```bash
git add docs/AGENTS.md docs/superpowers/plans/2026-10-01-feature-roadmap.md .superpowers/sdd/2026-10-08-cross-session-search/progress.md
git commit -m "docs(P4): close the cross-session search round and the ledger"
```

---

## Self-Review

**Spec coverage:** P4-D1 rate (Task 2, wrapper kept) ✓; D2 ownership + user scope (Task 2) ✓; D3 since/until/null semantics (Task 2 e2e), 400 inverted range (Task 2) ✓; D4 sessionName/sessionId on every hit + vector-only distance (Tasks 2-3) ✓; D5 LIMIT 10 unchanged (Task 2 keeps 10) ✓; D6 switch-then-reveal (Tasks 4-6) ✓; D7 defaults + shortcuts as `since` only (Task 4) ✓; D8 measurement + conditional index (Task 1) ✓; D9 no tab activation (unchanged interaction, no task needed) ✓; D10 protocol/client both sides same branch (Task 3) ✓; D11 plain-vi catalog keys (Task 4) ✓. Non-goal "no ANN index" — Task 1 gate only ever adds `lastAccessedAt` ✓.

**Placeholder scan:** every step carries concrete code; the only "if" in the plan is the Task 1 decision gate, which is an explicit spec decision, not a placeholder. Task 4 step 5 names the exact fixture change needed (`sessionId`/`sessionName` on canned hits) rather than "make the tests pass".

**Type consistency:** `SearchHit` (types.ts) ↔ `SearchRow` (service) match field-for-field; `apiClient.search` params key order/names match the service DTO (`q, sessionId, since, until`); the `SEARCH` message carries the same four; `onReveal(tabId, sessionId)` is used identically in SearchBar (Task 4) and App (Task 5); catalog keys are listed once with both locales and match `catalogParity` key-set equality.

**Review Focus:** every line in the section above maps to a concrete test in Tasks 2-5, and Step 6 in Task 4 plus Step 4 in Task 6 surrogate-check the two most fragile behaviours (undefined-param URL, switch-then-reveal).
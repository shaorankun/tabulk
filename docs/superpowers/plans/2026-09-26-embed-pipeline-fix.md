# Fix Pipeline Embed + Distinguishing AI/fallback Split — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put the embed worker into docker-compose (always running) so that tabs get embedded and the AI split really works; and return `mode: 'ai' | 'keyword'` in the split response so the UI can tell AI from fallback.

**Architecture:** Add a `worker` service (the same ai-service image) to compose + an `INTERNAL_API_KEY` override shared by backend/worker. The backend `POST /groups/:id/split` changes the response to `{ session, mode }`; the extension syncs the contract and shows the mode in a toast. No queue layout change, no ai-service API change.

**Tech Stack:** docker-compose, NestJS (backend), TypeScript React (extension), Vitest/Jest TDD.

**Spec:** `docs/superpowers/specs/2026-09-26-embed-pipeline-fix-design.md`

## Global Constraints

- Changing the `/groups/:id/split` response contract → backend + extension must be updated at the same time (the AGENTS.md rule).
- The `INTERNAL_API_KEY` in compose = the single source of truth; the default is ≥ 32 chars.
- The worker in compose must call the backend by its service name (`http://backend:3000`), not `localhost`.
- Do not change the ai-service `/cluster`, `/embed` — only add the worker service + backend/extension.
- Mode: `'ai'` when the `/cluster` branch succeeds and `targets.length > 0`; `'keyword'` when it falls through to `splitByKeyword` (including when the AI returns all label 0).
- Keep the test/label names in the existing style (Vietnamese descriptions by preference, `describe/it`).

## Review Focus

- Split on a group with no vector tabs → `mode: 'keyword'`, do NOT throw a 500 (the fallback works).
- The AI cluster returns all label 0 (empty targets) → the keyword fallback, `mode: 'keyword'`, no error thrown.
- The AI cluster succeeds (the labels contain both 0 and 1) → `mode: 'ai'`, the label=1 tabs are moved.
- The response shape must include both `{ session, mode }` — both sides parse the same shape.
- Compose: backend + worker use exactly 1 key — validate with `docker compose config`.

---

### Task 1: Backend — `split()` returns `{ session, mode }`

**Files:**
- Modify: `backend/src/groups/groups.service.ts` (`split()` method, lines 47-104)
- Test: `backend/src/groups/groups.service.spec.ts`

**Interfaces:**
- Produces: `split(groupId, userId) → Promise<{ session: BackendSession; mode: 'ai' | 'keyword' }>`

- [ ] **Step 1: Write failing tests** — update `groups.service.spec.ts`:

Update the 4 existing tests that assert `result.id` → assert `result.session.id` (because it now returns a nested object):

```ts
// test "tạo group mới + move tab label=1, trả session"
expect(result.mode).toBe('ai');
expect(result.session.id).toBe('s1');

// test "ai cluster lỗi (network) → keyword fallback..."
expect(result.mode).toBe('keyword');
expect(result.session.id).toBe('s1');

// test "không embed + group đủ 2 tab → vẫn tách keyword thay vì 409"
expect(result.mode).toBe('keyword');
expect(result.session.id).toBe('s1');

// test "mọi tab đều chứa keyword → tách đôi theo nửa, tên 'Tach N'"
expect(result.mode).toBe('keyword');
expect(result.session.id).toBe('s1');
```

Add 2 new tests at the end of the describe:

```ts
it('ai cluster trả toàn label 0 → fallback keyword, mode keyword', async () => {
  prisma.group.findUnique.mockResolvedValue(group);
  prisma.group.create.mockResolvedValue({ id: 'g2', name: 'prisma', sessionId: 's1' });
  prisma.tab.findMany.mockResolvedValue([
    { id: 't1', title: 'Prisma getting started', groupId: 'g1' },
    { id: 't2', title: 'Prisma relations guide', groupId: 'g1' },
    { id: 't3', title: 'React context', groupId: 'g1' },
  ]);
  (http.post as ReturnType<typeof vi.fn>).mockReturnValueOnce(
    of({ data: { labels: [0, 0, 0], names: ['', ''] } }),
  );

  const result = await service.split('g1', 'u1');

  expect(result.mode).toBe('keyword');
  expect(prisma.group.create).toHaveBeenCalledWith({ data: { name: 'prisma', sessionId: 's1' } });
});

it('ai cluster thành công (labels 0/1) → mode ai, move tab label=1', async () => {
  prisma.group.findUnique.mockResolvedValue(group);
  prisma.group.create.mockResolvedValue({ id: 'g2', name: 'hooks', sessionId: 's1' });

  const result = await service.split('g1', 'u1');

  expect(result.mode).toBe('ai');
  expect(prisma.tab.update).toHaveBeenCalledTimes(2);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run (trong `backend/`): `npx vitest run src/groups/groups.service.spec.ts --passWithNoTests`
Expected: FAIL — `result.mode` undefined, `result.session` undefined.

- [ ] **Step 3: Implement** — edit `backend/src/groups/groups.service.ts`:

```ts
let mode: 'ai' | 'keyword' = 'keyword';

// inside the rows.length >= 2 branch + a successful try + targets.length > 0:
if (targets.length > 0) {
  mode = 'ai';
}
// (place it after targets is determined from the cluster, before the if (targets.length === 0) block)

// end of the method:
return { session: (await this.sessions.findOne(group.sessionId, userId)), mode };
```

Detail: the current block is `if (targets.length === 0) { ... splitByKeyword ... }` → after the fallback assigns targets/groupName, `mode` stays `'keyword'` (the default) — only set `mode = 'ai'` when the cluster branch gets usable targets. The final return changes from `return this.sessions.findOne(...)` to `return { session, mode }`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/groups/groups.service.spec.ts --passWithNoTests`
Expected: PASS — all the `GroupsService.split` tests.

- [ ] **Step 5: Run full backend unit suite**

Run: `npm run test`
Expected: PASS (12/12 before, no other test breaks — `sessions.findone` still returns the same shape, only `split` changes).

- [ ] **Step 6: Commit**

```bash
git add backend/src/groups/groups.service.ts backend/src/groups/groups.service.spec.ts
git commit -m "feat(backend): split tra { session, mode } phan biet ai vs keyword fallback"
```

---

### Task 2: Backend — e2e assert `{ session, mode }`

**Files:**
- Test: `backend/test/split.e2e-spec.ts`
- Modify: `backend/src/groups/groups.controller.ts` (only if needed — the response comes through the DTO/at the end of the service)

**Interfaces:**
- Consumes: `split()` returns `{ session, mode }` (Task 1)
- Produces: an e2e that guarantees the wire-format shape.

- [ ] **Step 1: Write failing test** — add a test to `split.e2e-spec.ts` (in the existing describe):

```ts
it('group đủ tab nhưng không embedding → tách keyword, response có mode keyword', async () => {
  const sess = await request(app.getHttpServer()).post('/sessions')
    .set('Authorization', `Bearer ${token}`).send({ name: 'split keyword' });
  const grp = await request(app.getHttpServer())
    .post(`/sessions/${sess.body.id}/groups`)
    .set('Authorization', `Bearer ${token}`).send({ name: 'kw' });
  // create 3 tabs via the create-tab API (no real embedding needed — the embedding queryRaw returns [] → keyword fallback)
  for (const t of [{ title: 'React hooks guide', url: 'https://react.dev/hooks' },
    { title: 'React state guide', url: 'https://react.dev/state' },
    { title: 'Prisma schema', url: 'https://prisma.io/schema' }]) {
    await request(app.getHttpServer())
      .post(`/groups/${grp.body.id}/tabs`)
      .set('Authorization', `Bearer ${token}`).send(t);
  }
  const res = await request(app.getHttpServer())
    .post(`/groups/${grp.body.id}/split`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  expect(res.body.mode).toBe('keyword');
  expect(res.body.session).toHaveProperty('id');
  expect(res.body.session).toHaveProperty('groups');
});
```

- [ ] **Step 2: Run to verify it fails**

Run (trong `backend/`): `npx vitest run --config vitest.config.e2e.ts test/split.e2e-spec.ts`
Expected: FAIL — `res.body.mode` undefined (the backend does not return the mode yet) OR 409 (the created tabs have no embedding → <2 vector tabs → does the fallback still run keyword for the non-embedded tabs? — see the Step 3 note).

> Note: the e2e currently runs the real AppModule (dev DB). The `rows.length >= 2` branch depends on embedding IS NOT NULL — the newly created tabs do NOT have an embedding yet (the worker is outside the e2e). QueryRaw returns `[]` → skip the AI → `splitByKeyword(groupId)` runs on `prisma.tab.findMany` (all the group tabs, no embedding filter) → it succeeds if there are ≥ 2 tabs. So after creating 3 tabs, the keyword fallback can run → `mode: 'keyword'`, 200.

- [ ] **Step 3: Implement** — edit `backend/src/groups/groups.controller.ts` if needed (the response does not wrap a DTO → it returns the object straight from the service, nothing changes). Only edit it if the test still fails for another reason; fundamentally Task 1 has already finished the shape.

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run --config vitest.config.e2e.ts test/split.e2e-spec.ts`
Expected: PASS.

- [ ] **Step 5: Run full e2e suite**

Run: `npm run test:e2e`
Expected: PASS (56/56 → 57/57).

- [ ] **Step 6: Commit**

```bash
git add backend/test/split.e2e-spec.ts
git commit -m "test(backend): split keyword fallback tra mode trong e2e"
```

---

### Task 3: Extension — contract `{ session, mode }`

**Files:**
- Modify: `extension/src/shared/apiClient.ts` (interface + `splitGroup`, lines 15-32, 143-147)
- Modify: `extension/src/background/handlers.ts` (`GROUP_SPLIT` case, lines 401-409)
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: the new `SplitResult` type
- Produces: `splitGroup(): Promise<SplitResult>`; `GROUP_SPLIT → { ok: true, data: { session, mode } }`

- [ ] **Step 1: Write failing test** — edit the GROUP_SPLIT test in `handlers.test.ts` (lines 267-277):

```ts
test('GROUP_SPLIT gọi apiClient.splitGroup và trả { session, mode }', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.splitGroup as jest.Mock).mockResolvedValueOnce({
    session: { id: 's1', name: 'S', updatedAt: 0, groups: [] },
    mode: 'ai',
  });
  (chrome.storage.local.set as jest.Mock).mockClear();
  const res = await handleMessage({ type: 'GROUP_SPLIT', sessionId: 's1', groupId: 'g1' });
  expect(res).toEqual({
    ok: true,
    data: { session: { id: 's1', name: 'S', updatedAt: 0, groups: [] }, mode: 'ai' },
  });
  expect(client.splitGroup).toHaveBeenCalledWith('tok', 's1', 'g1');
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});
```

- [ ] **Step 2: Run to verify it fails**

Run (trong `extension/`): `npx jest src/background/handlers.test.ts`
Expected: FAIL — client.splitGroup is a jest.fn() returning undefined → the mock is not the right JSON, or the data shape is missing session/mode.

> Check the current file at line 24: `splitGroup: jest.fn().mockResolvedValue({ ... })` — see what shape is being mocked. If the mock returns a bare session (no wrapper), the mock in the top-level beforeEach must be fixed (read the file before editing — other tests may depend on it).

- [ ] **Step 3: Implement** — edit `apiClient.ts`:

```ts
export interface SplitResult {
  session: BackendSession;
  mode: 'ai' | 'keyword';
}
```

Interface ApiClient: `splitGroup(token, sessionId, groupId): Promise<SplitResult>;`
Method: `splitGroup: (token, _sessionId, groupId) => req<SplitResult>(`/groups/${groupId}/split`, { method: 'POST', headers: authHeaders(token) }),`

Edit the GROUP_SPLIT case in `handlers.ts`:

```ts
const { session, mode } = await client.splitGroup(token, msg.sessionId, msg.groupId);
await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
return { ok: true, data: { session, mode } };
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx jest src/background/handlers.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/src/shared/apiClient.ts extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): splitGroup tra { session, mode } dong bo contract backend"
```

---

### Task 4: Extension — the UI shows the mode in a toast when splitting

**Files:**
- Modify: `extension/src/manager/GroupRow.tsx` (split onConfirm, lines 176-180)
- Test: `extension/src/manager/GroupRow.test.tsx` (the successful-split test, lines 43-60)

**Interfaces:**
- Consumes: `send({ type: 'GROUP_SPLIT', ... })` returning `{ ok: true, data: { session, mode } }`
- Produces: a toast that tells AI from keyword.

- [ ] **Step 1: Write failing test** — edit the successful-split test (lines 43-60). The mock currently returns `cb?.({ ok: true })`. Change it to:

```ts
test('Split nút → dialog → xác nhận → GROUP_SPLIT + toast hiện mode', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    void m;
    cb?.({ ok: true, data: { session: {}, mode: 'ai' } } as unknown as { ok: boolean });
    return true;
  });
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /split|t.i t.ch|tự tách/i }));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /tách/i }));
  });
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'GROUP_SPLIT', sessionId: 's1', groupId: 'g1' }),
    expect.any(Function),
  );
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(document.body.querySelector('[data-toast-root] .toast')).toHaveTextContent(/đã tách/i);
  expect(document.body.querySelector('[data-toast-root] .toast')).toHaveTextContent(/AI/i);
});
```

Keep the "Split thất bại" test (lines 63+, mock `cb?.({ ok: false, error: '...' })`) as is — the error toast does not change.

- [ ] **Step 2: Run to verify it fails**

Run (in `extension/`): `npx jest src/manager/GroupRow.test.tsx`
Expected: FAIL — the toast does not contain the text "AI".

- [ ] **Step 3: Implement** — edit the onConfirm in `GroupRow.tsx`:

```ts
onConfirm: () =>
  void send({ type: 'GROUP_SPLIT', sessionId, groupId: group.id }).then((res) => {
    if (res.ok) {
      const modeLabel = res.data?.mode === 'ai' ? 'AI' : 'keyword';
      toast(`Đã tách group "${group.name}" (${modeLabel})`, 'success');
    } else toast(res.error ?? 'Split failed', 'error');
  }),
```

> Note: `res.data` is typed from the `send` wrapper — check the exact shape (`data: { session, mode }`) that is broadcast out. If `send` returns `{ ok, data }` directly, use `res.data.mode`. Check the type of the `send` helper in `service.ts`.

- [ ] **Step 4: Run to verify it passes**

Run: `npx jest src/manager/GroupRow.test.tsx`
Expected: PASS.

- [ ] **Step 5: Run full extension test suite**

Run (in `extension/`): `npx jest`
Expected: PASS (155/155 → 155/155 if only the old test changed; report the real number).

- [ ] **Step 6: Build + commit**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS (0 type errors, dist built).

```bash
git add extension/src/manager/GroupRow.tsx extension/src/manager/GroupRow.test.tsx
git commit -m "feat(extension): toast phan biet mode AI vs keyword khi split"
```

---

### Task 5: docker-compose — the `worker` service + a shared `INTERNAL_API_KEY`

**Files:**
- Modify: `docker-compose.yml`
- Verify: `docker compose config` (do not run up in this task)

**Interfaces:**
- Produces: a `worker` service (the ai-service image, running the worker); backend + worker share the same `INTERNAL_API_KEY`.

- [ ] **Step 1: (no automated test — validating the config is the verification itself)** — edit `docker-compose.yml`:

In `services.backend.environment`, add:
```yaml
      INTERNAL_API_KEY: ${INTERNAL_API_KEY:-change-me-in-production-min-32-chars}
```

Add the new service after `ai-service`:
```yaml
  worker:
    build:
      context: ./ai-service
    command: ["python", "-m", "worker"]
    restart: unless-stopped
    environment:
      REDIS_URL: redis://redis:6379
      BACKEND_URL: http://backend:3000
      INTERNAL_API_KEY: ${INTERNAL_API_KEY:-change-me-in-production-min-32-chars}
      QUEUE_NAME: embed-jobs
      MODEL_NAME: sentence-transformers/all-MiniLM-L6-v2
      WORKER_RETRY_MAX: 3
    depends_on:
      - redis
      - backend
```

> Note: the ai-service image (`./ai-service/Dockerfile`) already COPYs `worker.py` + `config.py` — config.py reads the env (pydantic-settings) → the env vars in compose override the `.env` file (if there is one). By default `config.py` does not need `.env` for the values above.

- [ ] **Step 2: Validate config**

Run (repo root): `docker compose config`
Expected: (1) the `worker` service appears in the output; (2) `worker.environment.INTERNAL_API_KEY` == `backend.environment.INTERNAL_API_KEY` (the same default `${INTERNAL_API_KEY:-change-me-in-production-min-32-chars}` when the root env var is not set).

- [ ] **Step 3: Verify the backend env has no clash**

Run: `docker compose config` → grep the `INTERNAL_API_KEY` line in both `backend` and `worker`. Expected: 2 identical lines.

- [ ] **Step 4: Optional smoketest (mark it as manual)** — the user runs it later:

```bash
docker compose up -d redis worker
docker compose ps   # worker Up
```

Verify: the worker log does not crash (`docker compose logs worker --tail 20`), and afterwards the new tabs get embedded gradually (check that the embedding COUNT from `docker exec ... psql` rises).

- [ ] **Step 5: Commit**

```bash
git add docker-compose.yml
git commit -m "feat(infra): worker embed trong docker-compose + INTERNAL_API_KEY chung"
```

---

### Task 6: README — update the Docker section

**Files:**
- Modify: `README.md` (the Docker section, the lines 72-84 area + a testing note)

- [ ] **Step 1: Edit the README** — replace the 4-service Docker table → 5 services, add `worker`:

```
| Service      | Port     |                                 |
|--------------|----------|---------------------------------|
| Postgres     | `5432`   | pgvector/pgvector:pg16          |
| Redis        | `6379`   | redis:7-alpine                  |
| Backend      | `3000`   | NestJS                          |
| AI Service   | `8000`   | FastAPI                         |
| Worker       | —        | AI worker (consume embed queue) |
```

Add a note under the table:
> The Worker does not expose a port — it runs silently consuming the embed queue. `INTERNAL_API_KEY` defaults from `${INTERNAL_API_KEY:-...}`; set that env var (root compose) to override. Manual dev (running outside compose) must make sure `backend/.env` and `ai-service/.env` have the same `INTERNAL_API_KEY`.

- [ ] **Step 2: Verify** — read the README Docker section again → it no longer says the old "4 service"/"3 service", it matches the file.

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: thêm worker vào Docker section + note INTERNAL_API_KEY chung"
```

---

## Self-Review

- **Coverage spec:** worker-compose → Task 5; the shared key → Task 5; the backend `{ session, mode }` → Task 1; the extension contract → Task 3; the UI distinction → Task 4; the e2e shape → Task 2; README → Task 6. ✅
- **Placeholder scan:** there is no "TBD/TODO"; the test code is complete for every task. ✅
- **Type consistency:** `SplitResult = { session, mode }`, `mode: 'ai' | 'keyword'` are in sync across Task 1/3/4. `result.session.id` matches Task 1 + 2. ✅
- **Review Focus:** the <2 vector tab branch → mode keyword (Task 1 fallback test) ✅; the AI all label 0 → keyword (Task 1 new test) ✅; the AI succeeding → ai + move (Task 1) ✅; the wire shape (Task 2) ✅; the shared compose key (Task 5) ✅.
- **Risk:** does the Task 2 e2e depend on the dev DB having pre-embedded tabs? No — the newly created tabs have no embedding → the keyword fallback → mode keyword runs correctly. If the DB currently has many tabs with embedding IS NOT NULL in the newly created group → that cannot happen (the new group has no embedding). ✅
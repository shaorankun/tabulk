# Fix Pipeline Embed + Phân biệt AI/fallback Split — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Đưa worker embed vào docker-compose (luôn chạy) để tabs được embedding, split-AI hoạt động thật; và trả `mode: 'ai' | 'keyword'` trong response split để UI phân biệt AI vs fallback.

**Architecture:** Thêm service `worker` (cùng image ai-service) vào compose + override `INTERNAL_API_KEY` dùng chung cho backend/worker. Backend `POST /groups/:id/split` đổi response thành `{ session, mode }`; extension đồng bộ contract và hiện mode trong toast. Không đổi queue layout, không đổi ai-service API.

**Tech Stack:** docker-compose, NestJS (backend), TypeScript React (extension), Vitest/Jest TDD.

**Spec:** `docs/superpowers/specs/2026-09-26-embed-pipeline-fix-design.md`

## Global Constraints

- Đổi contract `/groups/:id/split` response → phải cập nhật đồng thời backend + extension (quy tắc AGENTS.md).
- `INTERNAL_API_KEY` trong compose = nguồn chân lý duy nhất; mặc định ≥ 32 chars.
- Worker trong compose phải gọi backend bằng service name (`http://backend:3000`), không dùng `localhost`.
- Không đổi ai-service `/cluster`, `/embed` — chỉ thêm worker service + backend/extension.
- Mode: `'ai'` khi nhánh `/cluster` thành công và `targets.length > 0`; `'keyword'` khi rơi vào `splitByKeyword` (gồm cả AI trả toàn label 0).
- Tên test/label giữ nguyên style hiện có (tiếng Việt mô tả may mắn, `describe/it`).

## Review Focus

- Split với group không tab vector → `mode: 'keyword'`, KHÔNG ném 500 (fallback hoạt động).
- AI cluster trả toàn label 0 (targets rỗng) → fallback keyword, `mode: 'keyword'`, không ném lỗi.
- AI cluster thành công (labels có cả 0 và 1) → `mode: 'ai'`, tabs label=1 được move.
- Response shape bắt buộc đủ `{ session, mode }` — cả 2 phía parse cùng shape.
- Compose: backend + worker dùng đúng 1 key — validate bằng `docker compose config`.

---

### Task 1: Backend — `split()` trả `{ session, mode }`

**Files:**
- Modify: `backend/src/groups/groups.service.ts` (`split()` method, lines 47-104)
- Test: `backend/src/groups/groups.service.spec.ts`

**Interfaces:**
- Produces: `split(groupId, userId) → Promise<{ session: BackendSession; mode: 'ai' | 'keyword' }>`

- [ ] **Step 1: Write failing tests** — cập nhật `groups.service.spec.ts`:

Cập nhật 4 test hiện có đang assert `result.id` → assert `result.session.id` (vì giờ trả object lồng):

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

Thêm 2 test mới cuối describe:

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

- [ ] **Step 3: Implement** — sửa `backend/src/groups/groups.service.ts`:

```ts
let mode: 'ai' | 'keyword' = 'keyword';

// trong nhánh rows.length >= 2 + try thành công + targets.length > 0:
if (targets.length > 0) {
  mode = 'ai';
}
// (đặt sau khi xác định targets từ cluster, trước khối if (targets.length === 0))

// cuối method:
return { session: (await this.sessions.findOne(group.sessionId, userId)), mode };
```

Chi tiết: khối hiện tại là `if (targets.length === 0) { ... splitByKeyword ... }` → sau khi fallback gán targets/groupName, `mode` vẫn `'keyword'` (mặc định) — chỉ set `mode = 'ai'` khi nhánh cluster dùng được targets. Return cuối đổi từ `return this.sessions.findOne(...)` thành `return { session, mode }`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/groups/groups.service.spec.ts --passWithNoTests`
Expected: PASS — toàn bộ `GroupsService.split` tests.

- [ ] **Step 5: Run full backend unit suite**

Run: `npm run test`
Expected: PASS (12/12 trước, không vỡ test khác — `sessions.findone` vẫn trả cùng shape, chỉ `split` đổi).

- [ ] **Step 6: Commit**

```bash
git add backend/src/groups/groups.service.ts backend/src/groups/groups.service.spec.ts
git commit -m "feat(backend): split tra { session, mode } phan biet ai vs keyword fallback"
```

---

### Task 2: Backend — e2e assert `{ session, mode }`

**Files:**
- Test: `backend/test/split.e2e-spec.ts`
- Modify: `backend/src/groups/groups.controller.ts` (chỉ khi cần — response tự qua DTO/cuối service)

**Interfaces:**
- Consumes: `split()` trả `{ session, mode }` (Task 1)
- Produces: e2e đảm bảo shape wire-format.

- [ ] **Step 1: Write failing test** — thêm test vào `split.e2e-spec.ts` (trong describe hiện có):

```ts
it('group đủ tab nhưng không embedding → tách keyword, response có mode keyword', async () => {
  const sess = await request(app.getHttpServer()).post('/sessions')
    .set('Authorization', `Bearer ${token}`).send({ name: 'split keyword' });
  const grp = await request(app.getHttpServer())
    .post(`/sessions/${sess.body.id}/groups`)
    .set('Authorization', `Bearer ${token}`).send({ name: 'kw' });
  // tạo 3 tab qua API tạo tab (không cần embedding thật — queryRaw embedding trả [] → fallback keyword)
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
Expected: FAIL — `res.body.mode` undefined (backend chưa trả mode) HOẶC 409 (tabs tạo chưa có embedding→<2 tab vector → fallback vẫn chạy keyword với tabs không embedding? — xem Step 3 note).

> Note: e2e hiện chạy AppModule thật (DB dev). Nhánh `rows.length >= 2` phụ thuộc embedding IS NOT NULL — tabs mới tạo CHƯA có embedding (worker ngoài e2e). QueryRaw trả `[]` → bỏ qua AI → `splitByKeyword(groupId)` chạy trên `prisma.tab.findMany` (toàn bộ tabs group, không filter embedding) → thành công nếu ≥ 2 tabs. Vậy sau khi tạo 3 tabs, fallback keyword chạy được → `mode: 'keyword'`, 200.

- [ ] **Step 3: Implement** — sửa `backend/src/groups/groups.controller.ts` nếu cần (response không wrap DTO → trả thẳng object từ service, không đổi gì). Chỉ sửa nếu test vẫn fail vì lý do khác; về bản chất Task 1 đã làm xong shape.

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
- Consumes: `SplitResult` type mới
- Produces: `splitGroup(): Promise<SplitResult>`; `GROUP_SPLIT → { ok: true, data: { session, mode } }`

- [ ] **Step 1: Write failing test** — sửa `handlers.test.ts` test GROUP_SPLIT (lines 267-277):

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
Expected: FAIL — client.splitGroup là jest.fn() trả undefined → mocks khác JSON hoặc shape data thiếu session/mode.

> Check file hiện tại line 24: `splitGroup: jest.fn().mockResolvedValue({ ... })` — xem đang mock shape gì. Nếu mock trả thẳng session (không wrapper), cần sửa mock trong top-level beforeEach (xem file trước khi edit — các test khác có thể dựa vào đó).

- [ ] **Step 3: Implement** — sửa `apiClient.ts`:

```ts
export interface SplitResult {
  session: BackendSession;
  mode: 'ai' | 'keyword';
}
```

Interface ApiClient: `splitGroup(token, sessionId, groupId): Promise<SplitResult>;`
Method: `splitGroup: (token, _sessionId, groupId) => req<SplitResult>(`/groups/${groupId}/split`, { method: 'POST', headers: authHeaders(token) }),`

Sửa `handlers.ts` GROUP_SPLIT:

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

### Task 4: Extension — UI hiện mode trong toast khi split

**Files:**
- Modify: `extension/src/manager/GroupRow.tsx` (split onConfirm, lines 176-180)
- Test: `extension/src/manager/GroupRow.test.tsx` (test split thành công, lines 43-60)

**Interfaces:**
- Consumes: `send({ type: 'GROUP_SPLIT', ... })` trả `{ ok: true, data: { session, mode } }`
- Produces: toast phân biệt AI vs keyword.

- [ ] **Step 1: Write failing test** — sửa test split thành công (lines 43-60). Hiện mock trả `cb?.({ ok: true })`. Đổi:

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

Giữ test "Split thất bại" (lines 63+, mock `cb?.({ ok: false, error: '...' })`) nguyên — toast lỗi không đổi.

- [ ] **Step 2: Run to verify it fails**

Run (trong `extension/`): `npx jest src/manager/GroupRow.test.tsx`
Expected: FAIL — toast không có chữ "AI".

- [ ] **Step 3: Implement** — sửa `GroupRow.tsx` onConfirm:

```ts
onConfirm: () =>
  void send({ type: 'GROUP_SPLIT', sessionId, groupId: group.id }).then((res) => {
    if (res.ok) {
      const modeLabel = res.data?.mode === 'ai' ? 'AI' : 'keyword';
      toast(`Đã tách group "${group.name}" (${modeLabel})`, 'success');
    } else toast(res.error ?? 'Split failed', 'error');
  }),
```

> Lưu ý: `res.data` có kiểu từ `send` wrapper — xem đúng shape (`data: { session, mode }`) được broadcast ra. Nếu `send` trả thẳng `{ ok, data }`, dùng `res.data.mode`. Kiểm tra kiểu của helper `send` trong `service.ts`.

- [ ] **Step 4: Run to verify it passes**

Run: `npx jest src/manager/GroupRow.test.tsx`
Expected: PASS.

- [ ] **Step 5: Run full extension test suite**

Run (trong `extension/`): `npx jest`
Expected: PASS (155/155 → 155/155 nếu chỉ đổi test cũ; báo số thực tế).

- [ ] **Step 6: Build + commit**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS (0 lỗi type, build dist).

```bash
git add extension/src/manager/GroupRow.tsx extension/src/manager/GroupRow.test.tsx
git commit -m "feat(extension): toast phan biet mode AI vs keyword khi split"
```

---

### Task 5: docker-compose — service `worker` + `INTERNAL_API_KEY` chung

**Files:**
- Modify: `docker-compose.yml`
- Verify: `docker compose config` (không chạy up trong task này)

**Interfaces:**
- Produces: service `worker` (image ai-service, chạy worker); backend + worker cùng `INTERNAL_API_KEY`.

- [ ] **Step 1: (không test tự động — config validate là verify chính)** — sửa `docker-compose.yml`:

Trong `services.backend.environment`, thêm:
```yaml
      INTERNAL_API_KEY: ${INTERNAL_API_KEY:-change-me-in-production-min-32-chars}
```

Thêm service mới sau `ai-service`:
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

> Note: image ai-service (`./ai-service/Dockerfile`) đã COPY `worker.py` + `config.py` — config.py đọc env (pydantic-settings) → env vars trong compose override file `.env` (nếu có). Mặc định `config.py` không cần `.env` cho các giá trị trên.

- [ ] **Step 2: Validate config**

Run (repo root): `docker compose config`
Expected: (1) service `worker` xuất hiện trong output; (2) `worker.environment.INTERNAL_API_KEY` == `backend.environment.INTERNAL_API_KEY` (cùng default `${INTERNAL_API_KEY:-change-me-in-production-min-32-chars}` khi env var root không set).

- [ ] **Step 3: Verify backend env no clash**

Run: `docker compose config` → grep dòng `INTERNAL_API_KEY` trong cả `backend` và `worker`. Expected: 2 dòng giống hệt nhau.

- [ ] **Step 4: Smoketest optional (đánh dấu manual)** — người dùng chạy sau:

```bash
docker compose up -d redis worker
docker compose ps   # worker Up
```

Verify: worker log không crash (`docker compose logs worker --tail 20`), và sau đó tabs mới được embed dần (kiểm tra `docker exec ... psql` COUNT embedding tăng).

- [ ] **Step 5: Commit**

```bash
git add docker-compose.yml
git commit -m "feat(infra): worker embed trong docker-compose + INTERNAL_API_KEY chung"
```

---

### Task 6: README — cập nhật Docker section

**Files:**
- Modify: `README.md` (mục Docker, lines 72-84 area + testing note)

- [ ] **Step 1: Sửa README** — thay bảng Docker 4 service → 5 service, thêm `worker`:

```
| Service      | Port     |                                 |
|--------------|----------|---------------------------------|
| Postgres     | `5432`   | pgvector/pgvector:pg16          |
| Redis        | `6379`   | redis:7-alpine                  |
| Backend      | `3000`   | NestJS                          |
| AI Service   | `8000`   | FastAPI                         |
| Worker       | —        | AI worker (consume embed queue) |
```

Thêm note dưới bảng:
> Worker không expose port — chạy ngầm consume queue embed. `INTERNAL_API_KEY` mặc định từ `${INTERNAL_API_KEY:-...}`; set env var này (root compose) để override. Dev tay (chạy ngoài compose) phải đảm bảo `backend/.env` và `ai-service/.env` có cùng `INTERNAL_API_KEY`.

- [ ] **Step 2: Verify** — đọc lại README section Docker → không còn nói "4 service"/"3 service" cũ, khớp file.

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: thêm worker vào Docker section + note INTERNAL_API_KEY chung"
```

---

## Self-Review

- **Coverage spec:** worker-compose → Task 5; key chung → Task 5; backend `{ session, mode }` → Task 1; contract extension → Task 3; UI phân biệt → Task 4; e2e shape → Task 2; README → Task 6. ✅
- **Placeholder scan:** không có "TBD/TODO"; test code đầy đủ từng task. ✅
- **Type consistency:** `SplitResult = { session, mode }`, `mode: 'ai' | 'keyword'` đồng bộ giữa Task 1/3/4. `result.session.id` khớp Task 1 + 2. ✅
- **Review Focus:** nhánh <2 tab vector → mode keyword (Task 1 test fallback) ✅; AI toàn label 0 → keyword (Task 1 test mới) ✅; AI thành công → ai + move (Task 1) ✅; shape wire (Task 2) ✅; compose key chung (Task 5) ✅.
- **Risk:** e2e Task 2 phụ thuộc DB dev có sẵn tabs embedding? Không — tabs tạo mới không embedding → fallback keyword → mode keyword chạy đúng. Nếu DB đang có nhiều tabs embedding IS NOT NULL trong group mới tạo → không thể xảy ra (group mới chưa embedding). ✅
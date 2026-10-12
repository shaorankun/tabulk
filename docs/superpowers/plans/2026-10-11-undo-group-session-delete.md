# Plan — undo for `GROUP_DELETE` / `SESSION_DELETE` (P5 item 3)

Spec: `docs/superpowers/specs/2026-10-11-undo-group-session-delete-design.md` (approved, commit `fce1c32`).
Base SHA for the whole branch: `fce1c32`.
Decisions recorded as `P5g-D1`..`P5g-D8` in `docs/decisions.md` by Task 9.

This is the last remaining P5 non-goal. Deleting a group or a whole session is currently
irreversible: `GroupsService.remove` and `SessionsService.remove` cascade-delete rows and log
nothing, so the History panel can never offer Undo on them. The round records the deleted
subtree in an `OperationLog` row **inside the same transaction as the cascade** (P5-D4, the round
extends the rule), and teaches the operations engine to walk that row both ways: the inverse
recreates the group/session with its original ids, the redo deletes the live entity again
(cascade, so content added after the undo goes too — the user's choice, P5g-D5).

Nothing about the delete endpoints changes for their callers. No `source=cleanup` (no automatic
group/session delete exists). The backend contract (`DELETE /groups/:id`, `DELETE /sessions/:id`,
`POST /operations/:id/undo`) stays exactly as it is; only the response body of `GROUP_DELETE` and
`SESSION_DELETE` gains an optional `operationId`, exactly as `TAB_DELETE` already does.

## Working agreement

- One commit per task, message in English, Conventional Commits. The code commit is authorised;
  the docs record (Task 9) is held until the user orders it.
- Each task is TDD: write the failing test first (RED), run it and read the failure, implement,
  re-run to GREEN, then commit.
- Run the English guard (`node scripts/check-english.mjs`) after every docs-touching task.
- The controller (not the task author) re-runs the focused test and `tsc --noEmit` after each
  task before accepting it.
- `git diff --stat` over `ai-service/` must stay empty for the whole round. `backend/` and
  `extension/` both change.

---

## Task 1 — backend: log `group-delete` in the delete transaction

Files:
- `backend/src/operations/operations.service.ts` — export the payload types.
- `backend/src/operations/dto/operations.dto.ts` — widen `kind`.
- `backend/src/groups/groups.service.ts` — rewrite `remove` to a transaction that snapshots and logs.
- `backend/src/groups/groups.service.spec.ts` — new `remove` tests.

### 1a. RED — write the failing test

In `groups.service.spec.ts`, add a new `describe('GroupsService.remove', ...)` (keep the existing
`split` describe as-is). The `tx` mock in this file already has `group.findUnique`; add
`group.delete: vi.fn()` to the `tx` object.

```ts
describe('GroupsService.remove', () => {
  it('logs group-delete with the full tab snapshot inside the transaction', async () => {
    const group = {
      id: 'g1',
      name: 'G1',
      sessionId: 's1',
      createdAt: new Date('2026-10-01T00:00:00.000Z'),
      session: { id: 's1', userId: 'u1' },
      tabs: [
        {
          id: 't1',
          title: 'A',
          url: 'https://a.example.com',
          favIconUrl: null,
          lastAccessedAt: null,
          accessCount: 0,
          createdAt: new Date('2026-10-01T00:00:00.000Z'),
        },
      ],
    };
    tx.group.findUnique.mockResolvedValue(group);
    tx.group.delete.mockResolvedValue({});

    await service.remove('g1', 'u1');

    expect(tx.group.delete).toHaveBeenCalledWith({ where: { id: 'g1' } });
    expect(operations.log).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        userId: 'u1',
        kind: 'group-delete',
        payload: {
          groupId: 'g1',
          sessionId: 's1',
          groupName: 'G1',
          groupCreatedAt: '2026-10-01T00:00:00.000Z',
          tabs: [
            {
              id: 't1',
              title: 'A',
              url: 'https://a.example.com',
              favIconUrl: null,
              lastAccessedAt: null,
              accessCount: 0,
              createdAt: '2026-10-01T00:00:00.000Z',
            },
          ],
        },
      }),
    );
  });

  it('throws 404 when the group does not exist', async () => {
    tx.group.findUnique.mockResolvedValue(null);
    await expect(service.remove('g1', 'u1')).rejects.toThrow(NotFoundException);
    expect(tx.group.delete).not.toHaveBeenCalled();
  });

  it('throws 403 when the caller does not own the session', async () => {
    tx.group.findUnique.mockResolvedValue({
      id: 'g1',
      name: 'G1',
      sessionId: 's1',
      createdAt: new Date(),
      session: { id: 's1', userId: 'someone-else' },
      tabs: [],
    });

    await expect(service.remove('g1', 'u1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.group.delete).not.toHaveBeenCalled();
    expect(operations.log).not.toHaveBeenCalled();
  });
});
```

Run: `npx jest groups.service.spec` (from `backend/`). Expected: the first test fails
(`operations.log` not called / `kind` unknown), the other two already pass or fail for the same
reason. That is the RED.

### 1b. GREEN — implementation

`operations.service.ts` — add and export the snapshot types next to the existing payload types:

```ts
export type TabSnapshot = {
  id: string;
  title: string;
  url: string;
  favIconUrl: string | null;
  lastAccessedAt: string | null;
  accessCount: number;
  createdAt: string;
};

export type GroupDeletePayload = {
  groupId: string;
  sessionId: string;
  groupName: string;
  groupCreatedAt: string;
  tabs: TabSnapshot[];
};
```

`dto/operations.dto.ts` — widen the `kind` field:

```ts
kind!: 'tab-delete' | 'split' | 'group-delete' | 'session-delete' | 'undo';
```

(or the existing `@IsIn([...])` array gains the two new values — match whatever the file uses.)

`groups.service.ts` — replace `remove`:

```ts
async remove(id: string, userId: string) {
  await this.prisma.$transaction(async (tx) => {
    const group = await tx.group.findUnique({
      where: { id },
      include: { session: true, tabs: true },
    });
    if (!group) throw new NotFoundException('Group not found');
    if (group.session.userId !== userId) throw new ForbiddenException();

    await tx.group.delete({ where: { id } });
    await this.operations.log(tx, {
      userId,
      kind: 'group-delete',
      payload: {
        groupId: group.id,
        sessionId: group.sessionId,
        groupName: group.name,
        groupCreatedAt: group.createdAt.toISOString(),
        tabs: group.tabs.map((t) => this.snapshotTab(t)),
      } satisfies GroupDeletePayload,
    });
  });
}
```

Add a private `snapshotTab` on `GroupsService` that maps a `Tab` row to a `TabSnapshot` (keep the
mapping in one place; `SessionsService` gets its own copy or a shared helper — see Task 2):

```ts
private snapshotTab(t: Tab): TabSnapshot {
  return {
    id: t.id,
    title: t.title,
    url: t.url,
    favIconUrl: t.favIconUrl,
    lastAccessedAt: t.lastAccessedAt ? t.lastAccessedAt.toISOString() : null,
    accessCount: t.accessCount,
    createdAt: t.createdAt.toISOString(),
  };
}
```

`GroupsModule` already imports `OperationsModule` and injects `OperationsService` (used by
`split`), so no module change.

Run: `npx jest groups.service.spec` — green. Then `npx tsc --noEmit` from `backend/`.

### 1c. Commit

`feat(backend): log group aliases in the delete transaction` —
`git add backend/src/operations/operations.service.ts backend/src/operations/dto/operations.dto.ts backend/src/groups/groups.service.ts backend/src/groups/groups.service.spec.ts`

(Exact commit message: `feat(backend): log group deletes for undo`.)

---

## Task 2 — backend: log `session-delete` in the delete transaction

Files:
- `backend/src/sessions/sessions.service.ts` — rewrite `remove` to a transaction that snapshots and logs; inject `OperationsService`.
- `backend/src/sessions/sessions.module.ts` — `imports: [OperationsModule]`.
- `backend/src/sessions/sessions.service.spec.ts` — new file (does not exist yet).

### 2a. RED — write the failing spec

Create `backend/src/sessions/sessions.service.spec.ts`, mirroring the constructor wiring of
`groups.service.spec.ts` but with a `session.findUnique` returning `{ groups: [{ ..., tabs: [...] }] }`.

```ts
describe('SessionsService.remove', () => {
  it('logs session-delete with every group and tab inside the transaction', async () => {
    const session = {
      id: 's1',
      name: 'S1',
      userId: 'u1',
      createdAt: new Date('2026-10-01T00:00:00.000Z'),
      groups: [
        {
          id: 'g1',
          name: 'G1',
          createdAt: new Date('2026-10-01T00:00:00.000Z'),
          tabs: [
            {
              id: 't1', title: 'A', url: 'https://a.example.com', favIconUrl: null,
              lastAccessedAt: null, accessCount: 0, createdAt: new Date('2026-10-01T00:00:00.000Z'),
            },
          ],
        },
      ],
    };
    tx.session.findUnique.mockResolvedValue(session);
    tx.session.delete.mockResolvedValue({});

    await service.remove('s1', 'u1');

    expect(tx.session.delete).toHaveBeenCalledWith({ where: { id: 's1' } });
    expect(operations.log).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        userId: 'u1',
        kind: 'session-delete',
        payload: {
          sessionId: 's1',
          sessionName: 'S1',
          sessionCreatedAt: '2026-10-01T00:00:00.000Z',
          groups: [
            {
              id: 'g1',
              name: 'G1',
              createdAt: '2026-10-01T00:00:00.000Z',
              tabs: [
                {
                  id: 't1', title: 'A', url: 'https://a.example.com', favIconUrl: null,
                  lastAccessedAt: null, accessCount: 0, createdAt: '2026-10-01T00:00:00.000Z',
                },
              ],
            },
          ],
        },
      }),
    );
  });

  it('throws 404 when the session does not exist', async () => {
    tx.session.findUnique.mockResolvedValue(null);
    await expect(service.remove('s1', 'u1')).rejects.toBeInstanceOf(NotFoundException);
    expect(operations.log).not.toHaveBeenCalled();
  });

  it('throws 403 when not the owner', async () => {
    tx.session.findUnique.mockResolvedValue({ id: 's1', userId: 'other', groups: [] });

    await expect(service.remove('s1', 'u1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.session.delete).not.toHaveBeenCalled();
  });
});
```

Run and observe the RED.

### 2b. GREEN — implementation

`operations.service.ts` — add:

```ts
export type SessionDeletePayload = {
  sessionId: string;
  sessionName: string;
  sessionCreatedAt: string;
  groups: { id: string; name: string; createdAt: string; tabs: TabSnapshot[] }[];
};
```

`sessions.service.ts` — inject `OperationsService` (constructor param), and replace `remove`:

```ts
async remove(id: string, userId: string) {
  await this.prisma.$transaction(async (tx) => {
    const session = await tx.session.findUnique({
      where: { id },
      include: { groups: { include: { tabs: true } } },
    });
    if (!session) throw new NotFoundException('Session not found');
    if (session.userId !== userId) throw new ForbiddenException();

    await tx.session.delete({ where: { id } });
    await this.operations.log(tx, {
      userId,
      kind: 'session-delete',
      payload: {
        sessionId: session.id,
        sessionName: session.name,
        sessionCreatedAt: session.createdAt.toISOString(),
        groups: session.groups.map((g) => ({
          id: g.id,
          name: g.name,
          createdAt: g.createdAt.toISOString(),
          tabs: g.tabs.map((t) => ({
            id: t.id, title: t.title, url: t.url, favIconUrl: t.favIconUrl,
            lastAccessedAt: t.lastAccessedAt ? t.lastAccessedAt.toISOString() : null,
            accessCount: t.accessCount, createdAt: t.createdAt.toISOString(),
          })),
        })),
      } satisfies SessionDeletePayload,
    });
  });
}
```

`sessions.module.ts` — add `imports: [OperationsModule]` (and the import line). Build the module
graph mentally: `OperationsModule` imports only the embed queue, so no cycle.

Run `npx jest sessions.service.spec` then `npx tsc --noEmit`.

### 2b2. Existing e2e check

`backend/test/sessions.e2e-spec.ts` (or wherever `DELETE /sessions/:id` is covered) must still
pass — the status codes and body shape are unchanged for a caller. Run the sessions e2e and
confirm.

### 2c. Commit

`feat(backend): log session deletes for undo`

---

## Task 3 — backend: teach the operations engine to walk both new kinds

Files:
- `backend/src/operations/operations.service.ts` — `UndoPayload.targetKind` union, `undo()` routing, `applyInverse`, `applyForward`, `enqueueEmbeds`.
- `backend/src/operations/operations.service.spec.ts` — new tests, `tx`/`embedQueue` mock extensions.

### 3a. RED — failing tests

Extend the `tx` mock (add `group.deleteMany`, `session.deleteMany`, `session.create`) and the
`embedQueue` mock (add `addBulk: vi.fn()`), then add a describe block:

```ts
describe('undo group-delete', () => {
  it('recreates the group and its tabs and re-enqueues embeds', async () => {
    const payload = {
      groupId: 'g1', sessionId: 's1', groupName: 'G1',
      groupCreatedAt: '2026-10-01T00:00:00.000Z',
      tabs: [{
        id: 't1', title: 'A', url: 'https://a.example.com', favIconUrl: null,
        lastAccessedAt: null, accessCount: 0, createdAt: '2026-10-01T00:00:00.000Z',
      }],
    };
    // operationLog.findUnique returns a forward group-delete row
    // prisma.session.findUnique returns { id: 's1' } (parent alive)
    // tx.operationLog.updateMany returns { count: 1 }
    // tx.operationLog.create returns { id: 'undo1' }

    const res = await service.undo('op1', 'u1');

    expect(res).toMatchObject({ kind: 'group-delete', undoneOperationId: 'op1' });
    expect(tx.group.deleteMany).not.toHaveBeenCalled();
    expect(tx.group.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ id: 'g1', name: 'G1', sessionId: 's1' }),
    });
    expect(tx.tab.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ id: 't1', groupId: 'g1', url: 'https://a.example.com' }),
    });
    expect(embedQueue.addBulk).toHaveBeenCalledWith([
      { name: 'embed', data: { tabId: 't1', title: 'A', url: 'https://a.example.com' } },
    ]);
  });

  it('409s when the parent session is gone and writes nothing', async () => {
    // prisma.session.findUnique returns null
    await expect(service.undo('op1', 'u1')).rejects.toBeInstanceOf(ConflictException);
    expect(embedQueue.addBulk).not.toHaveBeenCalled();
  });
});

describe('redo group-delete', () => {
  it('cascade-deletes the restored group again', async () => {
    // operationLog.findUnique returns an undo row whose payload.direction === 'inverse'
    //   and payload.targetKind === 'group-delete'
    // tx.group.deleteMany returns { count: 1 }
    const res = await service.undo('undo1', 'u1');
    expect(tx.group.deleteMany).toHaveBeenCalledWith({ where: { id: 'g1' } });
    expect(res).toMatchObject({ kind: 'group-delete' });
  });
});

describe('undo session-delete', () => {
  it('recreates the session, groups and tabs and re-enqueues embeds', async () => { /* ... */ });
  it('redo cascade-deletes the restored session', async () => { /* tx.session.deleteMany called */ });
});
```

The 409-on-parent-gone case is checked on the **pre-transaction** path (mirroring the split
inverse, P5-D7) so no writes happen: the test asserts `updateMany` was **not** called.

Run: `npx jest operations.service.spec`. Expected RED.

### 3b. GREEN — implementation

Widen the unions:

```ts
type UndoPayload = {
  direction: 'forward' | 'inverse';
  targetOperationId: string;
  targetKind: 'tab-delete' | 'split' | 'group-delete' | 'session-delete';
  inverse: Record<string, unknown>;
};
```

`undo()`: the inverse branch grows to include the two new kinds:

```ts
if (
  op.kind === 'tab-delete' || op.kind === 'split' ||
  op.kind === 'group-delete' || op.kind === 'session-delete'
) {
  return this.applyInverse(op.id, op.kind, op.payload, userId);
}
```

`applyInverse` — add the two branches before the existing `split` fallback. `group-delete`:

```ts
if (kind === 'group-delete') {
  const p = payload as GroupDeletePayload;
  const session = await this.prisma.session.findUnique({ where: { id: p.sessionId } });
  if (!session) throw new ConflictException('Cannot restore group: its session no longer exists');

  const { undoOp } = await this.prisma.$transaction(async (tx) => {
    const guard = await tx.operationLog.updateMany({
      where: { id: operationId, undone: false },
      data: { undone: true, undoneAt: new Date() },
    });
    if (guard.count === 0) throw new ConflictException('Operation has already been undone');

    await tx.group.create({
      data: {
        id: p.groupId, name: p.groupName, sessionId: p.sessionId,
        createdAt: new Date(p.groupCreatedAt),
      },
    });
    for (const t of p.tabs) {
      await tx.tab.create({ data: { ...toTabCreate(t, p.groupId) } });
    }
    return {
      undoOp: await tx.operationLog.create({
        data: { userId, kind: 'undo', payload: this.undoPayload(operationId, kind, payload, 'inverse') },
      }),
    };
  });

  await this.enqueueEmbeds(p.tabs);
  return { kind: 'group-delete', undoneOperationId: operationId, undoOperationId: undoOp.id };
}
```

`session-delete` is the same shape with `tx.session.create` and a nested loop over `p.groups`.

Add a private mapper used by both branches and by redo:

```ts
private tabCreateData(t: TabSnapshot, groupId: string) {
  return {
    id: t.id, title: t.title, url: t.url, favIconUrl: t.favIconUrl, groupId,
    lastAccessedAt: t.lastAccessedAt ? new Date(t.lastAccessedAt) : null,
    accessCount: t.accessCount, createdAt: new Date(t.createdAt),
  };
}

private async enqueueEmbeds(tabs: TabSnapshot[]) {
  if (tabs.length === 0) return;
  await this.embedQueue.addBulk(
    tabs.map((t) => ({ name: 'embed', data: { tabId: t.id, title: t.title, url: t.url } })),
  );
}
```

`applyForward` — add both branches (each just `deleteMany` after the same guard):

```ts
if (kind === 'group-delete') {
  const p = payload as GroupDeletePayload;
  // ...guard...
  await tx.group.deleteMany({ where: { id: p.groupId } });
  return { kind: 'group-delete', ... };
}
if (kind === 'session-delete') {
  const p = payload as SessionDeletePayload;
  // ...guard...
  await tx.session.deleteMany({ where: { id: p.sessionId } });
  return { kind: 'session-delete', ... };
}
```

Widen `applyInverse` / `applyForward` `kind` parameter types to the four-value union.

Run: `npx jest operations.service.spec` → GREEN. Then `npx tsc --noEmit`.

### 3c. Mutation checks (do them, restore after)

- Delete the `enqueueEmbeds` call in the group branch → the embed assertion must fail.
- Remove the pre-transaction parent check → the 409 test must fail.
- Change the redo row's `direction` write from `'inverse'` to `'forward'` → the redo-of-redo
  alternation test (if present) must fail.

### 3d. Commit

`feat(backend): undo and redo group and session deletes`

---

## Task 4 — extension: types, history helpers, catalog keys

Files:
- `extension/src/shared/types.ts` — widen `OperationRecord.kind`.
- `extension/src/shared/history.ts` — teach `kindKey` (and any other switch) about the new kinds.
- `extension/src/shared/i18n/messages.ts` — 4 new keys in `en` **and** `vi`.
- `extension/src/shared/history.test.ts` — two new rows.

### 4a. RED

In `history.test.ts`, add rows asserting the label lookup:

```ts
it('labels a group delete', () => {
  expect(kindKey('group-delete')).toBe('history.kind.groupDelete');
});
it('labels a session delete', () => {
  expect(kindKey('session-delete')).toBe('history.kind.sessionDelete');
});
```

Run `npx jest history.test` → RED.

### 4b. GREEN

`types.ts`:

```ts
kind: 'tab-delete' | 'split' | 'group-delete' | 'session-delete' | 'undo';
```

`history.ts` `kindKey` gains `group-delete` → `'history.kind.groupDelete'` and `session-delete`
→ `'history.kind.sessionDelete'` (match the existing switch/map style in the file).

`messages.ts` — add to `en` (after `history.kind.tabDelete`) and to `vi`:

```ts
'history.kind.groupDelete': 'Deleted group',
'history.kind.sessionDelete': 'Deleted session',
```

and in `vi`:

```ts
'history.kind.groupDelete': 'Đã xóa nhóm',
'history.kind.sessionDelete': 'Đã xóa phiên',
```

(Exact `vi` wording is at the implementer's discretion but must not be identical to `en` unless
it is a technical term. `catalogParity.test.ts` enforces both catalogs carry both keys.)

Run: `npx jest history.test catalogParity` → GREEN.

### 4c. Commit

`feat(extension): add group and session delete history labels`

---

## Task 5 — extension: borrow the operation id for both new deletes

Files:
- `extension/src/background/handlers.ts` — `borrowOperationId` kind union; `GROUP_DELETE` and
  `SESSION_DELETE` handlers borrow the id and (for session) write `sessionTouchedAt`.
- `extension/src/background/handlers.test.ts` — 2 new tests.

### 5a. RED

In the operations describe of `handlers.test.ts` (the one that already tests the `TAB_DELETE`
borrow), add:

```ts
it('GROUP_DELETE returns the borrowed operation id', async () => {
  // groups.delete resolves, operations.list returns [{ id: 'opG', kind: 'group-delete' }]
  const res = await handle({ type: 'GROUP_DELETE', sessionId: 's1', groupId: 'g1' });
  expect(res).toMatchObject({ ok: true, data: { operationId: 'opG' } });
});

it('SESSION_DELETE returns the borrowed operation id and touches the session', async () => {
  // sessions.delete resolves, operations.list returns [{ id: 'opS', kind: 'session-delete' }]
  const res = await handle({ type: 'SESSION_DELETE', id: 's1' });
  expect(res).toMatchObject({ ok: true, data: { operationId: 'opS' } });
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});
```

Match the actual argument name/response shape of the existing `GROUP_DELETE` / `SESSION_DELETE`
handlers and the existing borrow test (read them first). Run → RED.

### 5b. GREEN

Widen `borrowOperationId(kind: 'tab-delete' | 'split' | 'group-delete' | 'session-delete')`.

`GROUP_DELETE`: after the successful delete, `const operationId = await this.borrowOperationId(...)`
and include `operationId` in the `{ ok: true, data: {...} }` reply (do not touch
`sessionTouchedAt` — the group deletion already refreshes via the existing path).

`SESSION_DELETE`: borrow `'session-delete'` and **also write** `storage.local.set({ sessionTouchedAt: Date.now() })`
so the manager refetches the (now shorter) session list (P5g-D8). Include `operationId` in the reply.

Run `npx jest handlers.test` → GREEN, then `npx tsc --noEmit`.

### 5c. Commit

`feat(extension): borrow the operation id for group and session deletes`

---

## Task 6 — extension: Undo toast on the group and session delete surfaces

Files:
- `extension/src/manager/GroupRow.tsx` — the group delete confirm chains `.then` and calls
  `showUndoToast`.
- `extension/src/manager/App.tsx` — the session delete confirm chains `.then` and calls
  `showUndoToast` (add the import).
- `extension/src/manager/GroupRow.test.tsx` and `extension/src/manager/App.test.tsx` — 1 test each.

### 6a. RED

`GroupRow.test.tsx` (mirror the existing "offers Undo on the split-success toast"):

```ts
test('offers Undo on the group-delete toast', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    if ((m as { type: string }).type === 'GROUP_DELETE') cb?.({ ok: true, data: { operationId: 'opG' } });
    else cb?.({ ok: true });
    return true;
  });
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /xóa nhóm|delete group/i }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /xóa|delete/i }));
  });
  const undo = await screen.findByRole('button', { name: translate('vi', 'history.undo') });
  fireEvent.click(undo);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    { type: 'OPERATION_UNDO', id: 'opG' },
    expect.any(Function),
  );
});
```

`App.test.tsx` (the session rail's delete -> confirm path; there is already a delete-confirm
test to model the click sequence on):

```ts
test('a session delete offers Undo on the toast', async () => {
  // getState returns twoSessionsState(); SESSION_DELETE replies { ok: true, data: { operationId: 'opS' } }
  render(<I18nProvider><App /></I18nProvider>);
  // click the rail delete for the active/other session, confirm
  const undo = await screen.findByRole('button', { name: translate('vi', 'history.undo') });
  fireEvent.click(undo);
  expect(gChrome.runtime.sendMessage).toHaveBeenCalledWith(
    { type: 'OPERATION_UNDO', id: 'opS' },
    expect.any(Function),
  );
});
```

Run → RED.

### 6b. GREEN

`GroupRow.tsx` — the delete confirm currently does `void send(...)`. Change to read the response
and show the toast:

```ts
void send({ type: 'GROUP_DELETE', sessionId, groupId: group.id })
  .then((res) => {
    if (!res.ok) {
      toast(errorMessage(res.error, t), 'error');
      return;
    }
    const operationId = (res.data as { operationId?: string } | undefined)?.operationId;
    showUndoToast(t('undo.toast.groupDeleted'), operationId, t);
  })
  .catch((e) => toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error'));
```

`App.tsx` — the session delete confirm:

```ts
void send({ type: 'SESSION_DELETE', id: deleteTarget.id })
  .then((res) => {
    if (!res.ok) {
      toast(errorMessage(res.error, t), 'error');
      return;
    }
    const operationId = (res.data as { operationId?: string } | undefined)?.operationId;
    showUndoToast(t('undo.toast.sessionDeleted', { name: deleteTarget.name }), operationId, t);
  })
  .catch((e) => toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error'));
```

Add the 2 catalog keys to `en` and `vi` in `messages.ts`:

```ts
'undo.toast.groupDeleted': 'Group deleted',
'undo.toast.sessionDeleted': 'Session {name} deleted',
```

`vi` (wording free, non-identical to `en`):

```ts
'undo.toast.groupDeleted': 'Đã xóa nhóm',
'undo.toast.sessionDeleted': 'Đã xóa phiên {name}',
```

(Confirm `MessageValue` supports interpolation — `undo.toast.bulkDeleted` already uses
`{count}`, so `{name}` is fine. If plural forms are used, provide `one`/`other`; a simple string is
acceptable here.)

Run `npx jest GroupRow.test App.test` → GREEN. Then `npx tsc --noEmit` and `npm run build`.

### 6c. Commit

`feat(extension): offer Undo on group and session deletes`

---

## Task 7 — end-to-end: a real group delete and a real session delete, undone

Files:
- `extension/e2e/undo.spec.ts` — 2 new tests.

`seed()` currently creates one session and returns only `{ email, password }`. Extend it to also
return the session id (add `sid` to the returned object; existing callers ignore extra fields) —
or add a sibling helper `seedSession(...)` returning `{ email, password, sessionId, groupId }`.
A `seed` that returns the group id requires the group to be created; the simplest path is to
seed via sync with a `groupTitle`, then read the group id from the current session state via
`GET_SESSION` in the browser, or just drive the delete purely through the UI.

Follow the existing spec's conventions: one fresh user per test, `translate('vi', ...)` for every
label, a 30s wait for the first cold search is **not** needed here.

Two tests:
1. **Group delete undo.** Seed a group with two tabs. Open the manager, expand the group, click
   its delete button, confirm. Assert the group disappears, the toast shows the Undo action,
   click it, assert the group (and its tabs) are back.
2. **Session delete undo.** Seed one session, open the manager, delete the session from the rail
   (confirm), assert the rail drops it, click the toast Undo, assert it returns.

Run `npx playwright test e2e/undo.spec.ts` (backend container must be **rebuilt** first:
`docker compose build backend; docker compose up -d backend`, else `GET /operations` and the new
log rows are stale). All tests green.

### Commit

`test(extension): e2e undo for group and session deletes`

---

## Task 7b — whole-branch review

Run `bash .agents/skills/subagent-driven-development/scripts/review-package <plan> <base> <HEAD>`
with full SHAs (`fce1c32..HEAD`), dispatch a fresh read-only reviewer against
`task-reviewer-prompt.md`, then apply any Critical/Important in a fix wave and re-review. Record
the outcome in the ledger.

---

## Task 8 — docs: decisions, history, ledger

Files:
- `docs/decisions.md` — new `P5g-D1`..`P5g-D8` section.
- `AGENTS.md` — update owed item 0e (item 3 COMPLETED; state the remaining non-goal) and append
  the round's History block.
- `.superpowers/sdd/2026-10-11-undo-group-session-delete/progress.md` — the ledger (gitignored).

Run `node scripts/check-english.mjs` (must be clean, file count grows) and
`node scripts/check-english.test.mjs` (all rules pass). Commit
`docs: record the group/session delete undo round (P5g)`.

---

## Verification (run by the controller at the end)

- backend: `npx jest` (unit), `npm run test:e2e`, `npm run lint`, `npx tsc --noEmit`.
- extension: `npx jest`, `npx tsc --noEmit`, `npm run build`, `npx playwright test`.
- guard: `node scripts/check-english.mjs` + `node scripts/check-english.test.mjs`.
- `git diff --stat <base> HEAD -- ai-service` empty.

Then merge `feat/...` into `main` with `git merge --ff-only` and delete the branch (Linear
history — no merge commits).

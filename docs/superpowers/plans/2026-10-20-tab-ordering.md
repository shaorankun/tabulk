# Tab ordering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A session's tabs have a persisted, user-controlled order that the manager shows and edits (drag within/between groups, per-group Sort by site) and that Load/Restore reproduces when opening new tabs.

**Architecture:** The order lives in Postgres (`Tab.position`, dense per group). All reads sort `position, createdAt, id`; all writes that change membership or order renormalise the affected groups in one transaction. The extension computes the Sort permutation locally with a pure rule and sends the resulting id list; drag and drop is plain HTML5 DnD on a per-row handle.

**Tech Stack:** NestJS + Prisma + Postgres, Vitest (unit + e2e) on the backend; React + Jest/RTL + Playwright in `extension/`; no new dependency.

**Spec:** `docs/superpowers/specs/2026-10-20-tab-ordering-design.md`

## Global Constraints

- All repo content (code, comments, test names, docs, commit messages) is English. User-facing strings come from `extension/src/shared/i18n/messages.ts` only; `node scripts/check-english.mjs` must stay clean.
- Backend and extension contracts change together in the same branch; every backend task lands before the extension task that calls it.
- No new runtime dependency (TO6): the domain rule is hand-written.
- TDD: write the failing test, run it, see the exact failure, implement, re-run. Every pin must be mutation-proved once (break the line, watch the named test fail, restore).
- Ordering is total: `ORDER BY position, createdAt, id` everywhere a tab array leaves the backend (`GET /sessions/:id`, group reads, sync's own reads, undo snapshots).
- Positions are per group, dense after any membership/order write; `0..n-1`.
- Backend source changes need `docker compose build backend && docker compose up -d backend` before any Playwright run (stale-container trap).
- No undo for reordering (TO10); no optimistic reorder in the manager - write, then `sessionTouchedAt` -> refetch.
- The user-facing decision TO3 is load-bearing: **capture never reorders existing tabs**.

## Review Focus

- Dropping a tab onto its own current slot (upper half of itself, or the row just below where it started) must be a no-op: no request, no error toast, no flicker (Task 7).
- A stale client order (another device added or removed a tab since this list rendered) must produce `400 order-mismatch`, and the UI must refetch rather than keep a half-applied order (Task 2 + Task 7).
- Sort over unusable URLs (`chrome://`, `file://`, unparseable strings, IP literals, `localhost`) must not crash and must keep a stable order (Task 6).
- `position` beyond the target length, or a `PATCH /tabs/:id` with only `position`/only `groupId`, must append/succeed and never 500 (Task 3).
- Reordering a **dormant** session (not loaded in any window) must work: order is backend data, so drag/Sort must not be gated on `live` (Tasks 7-9).

---

### Task 1: `Tab.position`, migration backfill, append-only create/sync, ordered reads

**Files:**
- Modify: `backend/prisma/schema.prisma` (the `Tab` model)
- Create: `backend/prisma/migrations/20261020120000_add_tab_position/migration.sql`
- Modify: `backend/src/tabs/tabs.service.ts:15-26` (`create`)
- Modify: `backend/src/sync/sync.service.ts:25-121`
- Modify: `backend/src/sessions/sessions.service.ts:43-51` (`findOne`)
- Test: `backend/src/tabs/tabs.service.spec.ts`
- Test: `backend/test/tabs.e2e-spec.ts`, `backend/test/sync.e2e-spec.ts`, `backend/test/sessions.e2e-spec.ts`

**Interfaces:**
- Produces: `Tab.position: number` on every Prisma `Tab`; every tab array from the API is sorted by `position, createdAt, id`; `tabs.create` and `syncTabs` append at `max(position) + 1`.

- [ ] **Step 1: Write the failing unit test for append-on-create**

Add to `backend/src/tabs/tabs.service.spec.ts` inside `describe('TabsService')`:

```ts
  it('create appends at max(position) + 1 inside the group', async () => {
    // The spec's mock object has no group/ggregate members yet; assign them through
    // index access so the file type-checks without widening the fixture for every test.
    (mockPrisma as any).group = {
      findUnique: vi.fn().mockResolvedValue({
        id: 'g1', sessionId: 's1', session: { userId: 'u1' },
      }),
    };
    Object.assign(mockPrisma.tab, {
      aggregate: vi.fn().mockResolvedValue({ _max: { position: 4 } }),
    });
    mockPrisma.tab.create = vi.fn().mockResolvedValue({ id: 't-new', position: 5 });

    await service.create('g1', 'u1', 'New', 'https://new.com');

    expect(mockPrisma.tab.create).toHaveBeenCalledWith({
      data: { title: 'New', url: 'https://new.com', groupId: 'g1', position: 5 },
    });
  });

  it('create starts a group at 0 when it has no tabs yet', async () => {
    (mockPrisma as any).group = {
      findUnique: vi.fn().mockResolvedValue({
        id: 'g1', sessionId: 's1', session: { userId: 'u1' },
      }),
    };
    Object.assign(mockPrisma.tab, {
      aggregate: vi.fn().mockResolvedValue({ _max: { position: null } }),
    });
    mockPrisma.tab.create = vi.fn().mockResolvedValue({ id: 't-first', position: 0 });

    await service.create('g1', 'u1', 'First', 'https://first.com');

    expect(mockPrisma.tab.create).toHaveBeenCalledWith({
      data: { title: 'First', url: 'https://first.com', groupId: 'g1', position: 0 },
    });
  });
```

- [ ] **Step 2: Run it and read the failure**

Run: `cd backend; npx vitest run src/tabs/tabs.service.spec.ts`
Expected: FAIL - `mockPrisma.tab.aggregate is not a function` (the service does not compute a position yet).

- [ ] **Step 3: Add the column and the migration**

In `backend/prisma/schema.prisma`, inside `model Tab` add above the closing brace:

```prisma
  position       Int                         @default(0)

  @@index([groupId, position])
```

Create `backend/prisma/migrations/20261020120000_add_tab_position/migration.sql`:

```sql
ALTER TABLE "Tab" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;

UPDATE "Tab" t
SET "position" = s.rn
FROM (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY "groupId" ORDER BY "createdAt", id) - 1 AS rn
  FROM "Tab"
) s
WHERE t.id = s.id;

CREATE INDEX "Tab_groupId_position_idx" ON "Tab"("groupId", "position");
```

Apply it (this is the no-TTY-safe route used by earlier rounds):

```powershell
cd backend
npx prisma migrate deploy
npx prisma generate
```

Expected: one migration applied, no prompt, and `Tab` in `node_modules/.prisma/client` now has `position`.

- [ ] **Step 4: Implement append-on-create**

Replace `create` in `backend/src/tabs/tabs.service.ts`:

```ts
  async create(groupId: string, userId: string, title: string, url: string) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
      include: { session: true },
    });
    if (!group) throw new NotFoundException('Group not found');
    if (group.session.userId !== userId) throw new ForbiddenException();

    // Append, never insert: creation has no position information, and a concurrent
    // create can therefore land on the same number - the read's createdAt/id tie-break
    // keeps the order total anyway (TO1).
    const last = await this.prisma.tab.aggregate({
      where: { groupId },
      _max: { position: true },
    });
    const tab = await this.prisma.tab.create({
      data: { title, url, groupId, position: (last._max.position ?? -1) + 1 },
    });
    await this.embedQueue.add('embed', { tabId: tab.id, title, url }); // fire and forget
    return tab;
  }
```

- [ ] **Step 5: Run the unit tests**

Run: `cd backend; npx vitest run src/tabs/tabs.service.spec.ts`
Expected: PASS (4 tests).

- [ ] **Step 6: Append-only sync (RED first)**

Add to `backend/test/sync.e2e-spec.ts` inside the top-level `describe`, after the existing sync cases (create the session/group variables the file already sets up; the assertions below use only the sync endpoint and `GET /sessions/:id`):

```ts
    it('appends new tabs and never reorders known ones (TO3)', async () => {
      const sess = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Order sync' });
      const id = sess.body.id as string;

      const first = await request(app.getHttpServer())
        .post(`/sessions/${id}/sync`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          tabs: [
            { title: 'A', url: 'https://a.example.com/a', groupTitle: 'Work' },
            { title: 'B', url: 'https://b.example.com/b', groupTitle: 'Work' },
          ],
        });
      expect(first.status).toBe(200);

      const read = await request(app.getHttpServer())
        .get(`/sessions/${id}`)
        .set('Authorization', `Bearer ${token}`);
      const group = read.body.groups.find((g: any) => g.name === 'Work');
      expect(group.tabs.map((t: any) => [t.title, t.position])).toEqual([
        ['A', 0],
        ['B', 1],
      ]);

      // A tab moved in Chrome to another group goes to the END of the target group,
      // and the known tabs keep their positions.
      await request(app.getHttpServer())
        .post(`/sessions/${id}/sync`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          tabs: [
            { title: 'A', url: 'https://a.example.com/a', groupTitle: 'Work' },
            { title: 'B', url: 'https://b.example.com/b', groupTitle: 'Archive' },
            { title: 'C', url: 'https://c.example.com/c', groupTitle: 'Work' },
          ],
        });

      const again = await request(app.getHttpServer())
        .get(`/sessions/${id}`)
        .set('Authorization', `Bearer ${token}`);
      const work = again.body.groups.find((g: any) => g.name === 'Work');
      const archive = again.body.groups.find((g: any) => g.name === 'Archive');
      expect(work.tabs.map((t: any) => t.title)).toEqual(['A', 'C']);
      expect(work.tabs.map((t: any) => t.position)).toEqual([0, 1]);
      expect(archive.tabs.map((t: any) => t.title)).toEqual(['B']);
      expect(archive.tabs[0].position).toBe(0);
    });
```

Run: `cd backend; npm run test:e2e -- --testPathPattern sync` (or `npx vitest run --config vitest.config.e2e.ts test/sync.e2e-spec.ts`)
Expected: FAIL - `position` is `undefined`/all zero, so the arrays do not match.

- [ ] **Step 7: Implement append-only sync**

In `backend/src/sync/sync.service.ts`, replace the transaction body with the version below. The `nextPosition` map is the single source of the running maximum; `toMove` consumes one slot, `toAdd` consumes one slot, and a source group that lost a tab is renumbered:

```ts
    await this.prisma.$transaction(async (tx) => {
      // A group is identified by its name inside one session. Two sessions may
      // each have a "Research"; that is not a collision.
      const cache = new Map<string, { id: string }>(
        existingGroups.map((g) => [g.name, { id: g.id }]),
      );
      const maxPosition = new Map<string, number>();
      for (const g of existingGroups) {
        for (const t of g.tabs) {
          const cur = maxPosition.get(g.id) ?? -1;
          if (t.position > cur) maxPosition.set(g.id, t.position);
        }
      }
      const nextPosition = (groupId: string): number => {
        const next = (maxPosition.get(groupId) ?? -1) + 1;
        maxPosition.set(groupId, next);
        return next;
      };
      const resolveGroup = async (name: string): Promise<{ id: string }> => {
        const hit = cache.get(name);
        if (hit) return hit;
        const found = await tx.group.findFirst({ where: { sessionId, name } });
        const group = found ?? (await tx.group.create({ data: { sessionId, name } }));
        cache.set(name, group);
        return group;
      };
      const renumber = async (groupId: string) => {
        const rows = await tx.tab.findMany({
          where: { groupId },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true },
        });
        for (let i = 0; i < rows.length; i++) {
          await tx.tab.update({ where: { id: rows[i].id }, data: { position: i } });
        }
        maxPosition.set(groupId, rows.length - 1);
      };

      // A tab whose Chrome group title names a different group has moved in
      // Chrome: file it at the end of that group. No groupTitle is no
      // information, not a move to Synced, so a failed group read never scatters.
      const emptied = new Set<string>();
      for (const t of refreshed) {
        const saved = existingByUrl.get(t.url)!;
        const target = t.groupTitle;
        if (target && target !== saved.groupName) {
          const targetGroup = await resolveGroup(target);
          await tx.tab.update({
            where: { id: saved.id },
            data: { groupId: targetGroup.id, position: nextPosition(targetGroup.id) },
          });
          emptied.add(saved.groupId);
        }
      }
      for (const groupId of emptied) await renumber(groupId);
      // upsert-light: the URL already exists -> update title/favIconUrl (do not create a new row)
      for (const t of refreshed) {
        const saved = existingByUrl.get(t.url)!;
        const metadataChanged = saved.title !== t.title || t.favIconUrl !== undefined;
        // Every tab present in the capture counts as one access, even when its
        // title did not change - that is the point of accessCount. Position is
        // deliberately untouched (TO3): a manual order survives every capture.
        await tx.tab.update({
          where: { id: saved.id },
          data: {
            ...(metadataChanged ? { title: t.title, favIconUrl: t.favIconUrl ?? null } : {}),
            ...(t.lastAccessedAt ? { lastAccessedAt: new Date(t.lastAccessedAt) } : {}),
            accessCount: { increment: 1 },
          },
        });
      }
      for (const t of toAdd) {
        const group = await resolveGroup(t.groupTitle || 'Synced');
        const tab = await tx.tab.create({
          // Explicit shape, not {...t}: groupTitle is not a column on Tab and
          // Prisma rejects the unknown field.
          data: {
            title: t.title,
            url: t.url,
            favIconUrl: t.favIconUrl ?? null,
            groupId: group.id,
            position: nextPosition(group.id),
            lastAccessedAt: t.lastAccessedAt ? new Date(t.lastAccessedAt) : null,
            accessCount: 1,
          },
        });
        created.push(tab);
      }
    });
```

- [ ] **Step 8: Re-run the sync e2e**

Run: `cd backend; npx vitest run --config vitest.config.e2e.ts test/sync.e2e-spec.ts`
Expected: PASS, including the new case.

- [ ] **Step 9: Ordered reads (RED, then GREEN)**

Add to `backend/test/sessions.e2e-spec.ts`:

```ts
    it('returns groups and tabs in a stable order (TO9)', async () => {
      const sess = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Order read' });
      const id = sess.body.id as string;
      for (const name of ['Zeta', 'Alpha', 'Mid']) {
        await request(app.getHttpServer())
          .post(`/sessions/${id}/groups`)
          .set('Authorization', `Bearer ${token}`)
          .send({ name });
      }
      const res = await request(app.getHttpServer())
        .get(`/sessions/${id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      // Creation order, not name order: the user's groups are created in the order they
      // chose, and restore uses this array as its plan.
      expect(res.body.groups.map((g: any) => g.name)).toEqual(['Zeta', 'Alpha', 'Mid']);
    });
```

Run it; expected: FAIL only if Postgres happens to sort differently (it usually passes on a small table, which is exactly why the pin is the `orderBy` argument). Then change `findOne` in `backend/src/sessions/sessions.service.ts`:

```ts
  async findOne(id: string, userId: string) {
    const session = await this.prisma.session.findUnique({
      where: { id },
      include: {
        groups: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: {
            tabs: {
              orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
            },
          },
        },
      },
    });
    if (!session) throw new NotFoundException('Session not found');
    if (session.userId !== userId) throw new ForbiddenException();
    return session;
  }
```

- [ ] **Step 10: Full backend checks and commit**

Run: `cd backend; npx vitest run; npx vitest run --config vitest.config.e2e.ts; npx tsc --noEmit; npm run lint`
Expected: all green (the e2e suite runs against the compose DB; start it first with `docker compose up -d` from the repo root).

```bash
git add backend/prisma backend/src/tabs/tabs.service.ts backend/src/tabs/tabs.service.spec.ts backend/src/sync/sync.service.ts backend/src/sessions/sessions.service.ts backend/test
git commit -m "feat(backend): tab position column, append-only sync and ordered reads (TO1-TO3, TO9)"
```

---

### Task 2: `PATCH /groups/:id/order`

**Files:**
- Modify: `backend/src/groups/dto/group.dto.ts`
- Modify: `backend/src/groups/groups.service.ts` (add `reorder`)
- Modify: `backend/src/groups/groups.controller.ts`
- Test: `backend/src/groups/groups.service.spec.ts`
- Test: `backend/test/groups.e2e-spec.ts`

**Interfaces:**
- Produces: `GroupsService.reorder(id: string, userId: string, tabIds: string[]): Promise<void>` throwing `BadRequestException('order-mismatch')` on any non-permutation; route `PATCH /groups/:id/order` -> `204`.

- [ ] **Step 1: Write the failing unit test**

Add to `backend/src/groups/groups.service.spec.ts` (the file already builds a `TestingModule` with a DISTINCT `tx` client and a `$transaction` that passes it; write against `tx`, not `prisma`, because the service must reorder inside the transaction):

```ts
  it('reorder writes 0..n-1 in the requested order', async () => {
    tx.group.findUnique.mockResolvedValue({
      id: 'g1',
      sessionId: 's1',
      session: { userId: 'u1' },
      tabs: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    });
    tx.tab.update.mockResolvedValue({});

    await service.reorder('g1', 'u1', ['c', 'a', 'b']);

    expect(tx.tab.update.mock.calls.map((c: any[]) => c[0])).toEqual([
      { where: { id: 'c' }, data: { position: 0 } },
      { where: { id: 'a' }, data: { position: 1 } },
      { where: { id: 'b' }, data: { position: 2 } },
    ]);
  });

  it('reorder rejects a list that is not a permutation and writes nothing', async () => {
    tx.group.findUnique.mockResolvedValue({
      id: 'g1',
      sessionId: 's1',
      session: { userId: 'u1' },
      tabs: [{ id: 'a' }, { id: 'b' }],
    });

    await expect(service.reorder('g1', 'u1', ['a'])).rejects.toThrow('order-mismatch');
    expect(tx.tab.update).not.toHaveBeenCalled();
  });
```

- [ ] **Step 2: Run it and read the failure**

Run: `cd backend; npx vitest run src/groups/groups.service.spec.ts`
Expected: FAIL - `service.reorder is not a function`.

- [ ] **Step 3: Implement the DTO, the service and the route**

`backend/src/groups/dto/group.dto.ts` append:

```ts
export class GroupOrderDto {
  @ApiProperty({ example: ['cmt1', 'cmt2'], type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  tabIds: string[];
}
```

Add imports at the top of that file: `IsArray`, `ArrayNotEmpty`, `IsString`, `MinLength` from `class-validator`.

`backend/src/groups/groups.service.ts` add `BadRequestException` to the Nest import, then this method:

```ts
  async reorder(id: string, userId: string, tabIds: string[]) {
    await this.prisma.$transaction(async (tx) => {
      const group = await tx.group.findUnique({
        where: { id },
        include: { session: true, tabs: { select: { id: true } } },
      });
      if (!group) throw new NotFoundException('Group not found');
      if (group.session.userId !== userId) throw new ForbiddenException();

      // A permutation of exactly this group's tabs, or nothing at all: a client that
      // saw a stale list must not be able to drop or duplicate a row (TO4).
      const current = group.tabs.map((t) => t.id);
      const unique = new Set(tabIds).size === tabIds.length;
      const belong = tabIds.every((tid) => current.includes(tid));
      if (!unique || !belong || tabIds.length !== current.length) {
        throw new BadRequestException('order-mismatch');
      }

      // updateMany cannot set a different value per row; groups are small (hundreds at
      // worst) and this runs inside one transaction.
      for (let i = 0; i < tabIds.length; i++) {
        await tx.tab.update({ where: { id: tabIds[i] }, data: { position: i } });
      }
    });
  }
```

`backend/src/groups/groups.controller.ts` add (and import `Patch` from `@nestjs/common`, `GroupOrderDto`):

```ts
  @Patch('groups/:id/order')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Reorder the tabs of a group' })
  reorder(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
    @Body() dto: GroupOrderDto,
  ) {
    return this.groups.reorder(id, user.id, dto.tabIds);
  }
```

- [ ] **Step 4: Run the unit test**

Run: `cd backend; npx vitest run src/groups/groups.service.spec.ts`
Expected: PASS.

- [ ] **Step 5: Write the e2e cases (RED first is not meaningful here - the route exists) and run them**

Add to `backend/test/groups.e2e-spec.ts`:

```ts
  describe('PATCH /groups/:id/order', () => {
    it('204 and the stored order follows the request', async () => {
      const sess = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Order group' });
      const sid = sess.body.id as string;
      const grp = await request(app.getHttpServer())
        .post(`/sessions/${sid}/groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Order' });
      const gid = grp.body.id as string;
      const ids: string[] = [];
      for (const title of ['One', 'Two', 'Three']) {
        const t = await request(app.getHttpServer())
          .post(`/groups/${gid}/tabs`)
          .set('Authorization', `Bearer ${token}`)
          .send({ title, url: `https://example.com/${title.toLowerCase()}` });
        ids.push(t.body.id);
      }

      await request(app.getHttpServer())
        .patch(`/groups/${gid}/order`)
        .set('Authorization', `Bearer ${token}`)
        .send({ tabIds: [ids[2], ids[0], ids[1]] })
        .expect(204);

      const read = await request(app.getHttpServer())
        .get(`/sessions/${sid}`)
        .set('Authorization', `Bearer ${token}`);
      expect(read.body.groups[0].tabs.map((t: any) => t.title)).toEqual([
        'Three',
        'One',
        'Two',
      ]);
      expect(read.body.groups[0].tabs.map((t: any) => t.position)).toEqual([0, 1, 2]);
    });

    it('400 order-mismatch on a missing, duplicated or foreign id, and the order is untouched', async () => {
      const sess = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Order mismatch' });
      const sid = sess.body.id as string;
      const grp = await request(app.getHttpServer())
        .post(`/sessions/${sid}/groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Order' });
      const gid = grp.body.id as string;
      const a = await request(app.getHttpServer())
        .post(`/groups/${gid}/tabs`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'A', url: 'https://example.com/om-a' });
      const b = await request(app.getHttpServer())
        .post(`/groups/${gid}/tabs`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'B', url: 'https://example.com/om-b' });

      for (const tabIds of [[a.body.id], [a.body.id, a.body.id], [a.body.id, 'nope']]) {
        const res = await request(app.getHttpServer())
          .patch(`/groups/${gid}/order`)
          .set('Authorization', `Bearer ${token}`)
          .send({ tabIds })
          .expect(400);
        expect(res.body.message).toBe('order-mismatch');
      }

      const read = await request(app.getHttpServer())
        .get(`/sessions/${sid}`)
        .set('Authorization', `Bearer ${token}`);
      expect(read.body.groups[0].tabs.map((t: any) => t.title)).toEqual(['A', 'B']);
      expect(b.body.id).toBeDefined();
    });

    it('403 when another user reorders the group', async () => {
      const sess = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Order 403' });
      const grp = await request(app.getHttpServer())
        .post(`/sessions/${sess.body.id}/groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Order' });
      const tab = await request(app.getHttpServer())
        .post(`/groups/${grp.body.id}/tabs`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Mine', url: 'https://example.com/order-403' });
      await request(app.getHttpServer())
        .patch(`/groups/${grp.body.id}/order`)
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ tabIds: [tab.body.id] })
        .expect(403);
    });
  });
```

Run: `cd backend; npx vitest run --config vitest.config.e2e.ts test/groups.e2e-spec.ts`
Expected: PASS (the 403 case also proves the ownership check runs before the permutation check).

- [ ] **Step 6: Commit**

```bash
git add backend/src/groups backend/test/groups.e2e-spec.ts
git commit -m "feat(backend): reorder a group's tabs atomically (TO4)"
```

---

### Task 3: `PATCH /tabs/:id` with an optional `position`

**Files:**
- Modify: `backend/src/tabs/dto/tab.dto.ts`
- Modify: `backend/src/tabs/tabs.service.ts` (`move`)
- Modify: `backend/src/tabs/tabs.controller.ts`
- Test: `backend/src/tabs/tabs.service.spec.ts`
- Test: `backend/test/tabs.e2e-spec.ts`

**Interfaces:**
- Produces: `TabsService.move(id, userId, targetGroupId?: string, position?: number): Promise<Tab>`; absent `groupId` means "same group", absent/too-large `position` means append. Returns the moved tab including `position`.

- [ ] **Step 1: Write the failing unit test**

Add to `backend/src/tabs/tabs.service.spec.ts`:

```ts
  it('move with a position inserts at that index and renumbers both groups', async () => {
    mockPrisma.tab.findUnique.mockResolvedValue({
      id: 't2',
      title: 'Tab B',
      url: 'https://b.com',
      groupId: 'g1',
      group: { id: 'g1', sessionId: 's1', session: { userId: 'u1' } },
    });
    mockPrisma.group = {
      findUnique: vi.fn().mockResolvedValue({ id: 'g2', sessionId: 's1', session: { userId: 'u1' } }),
    };
    mockPrisma.tab.findMany = vi
      .fn()
      .mockResolvedValueOnce([{ id: 't1' }, { id: 't2' }, { id: 't3' }]) // source
      .mockResolvedValueOnce([{ id: 'x1' }, { id: 'x2' }]); // target
    mockPrisma.tab.update = vi.fn().mockResolvedValue({});
    mockPrisma.tab.updateMany = vi.fn();
    mockPrisma.tab.findUniqueOrThrow = vi.fn().mockResolvedValue({ id: 't2', position: 1 });
    mockPrisma.$transaction = vi.fn((fn: (tx: any) => unknown) => fn(mockPrisma));

    const moved = await service.move('t2', 'u1', 'g2', 1);

    const writes = mockPrisma.tab.update.mock.calls.map((c: any[]) => c[0]);
    expect(writes).toContainEqual({ where: { id: 't2' }, data: { groupId: 'g2' } });
    expect(writes).toContainEqual({ where: { id: 'x1' }, data: { position: 0 } });
    expect(writes).toContainEqual({ where: { id: 't2' }, data: { position: 1 } });
    expect(writes).toContainEqual({ where: { id: 'x2' }, data: { position: 2 } });
    expect(writes).toContainEqual({ where: { id: 't1' }, data: { position: 0 } });
    expect(writes).toContainEqual({ where: { id: 't3' }, data: { position: 1 } });
    expect(moved).toEqual({ id: 't2', position: 1 });
  });

  it('move without a position appends to the target group', async () => {
    mockPrisma.tab.findUnique.mockResolvedValue({
      id: 't2',
      title: 'Tab B',
      url: 'https://b.com',
      groupId: 'g1',
      group: { id: 'g1', sessionId: 's1', session: { userId: 'u1' } },
    });
    mockPrisma.group = {
      findUnique: vi.fn().mockResolvedValue({ id: 'g2', sessionId: 's1', session: { userId: 'u1' } }),
    };
    mockPrisma.tab.findMany = vi
      .fn()
      .mockResolvedValueOnce([{ id: 't1' }, { id: 't2' }])
      .mockResolvedValueOnce([{ id: 'x1' }, { id: 'x2' }]);
    mockPrisma.tab.update = vi.fn().mockResolvedValue({});
    mockPrisma.$transaction = vi.fn((fn: (tx: any) => unknown) => fn(mockPrisma));

    await service.move('t2', 'u1', 'g2');

    const writes = mockPrisma.tab.update.mock.calls.map((c: any[]) => c[0]);
    expect(writes).toContainEqual({ where: { id: 't2' }, data: { position: 2 } });
  });
```

- [ ] **Step 2: Run it and read the failure**

Run: `cd backend; npx vitest run src/tabs/tabs.service.spec.ts`
Expected: FAIL - the current `move` calls `prisma.tab.update` once with only `groupId`, so both new expectations miss.

- [ ] **Step 3: Implement**

`backend/src/tabs/dto/tab.dto.ts` replace `MoveTabDto`:

```ts
export class MoveTabDto {
  @ApiProperty({ example: 'cmuyz', required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  groupId?: string;

  @ApiProperty({ example: 1, required: false, minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  position?: number;
}
```

Add `IsOptional` and `IsInt`, `Min` to the `class-validator` import.

`backend/src/tabs/tabs.service.ts` replace `move`:

```ts
  async move(id: string, userId: string, targetGroupId?: string, position?: number) {
    const tab = await this.prisma.tab.findUnique({
      where: { id },
      include: { group: { include: { session: true } } },
    });
    if (!tab) throw new NotFoundException('Tab not found');
    if (tab.group.session.userId !== userId) throw new ForbiddenException();

    const targetId = targetGroupId ?? tab.groupId;
    const target = await this.prisma.group.findUnique({
      where: { id: targetId },
      include: { session: true },
    });
    if (!target) throw new NotFoundException('Group not found');
    if (target.session.userId !== userId) throw new ForbiddenException();
    if (target.sessionId !== tab.group.sessionId) {
      throw new ConflictException('Cannot move tab across sessions');
    }

    return this.prisma.$transaction(async (tx) => {
      const order = [{ position: 'asc' as const }, { createdAt: 'asc' as const }, { id: 'asc' as const }];
      const sourceIds = (
        await tx.tab.findMany({
          where: { groupId: tab.groupId },
          orderBy: order,
          select: { id: true },
        })
      )
        .map((t) => t.id)
        .filter((tid) => tid !== id);
      const targetIds =
        targetId === tab.groupId
          ? [...sourceIds]
          : (
              await tx.tab.findMany({
                where: { groupId: targetId },
                orderBy: order,
                select: { id: true },
              })
            ).map((t) => t.id);

      const at = Math.min(Math.max(position ?? targetIds.length, 0), targetIds.length);
      targetIds.splice(at, 0, id);

      await tx.tab.update({ where: { id }, data: { groupId: targetId } });
      for (let i = 0; i < targetIds.length; i++) {
        await tx.tab.update({ where: { id: targetIds[i] }, data: { position: i } });
      }
      if (targetId !== tab.groupId) {
        for (let i = 0; i < sourceIds.length; i++) {
          await tx.tab.update({ where: { id: sourceIds[i] }, data: { position: i } });
        }
      }
      return tx.tab.findUniqueOrThrow({ where: { id } });
    });
  }
```

`backend/src/tabs/tabs.controller.ts` pass both fields and update the summary:

```ts
  @Patch('tabs/:id')
  @ApiOperation({ summary: 'Move a tab, optionally to a position inside the target group' })
  move(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
    @Body() dto: MoveTabDto,
  ) {
    return this.tabs.move(id, user.id, dto.groupId, dto.position);
  }
```

- [ ] **Step 4: Run the unit tests**

Run: `cd backend; npx vitest run src/tabs/tabs.service.spec.ts`
Expected: PASS.

- [ ] **Step 5: Add the e2e cases and run them**

Add to `backend/test/tabs.e2e-spec.ts`:

```ts
  describe('PATCH /tabs/:id with a position', () => {
    it('inserts a tab across groups at the requested index and renumbers both', async () => {
      const sess = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Move order' });
      const sid = sess.body.id as string;
      const from = await request(app.getHttpServer())
        .post(`/sessions/${sid}/groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'From' });
      const to = await request(app.getHttpServer())
        .post(`/sessions/${sid}/groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'To' });
      const mk = async (groupId: string, title: string) =>
        (
          await request(app.getHttpServer())
            .post(`/groups/${groupId}/tabs`)
            .set('Authorization', `Bearer ${token}`)
            .send({ title, url: `https://example.com/mo-${title}` })
        ).body.id as string;

      const f1 = await mk(from.body.id, 'f1');
      const f2 = await mk(from.body.id, 'f2');
      const f3 = await mk(from.body.id, 'f3');
      const t1 = await mk(to.body.id, 't1');
      const t2 = await mk(to.body.id, 't2');

      const moved = await request(app.getHttpServer())
        .patch(`/tabs/${f2}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ groupId: to.body.id, position: 1 })
        .expect(200);
      expect(moved.body.position).toBe(1);

      const read = await request(app.getHttpServer())
        .get(`/sessions/${sid}`)
        .set('Authorization', `Bearer ${token}`);
      const readTo = read.body.groups.find((g: any) => g.id === to.body.id);
      const readFrom = read.body.groups.find((g: any) => g.id === from.body.id);
      expect(readTo.tabs.map((t: any) => t.title)).toEqual(['t1', 'f2', 't2']);
      expect(readFrom.tabs.map((t: any) => t.title)).toEqual(['f1', 'f3']);
      expect(readFrom.tabs.map((t: any) => t.position)).toEqual([0, 1]);
      expect(f1 && f3 && t1 && t2).toBeTruthy();
    });

    it('appends when position is beyond the end and reorders within one group', async () => {
      const sess = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Move within' });
      const grp = await request(app.getHttpServer())
        .post(`/sessions/${sess.body.id}/groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Within' });
      const ids: string[] = [];
      for (const title of ['one', 'two', 'three']) {
        const r = await request(app.getHttpServer())
          .post(`/groups/${grp.body.id}/tabs`)
          .set('Authorization', `Bearer ${token}`)
          .send({ title, url: `https://example.com/mw-${title}` });
        ids.push(r.body.id);
      }

      await request(app.getHttpServer())
        .patch(`/tabs/${ids[2]}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ position: 0 })
        .expect(200);
      await request(app.getHttpServer())
        .patch(`/tabs/${ids[1]}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ position: 99 })
        .expect(200);

      const read = await request(app.getHttpServer())
        .get(`/sessions/${sess.body.id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(read.body.groups[0].tabs.map((t: any) => t.title)).toEqual([
        'three',
        'one',
        'two',
      ]);
    });
  });
```

Run: `cd backend; npx vitest run --config vitest.config.e2e.ts test/tabs.e2e-spec.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/src/tabs backend/test/tabs.e2e-spec.ts
git commit -m "feat(backend): insert a tab at a position and renumber its groups (TO5)"
```

---

### Task 4: Undo/redo snapshots keep positions

**Files:**
- Modify: `backend/src/operations/operations.service.ts` (`TabSnapshot`, `TabDeletePayload`, `tabCreateData`, the tab-delete inverse, the group/session restore loops)
- Modify: `backend/src/tabs/tabs.service.ts` (the `tab-delete` payload)
- Modify: `backend/src/groups/groups.service.ts` (`snapshotTab`)
- Modify: `backend/src/sessions/sessions.service.ts` (the `session-delete` snapshot's inline tab map)
- Test: `backend/test/operations.e2e-spec.ts`

**Interfaces:**
- Produces: `TabSnapshot.position?: number`; a restored tab keeps its recorded slot, and the group is renumbered afterwards so positions stay dense (an old log row without one restores at the recorded default, 0).

- [ ] **Step 1: Write the failing e2e case**

Add to `backend/test/operations.e2e-spec.ts` inside the tab-delete describe:

```ts
    it('undo restores a deleted tab at its old position', async () => {
      const sess = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Undo order' });
      const sid = sess.body.id as string;
      const grp = await request(app.getHttpServer())
        .post(`/sessions/${sid}/groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Order' });
      const gid = grp.body.id as string;
      const ids: string[] = [];
      for (const title of ['one', 'two', 'three']) {
        const r = await request(app.getHttpServer())
          .post(`/groups/${gid}/tabs`)
          .set('Authorization', `Bearer ${token}`)
          .send({ title, url: `https://example.com/uo-${title}` });
        ids.push(r.body.id);
      }

      // The LAST tab on purpose: it is the only slot that a default position of 0 cannot
      // reproduce, so the RED run is a real failure rather than a tie-break accident.
      const del = await request(app.getHttpServer())
        .delete(`/tabs/${ids[2]}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(204);
      expect(del.status).toBe(204);

      const ops = await request(app.getHttpServer())
        .get('/operations?limit=1')
        .set('Authorization', `Bearer ${token}`);
      await request(app.getHttpServer())
        .post(`/operations/${ops.body[0].id}/undo`)
        .set('Authorization', `Bearer ${token}`)
        .expect(201);

      const read = await request(app.getHttpServer())
        .get(`/sessions/${sid}`)
        .set('Authorization', `Bearer ${token}`);
      expect(read.body.groups[0].tabs.map((t: any) => t.title)).toEqual([
        'one',
        'two',
        'three',
      ]);
      expect(read.body.groups[0].tabs.map((t: any) => t.position)).toEqual([0, 1, 2]);
    });
```

Run: `cd backend; npx vitest run --config vitest.config.e2e.ts test/operations.e2e-spec.ts`
Expected: FAIL - the restored tab lands at position 0, so the array reads `['one', 'three', 'two']`.

- [ ] **Step 2: Implement**

`operations.service.ts`:
- `TabSnapshot` gains `position?: number` (optional: rows logged before this round are Json
  without the key and must still type-check); `TabDeletePayload` gains `position?: number`.
- `tabCreateData(t, groupId)` gains a `position: number` parameter and writes it.
- The group/session restore loops call it with the array index
  (`g.tabs.map((t, i) => this.tabCreateData(t, g.id, i))` / the session loop's per-group index),
  which is dense whether or not the recorded snapshot had positions.
- The tab-delete inverse's `tx.tab.create({ data: { ... } })` gains `position: p.position ?? 0`
  next to `groupId: targetGroupId`, and then — inside the same transaction — the row is spliced
  into the group's ordered id list at that index and every position is rewritten, so two rows
  never share a slot. Add this right after the `tx.tab.create` call:

```ts
        const order = [
          { position: 'asc' as const },
          { createdAt: 'asc' as const },
          { id: 'asc' as const },
        ];
        const siblings = (
          await tx.tab.findMany({
            where: { groupId: targetGroupId, id: { not: p.tabId } },
            orderBy: order,
            select: { id: true },
          })
        ).map((r) => r.id);
        siblings.splice(Math.min(Math.max(p.position ?? 0, 0), siblings.length), 0, p.tabId);
        for (let i = 0; i < siblings.length; i++) {
          await tx.tab.update({ where: { id: siblings[i] }, data: { position: i } });
        }
```

`tabs.service.ts` add `position: tab.position` to the `tab-delete` payload. `groups.service.ts` add
`position: t.position` to `snapshotTab`. `sessions.service.ts` add `position: t.position` to the
inline tab map in `session-delete`'s payload.

- [ ] **Step 3: Re-run**

Run: `cd backend; npx vitest run --config vitest.config.e2e.ts test/operations.e2e-spec.ts`
Expected: PASS.

- [ ] **Step 4: Full backend suite and commit**

Run: `cd backend; npx vitest run; npx vitest run --config vitest.config.e2e.ts; npx tsc --noEmit; npm run lint`
Expected: green.

```bash
git add backend/src/operations backend/src/tabs/tabs.service.ts backend/src/groups/groups.service.ts backend/test/operations.e2e-spec.ts
git commit -m "fix(backend): restored tabs keep their recorded position (TO1)"
```

---

### Task 5: Extension contract - `position`, `GROUP_ORDER`, `reorderGroup`, handler

**Files:**
- Modify: `extension/src/shared/types.ts` (`BackendTab`)
- Modify: `extension/src/shared/protocol.ts`
- Modify: `extension/src/shared/apiClient.ts`
- Modify: `extension/src/background/handlers.ts`
- Modify: `extension/src/shared/i18n/errors.ts`, `extension/src/shared/i18n/messages.ts` (both locales)
- Test: `extension/src/shared/apiClient.test.ts`, `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `PATCH /groups/:id/order` and `PATCH /tabs/:id { groupId?, position? }` from Tasks 2-3.
- Produces: `BackendTab.position?: number`; `GROUP_ORDER { groupId, tabIds }`; `TAB_MOVE` gains `position?: number`; `apiClient.reorderGroup(token, groupId, tabIds): Promise<void>`; `moveTab(token, id, groupId, position?)`.

- [ ] **Step 1: Write the failing tests**

`extension/src/shared/apiClient.test.ts`:

```ts
test('reorderGroup PATCHes the order and reads no body', async () => {
  const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 204, json: async () => null });
  const client = createApiClient('http://x', fetchMock);
  await client.reorderGroup('tok', 'g1', ['b', 'a']);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('http://x/groups/g1/order');
  expect(init.method).toBe('PATCH');
  expect(JSON.parse(init.body)).toEqual({ tabIds: ['b', 'a'] });
});

test('moveTab sends the position only when it is given', async () => {
  const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ id: 't1' }) });
  const client = createApiClient('http://x', fetchMock);
  await client.moveTab('tok', 't1', 'g2', 3);
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ groupId: 'g2', position: 3 });
  fetchMock.mockClear();
  await client.moveTab('tok', 't1', 'g2');
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ groupId: 'g2' });
});
```

`extension/src/background/handlers.test.ts` (the file's default client mock is at the top; follow the `TAB_MOVE` test's shape):

```ts
test('GROUP_ORDER sends the id list and marks the session for a refetch', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.reorderGroup as jest.Mock).mockResolvedValueOnce(undefined);
  (chrome.storage.local.set as jest.Mock).mockClear();

  const res = await handleMessage({ type: 'GROUP_ORDER', groupId: 'g1', tabIds: ['b', 'a'] });

  expect(client.reorderGroup).toHaveBeenCalledWith('tok', 'g1', ['b', 'a']);
  expect(res).toEqual({ ok: true });
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ sessionTouchedAt: expect.any(Number) }),
  );
});

test('TAB_MOVE forwards the optional position', async () => {
  const m = (await import('../shared/apiClient')).apiClientFor;
  const client = m('http://localhost:3000');
  (client.moveTab as jest.Mock).mockResolvedValueOnce({ id: 't1', groupId: 'g2', position: 1 });

  await handleMessage({ type: 'TAB_MOVE', id: 't1', groupId: 'g2', position: 1 });

  expect(client.moveTab).toHaveBeenCalledWith('tok', 't1', 'g2', 1);
});
```

If the handler test's `apiClientFor` mock object (top of the file, under
`jest.mock('../shared/apiClient', ...)`) has no `reorderGroup`, add it there in this step:

```ts
    reorderGroup: jest.fn().mockResolvedValue(undefined),
```

- [ ] **Step 2: Run them and read the failures**

Run: `cd extension; npx jest src/shared/apiClient.test.ts src/background/handlers.test.ts`
Expected: FAIL - `client.reorderGroup is not a function`, and the protocol type rejects the new message (ts-jest failure).

- [ ] **Step 3: Implement the contract**

`types.ts` inside `BackendTab`:

```ts
  /** Dense within its group; optional because a session stored by an older build lacks it. */
  position?: number;
```

`protocol.ts`: extend the `TAB_MOVE` member and add a new one next to it:

```ts
  | { type: 'TAB_MOVE'; id: string; groupId: string; position?: number }
  | { type: 'GROUP_ORDER'; groupId: string; tabIds: string[] }
```

`apiClient.ts`: interface + implementation:

```ts
  moveTab(token: string, id: string, groupId: string, position?: number): Promise<BackendTab>;
  reorderGroup(token: string, groupId: string, tabIds: string[]): Promise<void>;
```

```ts
  moveTab: async (token, id, groupId, position) =>
    req<BackendTab>(`/tabs/${id}`, {
      method: 'PATCH',
      headers: authHeaders(token),
      body: JSON.stringify(position == null ? { groupId } : { groupId, position }),
    }),
  reorderGroup: async (token, groupId, tabIds) => {
    await req<unknown>(`/groups/${groupId}/order`, {
      method: 'PATCH',
      headers: authHeaders(token),
      body: JSON.stringify({ tabIds }),
    });
  },
```

`handlers.ts`: forward the position in `TAB_MOVE` and add the new case after it:

```ts
        const tab = await client.moveTab(token, msg.id, msg.groupId, msg.position);
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true, data: tab };
      }
      case 'GROUP_ORDER': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        await client.reorderGroup(token, msg.groupId, msg.tabIds);
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true };
      }
```

`errors.ts` add `'order-mismatch': 'error.orderMismatch',` and `'order-failed': 'error.orderFailed',`.

`messages.ts` (en) add after `error.sessionNotFound`:

```ts
  'error.orderMismatch': 'The group changed meanwhile - reloading',
  'error.orderFailed': 'Could not reorder the tabs',
```

`messages.ts` (vi), same position in the vi block: translate the two values into Vietnamese (do not copy the English). Write them with the editor tool, not the shell, and keep the key names identical. Per H9 this plan cites the key plus its en value rather than the translated literal.

- [ ] **Step 4: Re-run and typecheck**

Run: `cd extension; npx jest src/shared/apiClient.test.ts src/background/handlers.test.ts; npx tsc --noEmit; node ../scripts/check-english.mjs`
Expected: PASS, tsc 0, guard clean.

- [ ] **Step 5: Commit**

```bash
git add extension/src/shared extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): GROUP_ORDER message and position-aware tab move (TO4, TO5)"
```

---

### Task 6: `domainKey` + `planDomainSort`

**Files:**
- Create: `extension/src/shared/engine/domain.ts`
- Test: `extension/src/shared/engine/domain.test.ts`

**Interfaces:**
- Produces: `domainKey(url: string): string`; `planDomainSort<T extends { url: string }>(tabs: T[]): T[]` (stable, first-appearance domain order).

- [ ] **Step 1: Write the failing tests**

```ts
import { domainKey, planDomainSort } from './domain';

describe('domainKey', () => {
  it.each([
    ['https://www.youtube.com/watch?v=1', 'youtube.com'],
    ['https://m.youtube.com/watch?v=1', 'youtube.com'],
    ['https://music.youtube.com/', 'youtube.com'],
    ['https://a.b.example.co.uk/x', 'example.co.uk'],
    ['https://shop.example.com/x', 'example.com'],
    ['https://localhost:3000/x', 'localhost'],
    ['http://127.0.0.1:3000/x', '127.0.0.1'],
    ['chrome://extensions', 'extensions'],
    ['not a url at all', 'not a url at all'],
  ])('%s -> %s', (url, expected) => {
    expect(domainKey(url)).toBe(expected);
  });
});

describe('planDomainSort', () => {
  it('groups same-domain tabs at the first appearance and stays stable inside a domain', () => {
    const tabs = [
      { url: 'https://a.com/1', title: 'a1' },
      { url: 'https://b.com/1', title: 'b1' },
      { url: 'https://a.com/2', title: 'a2' },
      { url: 'https://c.com/1', title: 'c1' },
      { url: 'https://b.com/2', title: 'b2' },
    ];
    expect(planDomainSort(tabs).map((t) => t.title)).toEqual([
      'a1',
      'a2',
      'b1',
      'b2',
      'c1',
    ]);
  });

  it('returns [] and a single tab unchanged', () => {
    expect(planDomainSort([])).toEqual([]);
    const one = [{ url: 'https://a.com', title: 'only' }];
    expect(planDomainSort(one)).toEqual(one);
  });
});
```

- [ ] **Step 2: Run it**

Run: `cd extension; npx jest src/shared/engine/domain.test.ts`
Expected: FAIL - `Cannot find module './domain'`.

- [ ] **Step 3: Implement**

```ts
/**
 * The two-label public suffixes worth knowing (TO6). Anything else keeps the last two
 * labels, so an unlisted suffix can only add one boundary between two sites - it never
 * changes stored data, only the Sort result.
 */
const MULTI_LABEL_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk',
  'com.au', 'net.au',
  'co.jp', 'co.kr', 'co.in', 'co.nz',
  'com.br', 'com.mx', 'com.cn', 'com.sg',
]);

/** The site key used to put same-site tabs next to each other. */
export function domainKey(url: string): string {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return url;
  }
  if (!host) return url;
  if (host.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return host;
  if (host === 'localhost') return host;

  const bare = host.startsWith('www.') ? host.slice(4) : host;
  const labels = bare.split('.');
  if (labels.length <= 2) return bare;
  const lastTwo = labels.slice(-2).join('.');
  return labels.slice(MULTI_LABEL_SUFFIXES.has(lastTwo) ? -3 : -2).join('.');
}

/**
 * Stable sort by site: a domain takes the slot of its first member, members keep their
 * relative order. Alphabetical order would reshuffle a whole group the first time a new
 * site appears, which is the opposite of what the user asked for.
 */
export function planDomainSort<T extends { url: string }>(tabs: T[]): T[] {
  const order: string[] = [];
  const buckets = new Map<string, T[]>();
  for (const tab of tabs) {
    const key = domainKey(tab.url);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(tab);
    else {
      buckets.set(key, [tab]);
      order.push(key);
    }
  }
  return order.flatMap((key) => buckets.get(key)!);
}
```

Note: `new URL('chrome://extensions').hostname` is `extensions`, so a non-http url keys on its
host; a string that does not parse at all falls back to the raw string. The table states what the
rule does, not a scheme parser it does not have.

- [ ] **Step 4: Run it**

Run: `cd extension; npx jest src/shared/engine/domain.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/src/shared/engine/domain.ts extension/src/shared/engine/domain.test.ts
git commit -m "feat(extension): pure domain key and stable domain sort (TO6)"
```

---

### Task 7: Drag within a group

**Files:**
- Modify: `extension/src/manager/TabRow.tsx`
- Modify: `extension/src/manager/GroupRow.tsx`
- Modify: `extension/src/styles.css`
- Test: `extension/src/manager/GroupRow.test.tsx` (create if absent), `extension/src/manager/TabRow.test.tsx`

**Interfaces:**
- Consumes: `send({ type: 'GROUP_ORDER', groupId, tabIds })`.
- Produces: `TabRow` props `dragging?: boolean`, `dropEdge?: 'before' | 'after' | null`, `onDragStartTab?: (id: string) => void`, `onDragOverTab?: (id: string, edge: 'before' | 'after') => void`, `onDropTab?: (targetId: string, sourceId: string) => void`, `onDragEndTab?: () => void` (all optional so existing callers compile unchanged). The drag source travels in the `DataTransfer` payload (`text/plain` = tab id), not in React state, because the drop target is usually a *different* `GroupRow` instance.

- [ ] **Step 1: Write the failing component test**

`extension/src/manager/GroupRow.test.tsx` (the file already mounts `GroupRow` with a `group` fixture and mocks `./service`):

```tsx
test('dragging a tab onto another row sends the recomputed id order', async () => {
  const { send } = jest.requireMock('./service');
  const group = {
    id: 'g1',
    name: 'Work',
    tabs: [
      { id: 'a', title: 'A', url: 'https://a.com', groupId: 'g1' },
      { id: 'b', title: 'B', url: 'https://b.com', groupId: 'g1' },
      { id: 'c', title: 'C', url: 'https://c.com', groupId: 'g1' },
    ],
  };
  render(<GroupRow group={group} sessionId="s1" groups={[group]} openUrls={[]} />);
  // The name label starts a rename and stops propagation, so expand through the header row.
  fireEvent.click(document.querySelector('.group-title')!);

  const rowC = document.querySelector('[data-tab-id="c"]')!;
  const handleC = rowC.querySelector('.drag-handle')!;
  const rowA = document.querySelector('[data-tab-id="a"]')!;

  fireEvent.dragStart(handleC, { dataTransfer: { setData: jest.fn(), effectAllowed: '' } });
  // clientY below zero, because jsdom's getBoundingClientRect is all zeros: any value >= 0
  // would read as the lower half and the drop would land *after* row A instead of before it.
  fireEvent.dragOver(rowA, { dataTransfer: { dropEffect: '' }, clientY: -1 });
  fireEvent.drop(rowA, { dataTransfer: { getData: () => 'c', dropEffect: '' }, clientY: -1 });

  expect(send).toHaveBeenCalledWith({
    type: 'GROUP_ORDER',
    groupId: 'g1',
    tabIds: ['c', 'a', 'b'],
  });
});

test('dropping a tab back into its own slot sends nothing', async () => {
  const { send } = jest.requireMock('./service');
  const group = {
    id: 'g1',
    name: 'Work',
    tabs: [
      { id: 'a', title: 'A', url: 'https://a.com', groupId: 'g1' },
      { id: 'b', title: 'B', url: 'https://b.com', groupId: 'g1' },
    ],
  };
  render(<GroupRow group={group} sessionId="s1" groups={[group]} openUrls={[]} />);
  // The name label starts a rename and stops propagation, so expand through the header row.
  fireEvent.click(document.querySelector('.group-title')!);
  send.mockClear();

  const rowB = document.querySelector('[data-tab-id="b"]')!;
  fireEvent.dragStart(rowB.querySelector('.drag-handle')!, {
    dataTransfer: { setData: jest.fn(), effectAllowed: '' },
  });
  // Dropping a tab onto its own row's upper half: the resulting index equals the current one.
  fireEvent.drop(rowB, { dataTransfer: { getData: () => 'b' }, clientY: -1 });

  expect(send).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run it**

Run: `cd extension; npx jest src/manager/GroupRow.test.tsx`
Expected: FAIL - no `.drag-handle` in the DOM.

- [ ] **Step 3: Implement the handle and the drop logic**

`TabRow.tsx`: extend the props and render the handle first in the `<li>`:

```tsx
  dragging = false,
  dropEdge = null,
  onDragStartTab,
  onDragOverTab,
  onDropTab,
  onDragEndTab,
```

```tsx
    <li
      className={`tab-row${flash ? ' flash' : ''}${keep ? ' keep' : ''}${dragging ? ' dragging' : ''}${
        dropEdge ? ` drop-${dropEdge}` : ''
      }`}
      data-tab-id={tab.id}
      onDragOver={(e) => {
        if (!onDragOverTab) return;
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        onDragOverTab(tab.id, e.clientY < rect.top + rect.height / 2 ? 'before' : 'after');
      }}
      onDrop={(e) => {
        if (!onDropTab) return;
        e.preventDefault();
        const sourceId = e.dataTransfer?.getData('text/plain') ?? '';
        if (sourceId) onDropTab(tab.id, sourceId);
      }}
    >
      <span
        className="drag-handle"
        draggable
        role="button"
        tabIndex={-1}
        aria-label={t('tab.dragAria')}
        title={t('tab.dragAria')}
        onDragStart={(e) => {
          e.dataTransfer?.setData('text/plain', tab.id);
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
          onDragStartTab?.(tab.id);
        }}
        onDragEnd={() => onDragEndTab?.()}
      >
        <svg width="10" height="14" viewBox="0 0 10 14" aria-hidden="true">
          <circle cx="2" cy="2" r="1.2" fill="currentColor" />
          <circle cx="8" cy="2" r="1.2" fill="currentColor" />
          <circle cx="2" cy="7" r="1.2" fill="currentColor" />
          <circle cx="8" cy="7" r="1.2" fill="currentColor" />
          <circle cx="2" cy="12" r="1.2" fill="currentColor" />
          <circle cx="8" cy="12" r="1.2" fill="currentColor" />
        </svg>
      </span>
```

`GroupRow.tsx`: state and handlers, then thread them into `TabRow`:

```tsx
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropEdge, setDropEdge] = useState<{ id: string; edge: 'before' | 'after' } | null>(null);
```

```tsx
  function dropWithin(sourceId: string, targetId: string) {
    const from = group.tabs.findIndex((tab) => tab.id === sourceId);
    const to = group.tabs.findIndex((tab) => tab.id === targetId);
    const edge = dropEdge?.id === targetId ? dropEdge.edge : 'before';
    setDragId(null);
    setDropEdge(null);
    if (from < 0 || to < 0) return;

    // The insertion index in the array *after* removing the dragged tab. Derived from the
    // original indices on purpose: a drop on the row just below itself (or on its own lower
    // half) must land back where it started and send nothing, not swap two rows. The clamp
    // is what makes "after the last row" collapse onto the current last slot.
    const ids = group.tabs.map((tab) => tab.id).filter((id) => id !== sourceId);
    const at = Math.min(
      to + (edge === 'after' ? 1 : 0) - (from < to ? 1 : 0),
      ids.length,
    );
    if (at === from) return;

    ids.splice(at, 0, sourceId);
    void send({ type: 'GROUP_ORDER', groupId: group.id, tabIds: ids })
      .then((res) => {
        if (!res.ok) toast(res.error ? errorMessage(res.error, t) : t('error.orderFailed'), 'error');
      })
      .catch(() => toast(t('error.orderFailed'), 'error'));
  }
```

Pass to each `TabRow`: `dragging={dragId === tab.id}`, `dropEdge={dropEdge?.id === tab.id ? dropEdge.edge : null}`, `onDragStartTab={setDragId}`, `onDragOverTab={(id, edge) => setDropEdge({ id, edge })}`, `onDropTab={(targetId, sourceId) => dropWithin(sourceId, targetId)}`, `onDragEndTab={() => { setDragId(null); setDropEdge(null); }}`.

`styles.css` add (after the `.tab-row` rules):

```css
.drag-handle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 24px;
  color: var(--muted);
  cursor: grab;
  flex: none;
}
.tab-row.dragging { opacity: 0.5; }
.tab-row.drop-before { box-shadow: inset 0 2px 0 var(--accent); }
.tab-row.drop-after { box-shadow: inset 0 -2px 0 var(--accent); }
```

`messages.ts` en: `'tab.dragAria': 'Drag to reorder this tab',`; vi: the same key translated (write it with the editor tool, not the shell). Per H9 this plan cites the key plus its en value, not the translated literal.

- [ ] **Step 4: Run the test**

Run: `cd extension; npx jest src/manager/GroupRow.test.tsx`
Expected: PASS (both cases). If the "no-op" case fails, inspect the computed `at` and `from` - the test is the spec for the off-by-one.

- [ ] **Step 5: Mutation proof**

Temporarily change the `const at = Math.min(...)` expression to `const at = to;`, run the two tests, observe the first case fail (wrong order) and the second send a no-op request, restore.

- [ ] **Step 6: Stylesheet guard**

Add to `extension/src/styles.test.ts` (same style as the existing selector pins):

```ts
test('the drop indicator and the drag handle have their rules', () => {
  const css = readStyles();
  expect(css).toMatch(/\.drag-handle\s*\{/);
  expect(css).toMatch(/\.tab-row\.drop-before\s*\{/);
  expect(css).toMatch(/\.tab-row\.drop-after\s*\{/);
});
```

Run: `cd extension; npx jest src/styles.test.ts src/manager/GroupRow.test.tsx src/manager/TabRow.test.tsx`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add extension/src/manager/TabRow.tsx extension/src/manager/GroupRow.tsx extension/src/manager/GroupRow.test.tsx extension/src/styles.css extension/src/styles.test.ts extension/src/shared/i18n/messages.ts
git commit -m "feat(extension): drag a tab to reorder it within its group (TO7)"
```

---

### Task 8: Cross-group drag

**Files:**
- Modify: `extension/src/manager/GroupRow.tsx`
- Test: `extension/src/manager/GroupRow.test.tsx`

**Interfaces:**
- Consumes: `TAB_MOVE { id, groupId, position }` (Task 5).
- Produces: a drop on a row of another group sends `TAB_MOVE` with the target position; the source group's own `GROUP_ORDER` is not sent.

- [ ] **Step 1: Write the failing test**

```tsx
test('dragging a tab onto another group sends TAB_MOVE with the drop index', async () => {
  const { send } = jest.requireMock('./service');
  const g1 = {
    id: 'g1',
    name: 'One',
    tabs: [
      { id: 'a', title: 'A', url: 'https://a.com', groupId: 'g1' },
      { id: 'b', title: 'B', url: 'https://b.com', groupId: 'g1' },
    ],
  };
  const g2 = {
    id: 'g2',
    name: 'Two',
    tabs: [
      { id: 'x', title: 'X', url: 'https://x.com', groupId: 'g2' },
      { id: 'y', title: 'Y', url: 'https://y.com', groupId: 'g2' },
    ],
  };
  render(<GroupRow group={g1} sessionId="s1" groups={[g1, g2]} openUrls={[]} />);
  render(<GroupRow group={g2} sessionId="s1" groups={[g1, g2]} openUrls={[]} />);
  const headers = document.querySelectorAll('.group-title');
  fireEvent.click(headers[0]);
  fireEvent.click(headers[1]);
  send.mockClear();

  const handleB = document.querySelector('[data-tab-id="b"] .drag-handle')!;
  const rowY = document.querySelector('[data-tab-id="y"]')!;
  fireEvent.dragStart(handleB, { dataTransfer: { setData: jest.fn(), effectAllowed: '' } });
  // Lower half of Y: insert after it -> index 2 in the target group.
  fireEvent.dragOver(rowY, { clientY: 999, dataTransfer: { dropEffect: '' } });
  fireEvent.drop(rowY, { dataTransfer: { getData: () => 'b' }, clientY: 999 });

  expect(send).toHaveBeenCalledWith({
    type: 'TAB_MOVE',
    id: 'b',
    groupId: 'g2',
    position: 2,
  });
  expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'GROUP_ORDER' }));
});
```

- [ ] **Step 2: Run it**

Run: `cd extension; npx jest src/manager/GroupRow.test.tsx -t "another group"`
Expected: FAIL - `dropWithin` only handles ids of `group.tabs`, so nothing is sent.

- [ ] **Step 3: Implement**

`GroupRow.tsx`: the drag source id may belong to another group, so resolve it against `groups`:

```tsx
  function dropOn(targetId: string, sourceId: string) {
    const source = groups.flatMap((g) => g.tabs).find((tab) => tab.id === sourceId);
    if (!source) return;
    if (source.groupId === group.id) {
      dropWithin(sourceId, targetId);
      return;
    }
    const edge = dropEdge?.id === targetId ? dropEdge.edge : 'before';
    const index = group.tabs.findIndex((tab) => tab.id === targetId);
    const at = Math.min(
      index < 0 ? group.tabs.length : index + (edge === 'after' ? 1 : 0),
      group.tabs.length,
    );
    setDragId(null);
    setDropEdge(null);
    void send({ type: 'TAB_MOVE', id: sourceId, groupId: group.id, position: at })
      .then((res) => {
        if (!res.ok) toast(res.error ? errorMessage(res.error, t) : t('error.orderFailed'), 'error');
      })
      .catch(() => toast(t('error.orderFailed'), 'error'));
  }
```

Use `onDropTab={dropOn}` in the `TabRow` mapping (replacing the `dropWithin` wrapper; `TabRow` already calls `(targetId, sourceId)`, which is `dropOn`'s signature). `dropWithin` keeps its own guard: it must still clear `dragId` when the drop lands in the same group.

- [ ] **Step 4: Run**

Run: `cd extension; npx jest src/manager/GroupRow.test.tsx`
Expected: PASS (all drag cases).

- [ ] **Step 5: Commit**

```bash
git add extension/src/manager/GroupRow.tsx extension/src/manager/GroupRow.test.tsx
git commit -m "feat(extension): drag a tab into another group at a position (TO7)"
```

---

### Task 9: Per-group Sort button

**Files:**
- Modify: `extension/src/manager/GroupRow.tsx`
- Modify: `extension/src/shared/i18n/messages.ts` (both locales)
- Test: `extension/src/manager/GroupRow.test.tsx`

**Interfaces:**
- Consumes: `planDomainSort` (Task 6) and `GROUP_ORDER` (Task 5).

- [ ] **Step 1: Write the failing test**

```tsx
test('Sort sends the domain-sorted id list and is hidden for a single-tab group', async () => {
  const { send } = jest.requireMock('./service');
  const group = {
    id: 'g1',
    name: 'Mixed',
    tabs: [
      { id: 'a1', title: 'a1', url: 'https://a.com/1', groupId: 'g1' },
      { id: 'b1', title: 'b1', url: 'https://b.com/1', groupId: 'g1' },
      { id: 'a2', title: 'a2', url: 'https://a.com/2', groupId: 'g1' },
    ],
  };
  render(<GroupRow group={group} sessionId="s1" groups={[group]} openUrls={[]} />);

  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'group.sortAria') }));

  expect(send).toHaveBeenCalledWith({
    type: 'GROUP_ORDER',
    groupId: 'g1',
    tabIds: ['a1', 'a2', 'b1'],
  });

  const one = { id: 'g2', name: 'Only', tabs: [group.tabs[0]] };
  render(<GroupRow group={one} sessionId="s1" groups={[one]} openUrls={[]} />);
  expect(
    screen.getAllByRole('button', { name: translate('vi', 'group.sortAria') }),
  ).toHaveLength(1);
});
```

- [ ] **Step 2: Run it**

Run: `cd extension; npx jest src/manager/GroupRow.test.tsx -t "Sort sends"`
Expected: FAIL - no element with that label.

- [ ] **Step 3: Implement**

`GroupRow.tsx` import `planDomainSort` from `../shared/engine/domain`, then add before the chevron in the header actions:

```tsx
          {group.tabs.length > 1 && (
            <button
              type="button"
              className="icon-btn"
              aria-label={t('group.sortAria')}
              title={t('group.sortAria')}
              onClick={(e) => {
                e.stopPropagation();
                const tabIds = planDomainSort(group.tabs).map((tab) => tab.id);
                void send({ type: 'GROUP_ORDER', groupId: group.id, tabIds })
                  .then((res) => {
                    if (!res.ok) {
                      toast(res.error ? errorMessage(res.error, t) : t('error.orderFailed'), 'error');
                    }
                  })
                  .catch(() => toast(t('error.orderFailed'), 'error'));
              }}
            >
              <svg width="15" height="15" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
                <path d="M56 72h144M56 128h96M56 184h48" />
              </svg>
            </button>
          )}
```

`messages.ts` en: `'group.sortAria': 'Sort this group by site',`; vi: the same key translated (editor tool, not the shell; H9 applies as above).

- [ ] **Step 4: Run and commit**

Run: `cd extension; npx jest src/manager/GroupRow.test.tsx src/shared/engine/domain.test.ts`
Expected: PASS.

```bash
git add extension/src/manager/GroupRow.tsx extension/src/manager/GroupRow.test.tsx extension/src/shared/i18n/messages.ts
git commit -m "feat(extension): sort a group by site (TO7)"
```

---

### Task 10: Real-browser e2e + restore order pin

**Files:**
- Create: `extension/e2e/order.spec.ts`
- Test: uses `extension/e2e/support.ts` (`loadSession`)

**Interfaces:**
- Consumes: the whole feature. Asserts the persisted order (via the service worker), the rendered order after Sort and after a real drag, and the restored window's tab order. The cross-group drop is pinned by Task 8's unit test and Task 2's backend e2e, not here: a second `GroupRow` drag in this spec would test the same wiring twice and make the spec slower than the feature deserves.

- [ ] **Step 1: Write the spec**

```ts
import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync } from 'fs';
import { loadSession } from './support';
import { translate } from '../src/shared/i18n/translate';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API = 'http://localhost:3000';

async function api(p: string, init?: RequestInit) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers ?? {}) };
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body };
}

test('drag, cross-group drop, sort and restore all follow the saved order', async () => {
  test.setTimeout(240_000);
  const uid = Date.now();
  const email = `order_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };
  const sess = await api('/sessions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Order spec' }),
  });
  const sid = (sess.body as { id: string }).id;

  // Three tabs on two sites, in an order that is neither alphabetical nor domain-grouped.
  const urls = ['https://example.com/ord-b1', 'https://example.org/ord-a1', 'https://example.com/ord-b2'];
  const sync = await api(`/sessions/${sid}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      tabs: urls.map((url, i) => ({ title: `Tab ${i}`, url, groupTitle: 'Order' })),
    }),
  });
  expect(sync.status).toBe(200);

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-order-'));
  const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: false,
    reducedMotion: 'reduce',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 1280, height: 900 },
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
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });
    // The session is created first and the backend sorts the rail by updatedAt, so the
    // manager opens it by default; open the group.
    await manager.locator('.group-title').first().click();
    const titles = manager.locator('.tab-row .tab-title');
    await expect(titles).toHaveText(['Tab 0', 'Tab 1', 'Tab 2']);

    // Sort: example.com tabs become adjacent (both before example.org, the first domain).
    await manager
      .getByRole('button', { name: translate('vi', 'group.sortAria') })
      .first()
      .click();
    await expect(titles).toHaveText(['Tab 0', 'Tab 2', 'Tab 1']);

    // Read the persisted order back from the service worker, not only the DOM.
    const persisted = async () =>
      popup.evaluate(
        async (id) =>
          new Promise<any>((resolve) =>
            chrome.runtime.sendMessage({ type: 'GET_SESSION', sessionId: id } as any, (r: any) =>
              resolve(
                r.data.groups
                  .find((g: any) => g.name === 'Order')
                  .tabs.map((t: any) => t.title),
              ),
            ),
          ),
        sid,
      );
    expect(await persisted()).toEqual(['Tab 0', 'Tab 2', 'Tab 1']);

    // Drag the last tab above the first: a real HTML5 drag driven by the browser's own DnD
    // input pipeline (`dragTo`), not synthetic drag events.
    const rowLast = manager.locator('[data-tab-id]').nth(2);
    const handle = rowLast.locator('.drag-handle');
    const rowFirst = manager.locator('[data-tab-id]').first();
    await handle.dragTo(rowFirst, { targetPosition: { x: 10, y: 2 } });
    await expect(titles).toHaveText(['Tab 1', 'Tab 0', 'Tab 2']);
    expect(await persisted()).toEqual(['Tab 1', 'Tab 0', 'Tab 2']);

    // Load the session into a REAL second window. The window holds only an extension page,
    // and `planLoad` treats only http(s) tabs as strays/close targets, so that page is never
    // closed by the load (the reply would otherwise be lost mid-call).
    const winPageUrl = `chrome-extension://${extId}/src/popup/index.html`;
    const before = new Set(context.pages());
    const windowId = await worker.evaluate(
      async (url) => (await chrome.windows.create({ url })).id as number,
      winPageUrl,
    );
    let winPage: import('@playwright/test').Page | undefined;
    await expect
      .poll(() => {
        winPage = context.pages().find((p) => !before.has(p) && p.url() === winPageUrl);
        return Boolean(winPage);
      })
      .toBe(true);
    await winPage!.waitForLoadState('domcontentloaded');

    await loadSession(winPage!, sid);
    await expect
      .poll(() =>
        worker.evaluate(
          (wid) =>
            chrome.tabs
              .query({ windowId: wid })
              .then((ts) =>
                ts
                  .slice()
                  .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
                  .map((t) => t.url ?? '')
                  .filter((u) => u.includes('/ord-')),
              ),
          windowId,
        ),
      )
      .toEqual([
        'https://example.org/ord-a1',
        'https://example.com/ord-b1',
        'https://example.com/ord-b2',
      ]);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});
```

Note: `GET_SESSION` replies `{ ok: true, data: <BackendSession> }`, so the accessor is
`r.data.groups`. If that changes, fix the accessor; do not weaken the assertion.

- [ ] **Step 2: Build and run it**

Run:
```powershell
cd extension
npm run build
npx playwright test e2e/order.spec.ts --reporter=line
```
Expected: PASS. If the backend container predates Tasks 1-4, rebuild it first:
`docker compose build backend; docker compose up -d backend`.

- [ ] **Step 3: Mutation proofs (run each, then restore)**

1. Remove `orderBy` from `findOne`'s tabs include, rebuild backend + container, re-run the spec: the restore assertion (and the first render) fails.
2. Change the insert index in `tabs.service.move` to always append (`const at = targetIds.length;`): the cross-group case in the e2e (drop test) fails.
3. Make `planDomainSort` sort by `domainKey` alphabetically: the Sort assertions fail.
4. Delete the permutation check in `groups.service.reorder`: the backend 400 e2e from Task 2 fails.

- [ ] **Step 4: Full extension gate**

Run: `cd extension; npx jest; npx tsc --noEmit; npm run build; npx playwright test`
Expected: green, and the new spec is included in the count.

- [ ] **Step 5: Commit**

```bash
git add extension/e2e/order.spec.ts
git commit -m "test(extension): order e2e - drag, cross-group drop, sort, restore order (TO7, TO8)"
```

---

### Task 11: Docs, guard, final gate

**Files:**
- Modify: `docs/decisions.md` (TO1-TO10 rows + one row per implementation ruling below)
- Modify: `AGENTS.md` (History block at the end of the "History of ..." section + Owed note)
- Test: `node scripts/check-english.mjs`, `node scripts/check-english.test.mjs`

- [ ] **Step 1: Record the decisions**

Add rows to `docs/decisions.md` (append after W20) with the id and text below; keep the third column to the reason, one paragraph each:

- `TO1` position dense per group, total order with `createdAt, id`.
- `TO2` migration backfill via `ROW_NUMBER` so nothing visibly changes on deploy.
- `TO3` capture appends and never reorders (user ruling 2026-10-20).
- `TO4` `PATCH /groups/:id/order` requires a permutation and returns 400 `order-mismatch` otherwise, so a stale client cannot drop or duplicate rows.
- `TO5` `PATCH /tabs/:id` gains `position`; absent or too large means append, so old callers are unchanged.
- `TO6` domain key with a 13-entry suffix list, no dependency; first-appearance order, stable inside a domain.
- `TO7` native DnD on a handle + per-group Sort, no optimistic state, `sessionTouchedAt` refetch.
- `TO8` reused tabs keep their Chrome position on Load; only new tabs follow the saved order.
- `TO9` group order pinned to `createdAt, id` so the restore plan is deterministic.
- `TO10` no undo for reordering; no group sorting, no auto-sort, no cross-session order.
- Implementation ruling: undo snapshots carry `position`, and an old log row without one restores at 0 (the alternative - appending - would silently reorder an old undo).
- Implementation ruling: `reorder` validates inside its transaction and `move` renumbers both groups inside one transaction; positions may transiently collide if a create races a reorder, and the read's tie-break keeps the order total.

- [ ] **Step 2: Write the History block**

Append to `AGENTS.md` under the last History block, with the real numbers read from the gate output (do not guess): skills used, what shipped, the tasks/commits, the mutation proofs, the traps hit, and the final counts for jest/tsc/build/Playwright/backend/guard. Mention the two deliberate limitations from TO8/TO10.

- [ ] **Step 3: Guard and full gate**

Run, from the repo root:
```powershell
node scripts/check-english.mjs
node scripts/check-english.test.mjs
```
Expected: `clean (N files)` and all guard rules pass.

Run the full suites and read every count:
```powershell
cd backend; npx vitest run; npx vitest run --config vitest.config.e2e.ts; npm run lint; npx tsc --noEmit
cd ..\extension; npx jest; npx tsc --noEmit; npm run build; npx playwright test
```
Expected: green everywhere. If Docker is down, start it first - the e2e `fetch failed` is an environment symptom, not a spec bug.

- [ ] **Step 4: Commit the docs**

```bash
git add docs/decisions.md AGENTS.md
git commit -m "docs: tab ordering round - decisions TO1-TO10 and verification (TO1-TO10)"
```

- [ ] **Step 5: Whole-branch review**

Run a fresh-context review of `HEAD~N..HEAD` (the round's commits) against the spec, verify every finding against the working tree before fixing it, then re-run the gate. The round is done only when the review has 0 Critical / 0 Important.

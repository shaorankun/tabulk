import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { getQueueToken } from '@nestjs/bull';
import { of } from 'rxjs';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('Operations (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let token: string;
  let otherToken: string;
  let groupId: string;
  const uid = Date.now();

  // Mock ai-service /cluster — 6 vectors yield 3 clusters (2 created groups), otherwise label 0/1.
  const mockHttp = {
    post: (_url: string, body: { vectors: number[][] }) => {
      const n = body?.vectors?.length ?? 0;
      const labels = n >= 6 ? [0, 0, 1, 1, 2, 2] : Array.from({ length: n }, (_v, i) => (i === 0 ? 0 : 1));
      const names = n >= 6 ? ['', 'react', 'vue'] : ['first', 'react'];
      return of({ data: { labels, names } });
    },
  };

  beforeAll(async () => {
    // The embed queue is overridden so that no job ever reaches Redis — the same
    // hermeticity the search/split suites get by seeding through Prisma. The undo
    // path enqueues, so this suite MUST cover it, and a no-op queue keeps it local.
    const moduleRef: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(HttpService)
      .useValue(mockHttp)
      .overrideProvider(getQueueToken('embed-jobs'))
      .useValue({ add: async () => ({}), addBulk: async () => ({}) })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    const r1 = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `ops1_${uid}@test.com`, password: 'password123' });
    token = r1.body.accessToken;
    const r2 = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `ops2_${uid}@test.com`, password: 'password123' });
    otherToken = r2.body.accessToken;

    groupId = await newSessionGroup('ops flow');
  });

  afterAll(async () => await app.close());

  async function newSessionGroup(name: string) {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name });
    const grp = await request(app.getHttpServer())
      .post(`/sessions/${sess.body.id}/groups`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `${name} grp` });
    return grp.body.id;
  }

  async function newSessionAndGroup(name: string) {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name });
    const grp = await request(app.getHttpServer())
      .post(`/sessions/${sess.body.id}/groups`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `${name} grp` });
    return { sessionId: sess.body.id as string, groupId: grp.body.id as string };
  }

  async function createTab(url: string, title = 'Ops tab', auth = token) {
    const res = await request(app.getHttpServer())
      .post(`/groups/${groupId}/tabs`)
      .set('Authorization', `Bearer ${auth}`)
      .send({ title, url });
    return res.body.id as string;
  }

  // Seed tabs through Prisma (NOT via POST) so no embed job is created for them;
  // `embed` fills a uniform 384-vector so the split's ai-cluster mock can tie-break.
  async function seedTabs(gid: string, tabs: { title: string; url: string }[], embed?: number) {
    const ids: string[] = [];
    for (const t of tabs) {
      const tab = await prisma.tab.create({ data: { ...t, groupId: gid }, select: { id: true } });
      ids.push(tab.id);
      if (embed !== undefined) {
        const vec = `[${Array.from({ length: 384 }, () => embed).join(',')}]`;
        await prisma.$executeRaw`UPDATE "Tab" SET embedding = ${vec}::vector WHERE id = ${tab.id}`;
      }
    }
    return ids;
  }

  async function findOp(predicate: (o: any) => boolean) {
    const list = await request(app.getHttpServer())
      .get('/operations?limit=20')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return list.body.find(predicate);
  }

  it('tab delete → undo restores the full row; a second undo → 409', async () => {
    const tabId = await createTab('https://example.com/undo-me');

    await request(app.getHttpServer())
      .delete(`/tabs/${tabId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);

    const op = await findOp((o: { kind: string; payload: { tabId: string } }) => o.kind === 'tab-delete' && o.payload.tabId === tabId);
    expect(op).toBeDefined();
    expect(op.payload).toMatchObject({ tabId, title: 'Ops tab', url: 'https://example.com/undo-me' });

    await request(app.getHttpServer())
      .post(`/operations/${op.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    const restored = await prisma.tab.findUnique({ where: { id: tabId } });
    expect(restored).toMatchObject({ title: 'Ops tab', url: 'https://example.com/undo-me', groupId });
    expect((await prisma.operationLog.findUnique({ where: { id: op.id } }))?.undone).toBe(true);

    const again = await request(app.getHttpServer())
      .post(`/operations/${op.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);
    expect(again.body.message).toBe('Operation has already been undone');
  });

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

  it('DELETE /tabs/:id?source=cleanup returns 204 and logs no operation', async () => {
    // A fresh user, so "the list stays empty" is assertable rather than relative.
    const reg = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `opsclean_${uid}@test.com`, password: 'password123' });
    const cleanToken = reg.body.accessToken;
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${cleanToken}`)
      .send({ name: 'cleanup session' });
    const grp = await request(app.getHttpServer())
      .post(`/sessions/${sess.body.id}/groups`)
      .set('Authorization', `Bearer ${cleanToken}`)
      .send({ name: 'cleanup grp' });
    const tab = await request(app.getHttpServer())
      .post(`/groups/${grp.body.id}/tabs`)
      .set('Authorization', `Bearer ${cleanToken}`)
      .send({ title: 'Cleanup tab', url: 'https://example.com/cleanup' });

    await request(app.getHttpServer())
      .delete(`/tabs/${tab.body.id}?source=cleanup`)
      .set('Authorization', `Bearer ${cleanToken}`)
      .expect(204);

    const list = await request(app.getHttpServer())
      .get('/operations')
      .set('Authorization', `Bearer ${cleanToken}`)
      .expect(200);
    expect(list.body).toHaveLength(0);
  });

  it('another user lists 0 operations and cannot undo this user\'s operation (403)', async () => {
    const otherList = await request(app.getHttpServer())
      .get('/operations')
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);
    expect(otherList.body).toHaveLength(0);

    const mine = await request(app.getHttpServer())
      .get('/operations?limit=1')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/operations/${mine.body[0].id}/undo`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(403);
  });

  it('split → undo moves the tabs back and deletes the created groups; second undo → 409', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'split undo session' });
    const grp = await request(app.getHttpServer())
      .post(`/sessions/${sess.body.id}/groups`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'split undo grp' });
    const gid = grp.body.id;
    await seedTabs(
      gid,
      [
        { title: 'React hooks guide', url: 'https://react.dev/hooks' },
        { title: 'React state guide', url: 'https://react.dev/state' },
        { title: 'Prisma schema', url: 'https://prisma.io/schema' },
        { title: 'Prisma docs', url: 'https://prisma.io/docs' },
        { title: 'Vue basics', url: 'https://vuejs.org/basics' },
        { title: 'Vue router', url: 'https://vuejs.org/router' },
      ],
      0.1,
    );

    const splitRes = await request(app.getHttpServer())
      .post(`/groups/${gid}/split`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    expect(splitRes.body.mode).toBe('ai');

    const splitOp = await findOp((o: { kind: string }) => o.kind === 'split');
    expect(splitOp).toBeDefined();
    const createdIds: string[] = splitOp.payload.createdGroups.map((g: { id: string }) => g.id);
    expect(createdIds).toHaveLength(2);
    expect(splitOp.payload.createdGroups[0]).toMatchObject({ id: expect.any(String), name: expect.any(String) });

    await request(app.getHttpServer())
      .post(`/operations/${splitOp.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    expect(await prisma.tab.count({ where: { groupId: gid } })).toBe(6);
    expect(await prisma.group.count({ where: { id: { in: createdIds } } })).toBe(0);

    await request(app.getHttpServer())
      .post(`/operations/${splitOp.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);
  });

  it('redo chain: undo restores, undo of the undo deletes again, a further undo → 409', async () => {
    const tabId = await createTab('https://example.com/redo-chain');

    await request(app.getHttpServer())
      .delete(`/tabs/${tabId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);

    const delOp = (await findOp((o: any) => o.kind === 'tab-delete' && o.payload.tabId === tabId)) as any;

    await request(app.getHttpServer())
      .post(`/operations/${delOp.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    expect(await prisma.tab.findUnique({ where: { id: tabId } })).not.toBeNull();

    const undoRow = (await findOp(
      (o: any) => o.kind === 'undo' && o.payload.targetOperationId === delOp.id,
    )) as any;
    await request(app.getHttpServer())
      .post(`/operations/${undoRow.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    expect(await prisma.tab.findUnique({ where: { id: tabId } })).toBeNull();

    await request(app.getHttpServer())
      .post(`/operations/${undoRow.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);
  });

  it('depth-3 toggle on tab-delete: delete → undo → undo → undo restores again', async () => {
    const tabId = await createTab('https://example.com/depth3');

    await request(app.getHttpServer())
      .delete(`/tabs/${tabId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);

    const delOp = (await findOp((o: any) => o.kind === 'tab-delete' && o.payload.tabId === tabId)) as any;

    await request(app.getHttpServer())
      .post(`/operations/${delOp.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    expect(await prisma.tab.findUnique({ where: { id: tabId } })).not.toBeNull();

    const u1 = (await findOp((o: any) => o.kind === 'undo' && o.payload.targetOperationId === delOp.id)) as any;
    await request(app.getHttpServer())
      .post(`/operations/${u1.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    expect(await prisma.tab.findUnique({ where: { id: tabId } })).toBeNull();

    const u2 = (await findOp((o: any) => o.kind === 'undo' && o.payload.targetOperationId === u1.id)) as any;
    await request(app.getHttpServer())
      .post(`/operations/${u2.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    // Depth 3 is pale for tab-delete (a wrong re-delete is also null), but the
    // direction alternation must hold: the tab is restored, not deleted again.
    expect(await prisma.tab.findUnique({ where: { id: tabId } })).not.toBeNull();
  });

  it('depth-3 toggle on split: split → undo → undo → undo re-inverts without a P2002 500', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'split depth3 session' });
    const grp = await request(app.getHttpServer())
      .post(`/sessions/${sess.body.id}/groups`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'split depth3 grp' });
    const gid = grp.body.id;
    await seedTabs(
      gid,
      [
        { title: 'React hooks guide', url: 'https://react.dev/hooks' },
        { title: 'React state guide', url: 'https://react.dev/state' },
        { title: 'Prisma schema', url: 'https://prisma.io/schema' },
        { title: 'Prisma docs', url: 'https://prisma.io/docs' },
        { title: 'Vue basics', url: 'https://vuejs.org/basics' },
        { title: 'Vue router', url: 'https://vuejs.org/router' },
      ],
      0.1,
    );

    await request(app.getHttpServer())
      .post(`/groups/${gid}/split`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    const splitOp = (await findOp((o: { kind: string }) => o.kind === 'split')) as any;
    const createdIds: string[] = splitOp.payload.createdGroups.map((g: { id: string }) => g.id);

    await request(app.getHttpServer())
      .post(`/operations/${splitOp.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    expect(await prisma.tab.count({ where: { groupId: gid } })).toBe(6);
    expect(await prisma.group.count({ where: { id: { in: createdIds } } })).toBe(0);

    const u1 = (await findOp((o: any) => o.kind === 'undo' && o.payload.targetOperationId === splitOp.id)) as any;
    await request(app.getHttpServer())
      .post(`/operations/${u1.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    expect(await prisma.tab.count({ where: { groupId: gid } })).toBe(2);
    expect(await prisma.group.count({ where: { id: { in: createdIds } } })).toBe(2);

    const u2 = (await findOp((o: any) => o.kind === 'undo' && o.payload.targetOperationId === u1.id)) as any;
    await request(app.getHttpServer())
      .post(`/operations/${u2.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    // The Critical review finding: pre-fix this undoing re-ran group.create with the
    // just-recreated ids → P2002 → 500, and the chain was stuck. Post-fix the U2
    // row is direction 'forward', so this inverts again — 201 and a clean collapse.
    expect(await prisma.tab.count({ where: { groupId: gid } })).toBe(6);
    expect(await prisma.group.count({ where: { id: { in: createdIds } } })).toBe(0);
  });

  it('undoing a split whose created group gained a tab → 409 and the added tab survives', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'split safety session' });
    const grp = await request(app.getHttpServer())
      .post(`/sessions/${sess.body.id}/groups`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'split safety grp' });
    const gid = grp.body.id;
    await seedTabs(
      gid,
      [
        { title: 'React hooks guide', url: 'https://react.dev/hooks' },
        { title: 'React state guide', url: 'https://react.dev/state' },
        { title: 'Prisma schema', url: 'https://prisma.io/schema' },
        { title: 'Prisma docs', url: 'https://prisma.io/docs' },
        { title: 'Vue basics', url: 'https://vuejs.org/basics' },
        { title: 'Vue router', url: 'https://vuejs.org/router' },
      ],
      0.1,
    );

    await request(app.getHttpServer())
      .post(`/groups/${gid}/split`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    const splitOp = await findOp((o: { kind: string }) => o.kind === 'split');
    const createdId = splitOp.payload.createdGroups[0].id as string;
    await request(app.getHttpServer())
      .post(`/groups/${createdId}/tabs`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Extra tab', url: 'https://example.com/extra' })
      .expect(201);

    const res = await request(app.getHttpServer())
      .post(`/operations/${splitOp.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);
    expect(res.body.message).toBe('Cannot undo split: a created group now contains other tabs');
    expect((await prisma.tab.count({ where: { groupId: createdId } }))).toBe(3); // 2 moved + 1 extra
  });

  it('deleting another user\'s tab still → 403 (regression guard on the source param)', async () => {
    const tabId = await createTab('https://example.com/ownership');

    await request(app.getHttpServer())
      .delete(`/tabs/${tabId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(403);

    expect(await prisma.tab.findUnique({ where: { id: tabId } })).not.toBeNull();
  });

  it('group delete → undo restores the group and its tabs with original ids; redo deletes again', async () => {
    const { sessionId, groupId: gid } = await newSessionAndGroup('group undo');
    const [tab1, tab2] = await seedTabs(gid, [
      { title: 'Group undo one', url: 'https://example.com/group-undo-1' },
      { title: 'Group undo two', url: 'https://example.com/group-undo-2' },
    ]);

    await request(app.getHttpServer())
      .delete(`/groups/${gid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);

    const op = await findOp((o: any) => o.kind === 'group-delete' && o.payload.groupId === gid);
    expect(op).toBeDefined();
    expect(await prisma.group.findUnique({ where: { id: gid } })).toBeNull();
    expect(await prisma.tab.count({ where: { groupId: gid } })).toBe(0);

    await request(app.getHttpServer())
      .post(`/operations/${op.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    expect(await prisma.group.findUnique({ where: { id: gid } })).toMatchObject({ id: gid, sessionId });
    expect(await prisma.tab.findUnique({ where: { id: tab1 } })).toMatchObject({ id: tab1, groupId: gid });
    expect(await prisma.tab.findUnique({ where: { id: tab2 } })).toMatchObject({ id: tab2, groupId: gid });

    const undoRow = await findOp(
      (o: any) => o.kind === 'undo' && o.payload.targetOperationId === op.id,
    );
    await request(app.getHttpServer())
      .post(`/operations/${undoRow.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    expect(await prisma.group.findUnique({ where: { id: gid } })).toBeNull();
    expect(await prisma.tab.count({ where: { groupId: gid } })).toBe(0);
  });

  it('session delete → undo restores the session, groups and tabs with original ids; redo deletes again', async () => {
    const { sessionId, groupId: gid } = await newSessionAndGroup('session undo');
    const [tab1, tab2] = await seedTabs(gid, [
      { title: 'Session undo one', url: 'https://example.com/session-undo-1' },
      { title: 'Session undo two', url: 'https://example.com/session-undo-2' },
    ]);

    await request(app.getHttpServer())
      .delete(`/sessions/${sessionId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);

    const op = await findOp(
      (o: any) => o.kind === 'session-delete' && o.payload.sessionId === sessionId,
    );
    expect(op).toBeDefined();
    expect(await prisma.session.findUnique({ where: { id: sessionId } })).toBeNull();
    expect(await prisma.group.findUnique({ where: { id: gid } })).toBeNull();
    expect(await prisma.tab.count({ where: { groupId: gid } })).toBe(0);

    await request(app.getHttpServer())
      .post(`/operations/${op.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    expect(await prisma.session.findUnique({ where: { id: sessionId } })).toMatchObject({ id: sessionId });
    expect(await prisma.group.findUnique({ where: { id: gid } })).toMatchObject({ id: gid, sessionId });
    expect(await prisma.tab.findUnique({ where: { id: tab1 } })).toMatchObject({ id: tab1, groupId: gid });
    expect(await prisma.tab.findUnique({ where: { id: tab2 } })).toMatchObject({ id: tab2, groupId: gid });

    const undoRow = await findOp(
      (o: any) => o.kind === 'undo' && o.payload.targetOperationId === op.id,
    );
    await request(app.getHttpServer())
      .post(`/operations/${undoRow.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    expect(await prisma.session.findUnique({ where: { id: sessionId } })).toBeNull();
    expect(await prisma.group.findUnique({ where: { id: gid } })).toBeNull();
    expect(await prisma.tab.count({ where: { groupId: gid } })).toBe(0);
  });

  it('undoing a group-delete whose parent session was deleted → 409 and restores nothing', async () => {
    const { sessionId, groupId: gid } = await newSessionAndGroup('orphan group');

    await request(app.getHttpServer())
      .delete(`/groups/${gid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);

    const op = await findOp((o: any) => o.kind === 'group-delete' && o.payload.groupId === gid);
    expect(op).toBeDefined();

    await request(app.getHttpServer())
      .delete(`/sessions/${sessionId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);

    const res = await request(app.getHttpServer())
      .post(`/operations/${op.id}/undo`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);
    expect(res.body.message).toBe('Cannot restore group: its session no longer exists');
    expect(await prisma.group.findUnique({ where: { id: gid } })).toBeNull();
  });

  it('another user cannot undo this user\'s group-delete (403)', async () => {
    const { groupId: gid } = await newSessionAndGroup('cross-user group');
    await seedTabs(gid, [{ title: 'Cross user', url: 'https://example.com/cross-user' }]);

    await request(app.getHttpServer())
      .delete(`/groups/${gid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);

    const op = await findOp((o: any) => o.kind === 'group-delete' && o.payload.groupId === gid);
    expect(op).toBeDefined();

    await request(app.getHttpServer())
      .post(`/operations/${op.id}/undo`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(403);
    expect(await prisma.group.findUnique({ where: { id: gid } })).toBeNull();
  });
});
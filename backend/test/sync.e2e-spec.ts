import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('Sync (e2e)', () => {
  let app: INestApplication;
  let token: string;
  let otherToken: string;
  let sessionId: string;
  let prisma: PrismaService;
  const uid = Date.now();

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    const r1 = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `sync1_${uid}@test.com`, password: 'password123' });
    token = r1.body.accessToken;

    const r2 = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `sync2_${uid}@test.com`, password: 'password123' });
    otherToken = r2.body.accessToken;

    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Sync session' });
    sessionId = sess.body.id;

    // Existing group with 1 tab — sync will wipe it
    const grp = await request(app.getHttpServer())
      .post(`/sessions/${sessionId}/groups`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Old group' });
    await request(app.getHttpServer())
      .post(`/groups/${grp.body.id}/tabs`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Old tab', url: 'https://old.example.com' });
  });

  afterAll(async () => {
    await app.close();
  });

  it('merge: the old tab survives, new ones land in the Synced group, no duplicates', async () => {
    const res = await request(app.getHttpServer())
      .post(`/sessions/${sessionId}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        tabs: [
          { title: 'GitHub', url: 'https://github.com', favIconUrl: 'https://github.com/favicon.ico' },
          { title: 'YouTube', url: 'https://youtube.com', favIconUrl: 'https://youtube.com/favicon.ico' },
          { title: 'MDN', url: 'https://developer.mozilla.org' },
        ],
      })
      .expect(200);

    expect(res.body).toEqual({ added: 3, duplicates: 0, total: 4 });

    const sess = await request(app.getHttpServer())
      .get(`/sessions/${sessionId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const names = sess.body.groups.map((g: { name: string }) => g.name).sort();
    expect(names).toEqual(['Old group', 'Synced']);
    const allTitles = sess.body.groups.flatMap((g: any) => g.tabs.map((t: any) => t.title));
    expect(allTitles).toContain('Old tab');

    const gh = sess.body.groups.flatMap((g: any) => g.tabs).find((t: any) => t.url === 'https://github.com');
    expect(gh.favIconUrl).toBe('https://github.com/favicon.ico');

    const resData = await request(app.getHttpServer())
      .post(`/sessions/${sessionId}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        tabs: [
          {
            title: 'Skinny avatar',
            url: 'https://avatar.example.com',
            favIconUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          },
        ],
      })
      .expect(200);

    expect(resData.body).toEqual({ added: 1, duplicates: 0, total: 5 });

    const sessAfter = await request(app.getHttpServer())
      .get(`/sessions/${sessionId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const saved = sessAfter.body.groups
      .flatMap((g: any) => g.tabs)
      .find((t: any) => t.url === 'https://avatar.example.com');
    expect(saved?.favIconUrl).toMatch(/^data:image\//);

    const res2 = await request(app.getHttpServer())
      .post(`/sessions/${sessionId}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        tabs: [
          { title: 'GitHub (updated)', url: 'https://github.com' },
          { title: 'YouTube', url: 'https://youtube.com' },
          { title: 'MDN', url: 'https://developer.mozilla.org' },
        ],
      })
      .expect(200);
    expect(res2.body).toEqual({ added: 0, duplicates: 3, total: 5 });

    const sess2 = await request(app.getHttpServer())
      .get(`/sessions/${sessionId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const syncedGroup = sess2.body.groups.find((g: any) => g.name === 'Synced');
    expect(syncedGroup.tabs).toHaveLength(4);
    const gh2 = syncedGroup.tabs.find((t: any) => t.url === 'https://github.com');
    expect(gh2.title).toBe('GitHub (updated)');
  });

  it('403 when syncing another user\'s session', () => {
    return request(app.getHttpServer())
      .post(`/sessions/${sessionId}/sync`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ tabs: [{ title: 'X', url: 'https://x.com' }] })
      .expect(403);
  });

  it('404 when the session does not exist', () => {
    return request(app.getHttpServer())
      .post('/sessions/nonexistent-id/sync')
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'X', url: 'https://x.com' }] })
      .expect(404);
  });

  it('400 when tabs is not an array', () => {
    return request(app.getHttpServer())
      .post(`/sessions/${sessionId}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: 'not-an-array' })
      .expect(400);
  });

  it('accepts groupTitle on the payload and still files ungrouped tabs into Synced', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Grouped sync' });
    const sid = sess.body.id;

    const res = await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        tabs: [
          { title: 'A', url: 'https://a.example.com', groupTitle: 'Research' },
          { title: 'B', url: 'https://b.example.com' },
        ],
      })
      .expect(200);

    // The field is accepted (200, not a 400 from whitelist stripping) and the response shape is unchanged.
    expect(res.body).toEqual({ added: 2, duplicates: 0, total: 2 });
    const after = await request(app.getHttpServer())
      .get(`/sessions/${sid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    // Task 3 honours the title: the grouped tab gets its own group, the other stays in Synced.
    expect(after.body.groups.map((g: { name: string }) => g.name).sort()).toEqual([
      'Research',
      'Synced',
    ]);
  });

  it('rejects a non-string groupTitle', async () => {
    await request(app.getHttpServer())
      .post(`/sessions/${sessionId}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://a.example.com', groupTitle: 42 }] })
      .expect(400);
  });

  it('files a tab with groupTitle into a group of that name and reuses it across syncs', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Group resolution' });
    const sid = sess.body.id;

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://ga.example.com', groupTitle: 'Research' }] })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'B', url: 'https://gb.example.com', groupTitle: 'Research' }] })
      .expect(200);

    const after = await request(app.getHttpServer())
      .get(`/sessions/${sid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    // One group, not two: the second sync reused the group the first one created.
    expect(after.body.groups.map((g: { name: string }) => g.name)).toEqual(['Research']);
    expect(after.body.groups[0].tabs).toHaveLength(2);
  });

  it('reuses a group that already exists in the session instead of creating a second one', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Reuse' });
    const sid = sess.body.id;
    const grp = await request(app.getHttpServer())
      .post(`/sessions/${sid}/groups`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Research' });

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://reuse.example.com', groupTitle: 'Research' }] })
      .expect(200);

    const after = await request(app.getHttpServer())
      .get(`/sessions/${sid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(after.body.groups).toHaveLength(1);
    expect(after.body.groups[0].id).toBe(grp.body.id);
  });

  it('ungrouped tabs still land in Synced when other tabs are grouped', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Mixed' });
    const sid = sess.body.id;

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        tabs: [
          { title: 'A', url: 'https://ma.example.com', groupTitle: 'Research' },
          { title: 'B', url: 'https://mb.example.com' },
        ],
      })
      .expect(200);

    const after = await request(app.getHttpServer())
      .get(`/sessions/${sid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const names = after.body.groups.map((g: { name: string }) => g.name).sort();
    expect(names).toEqual(['Research', 'Synced']);
    const ungrouped = after.body.groups.find((g: { name: string }) => g.name === 'Synced');
    expect(ungrouped.tabs.map((t: any) => t.url)).toEqual(['https://mb.example.com']);
  });

  it('treats an empty groupTitle as ungrouped rather than creating a group named empty', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Empty title' });
    const sid = sess.body.id;

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://empty.example.com', groupTitle: '' }] })
      .expect(200);

    const after = await request(app.getHttpServer())
      .get(`/sessions/${sid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(after.body.groups.map((g: { name: string }) => g.name)).toEqual(['Synced']);
  });

  it('keeps the same group name in two sessions apart', async () => {
    const first = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Same name A' });
    const second = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Same name B' });

    // Created up front: the second session's group then has to be its own, because a lookup
    // that ignored sessionId would hand that tab to this group instead of resolving its own.
    await request(app.getHttpServer())
      .post(`/sessions/${first.body.id}/groups`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Research' })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/sessions/${first.body.id}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://xa.example.com', groupTitle: 'Research' }] })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/sessions/${second.body.id}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'B', url: 'https://xb.example.com', groupTitle: 'Research' }] })
      .expect(200);

    const firstAfter = await request(app.getHttpServer())
      .get(`/sessions/${first.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const secondAfter = await request(app.getHttpServer())
      .get(`/sessions/${second.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    // One name, two sessions: two distinct rows, and each tab is in its own session's group.
    // The ids carry the claim - the names are identical by construction here.
    expect(firstAfter.body.groups.map((g: { name: string }) => g.name)).toEqual(['Research']);
    expect(secondAfter.body.groups.map((g: { name: string }) => g.name)).toEqual(['Research']);
    expect(firstAfter.body.groups[0].id).not.toBe(secondAfter.body.groups[0].id);
    expect(firstAfter.body.groups[0].tabs.map((t: any) => t.url)).toEqual(['https://xa.example.com']);
    expect(secondAfter.body.groups[0].tabs.map((t: any) => t.url)).toEqual(['https://xb.example.com']);
  });

  it('moves an existing tab into the group its Chrome group title names', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Move' });
    const sid = sess.body.id;

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://move.example.com', groupTitle: 'Old' }] })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://move.example.com', groupTitle: 'New' }] })
      .expect(200);

    const after = await request(app.getHttpServer())
      .get(`/sessions/${sid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const inNew = after.body.groups.find((g: { name: string }) => g.name === 'New');
    expect(inNew.tabs.map((t: any) => t.url)).toEqual(['https://move.example.com']);
    const inOld = after.body.groups.find((g: { name: string }) => g.name === 'Old');
    expect(inOld.tabs).toHaveLength(0);
  });

  it('does not move a tab when the group title is unchanged', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'No move' });
    const sid = sess.body.id;

    const sync = (groupTitle: string) =>
      request(app.getHttpServer())
        .post(`/sessions/${sid}/sync`)
        .set('Authorization', `Bearer ${token}`)
        .send({ tabs: [{ title: 'A', url: 'https://nomove.example.com', groupTitle }] })
        .expect(200);

    const groupsNow = async () => {
      const res = await request(app.getHttpServer())
        .get(`/sessions/${sid}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      return res.body.groups;
    };

    // P3-D5: every sync where the tab is present increments accessCount, so
    // the row is written even when the group title is unchanged — xmin can no
    // longer prove "nothing happened". The pin this test is named for moves
    // one level up: the write must not MOVE the tab (groupId must not change).
    const readTab = async (tabId: string) => {
      const rows = await prisma.$queryRaw<
        { groupId: string; accessCount: number }[]
      >`SELECT "groupId", "accessCount" FROM "Tab" WHERE id = ${tabId}`;
      return rows[0];
    };

    await sync('Research');
    const first = await groupsNow();
    const tabId = first[0].tabs[0].id;
    const groupIdAfterCreate = (await readTab(tabId)).groupId;

    const res = await sync('Research');

    // Still one tab, still one group: the second sync was a pure duplicate.
    expect(res.body).toEqual({ added: 0, duplicates: 1, total: 1 });
    const after = await groupsNow();
    expect(after).toHaveLength(1);
    expect(after[0].name).toBe('Research');
    expect(after[0].tabs[0].id).toBe(tabId);
    // The row was written — but only for access data, never for the group:
    // groupId is byte-identical, accessCount proves the write path ran.
    const afterTab = await readTab(tabId);
    expect(afterTab.groupId).toBe(groupIdAfterCreate);
    expect(afterTab.accessCount).toBe(2);

    // Control, so the two assertions above cannot pass vacuously: a genuinely
    // different groupTitle does move the row.
    await sync('Docs');
    expect((await readTab(tabId)).groupId).not.toBe(groupIdAfterCreate);
  }, 20000);

  it('two sessions may each hold a group with the same name', async () => {
    const one = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'One' });
    const two = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Two' });

    for (const s of [one, two]) {
      await request(app.getHttpServer())
        .post(`/sessions/${s.body.id}/sync`)
        .set('Authorization', `Bearer ${token}`)
        .send({ tabs: [{ title: 'A', url: 'https://shared.example.com', groupTitle: 'Research' }] })
        .expect(200);
    }

    const a = await request(app.getHttpServer())
      .get(`/sessions/${one.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const b = await request(app.getHttpServer())
      .get(`/sessions/${two.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(a.body.groups.map((g: { name: string }) => g.name)).toEqual(['Research']);
    expect(b.body.groups.map((g: { name: string }) => g.name)).toEqual(['Research']);
    expect(a.body.groups[0].tabs).toHaveLength(1);
  });

  it('never deletes or moves a tab that is not in the capture', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Closed tab' });
    const sid = sess.body.id;

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        tabs: [
          { title: 'A', url: 'https://open.example.com', groupTitle: 'Research' },
          { title: 'B', url: 'https://closed.example.com', groupTitle: 'Research' },
        ],
      })
      .expect(200);

    // B is closed in Chrome, so it is absent from the next capture.
    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://open.example.com', groupTitle: 'Docs' }] })
      .expect(200);

    const after = await request(app.getHttpServer())
      .get(`/sessions/${sid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const research = after.body.groups.find((g: { name: string }) => g.name === 'Research');
    expect(research.tabs.map((t: any) => t.url)).toEqual(['https://closed.example.com']);
    expect(after.body.groups.flatMap((g: any) => g.tabs)).toHaveLength(2);
  });

  it('stores lastAccessedAt on a newly created tab', async () => {
    const iso = new Date('2026-10-01T12:00:00Z').toISOString();
    const url = `https://age-${uid}.example.com`;
    await request(app.getHttpServer())
      .post(`/sessions/${sessionId}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'Age test', url, lastAccessedAt: iso }] })
      .expect(200);
    const tab = await prisma.tab.findFirst({ where: { url } });
    expect(tab!.lastAccessedAt!.toISOString()).toBe(iso);
    expect(tab!.accessCount).toBe(1);
  });

  it('updates lastAccessedAt and increments accessCount on refresh', async () => {
    const iso1 = new Date('2026-10-01T12:00:00Z').toISOString();
    const iso2 = new Date('2026-10-02T12:00:00Z').toISOString();
    // Unique per run: this suite reuses a database where an earlier run of the
    // same test would otherwise leave a row whose accessCount is already > 1.
    const url = `https://refresh-${uid}.example.com`;
    await request(app.getHttpServer())
      .post(`/sessions/${sessionId}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'Refresh test', url, lastAccessedAt: iso1 }] })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/sessions/${sessionId}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'Refresh test', url, lastAccessedAt: iso2 }] })
      .expect(200);
    const tab = await prisma.tab.findFirst({ where: { url } });
    expect(tab!.lastAccessedAt!.toISOString()).toBe(iso2);
    expect(tab!.accessCount).toBe(2);
  });

  it('includes lastAccessedAt and accessCount in session response', async () => {
    const iso = new Date('2026-10-03T08:00:00Z').toISOString();
    const url = `https://shape-${uid}.example.com`;
    await request(app.getHttpServer())
      .post(`/sessions/${sessionId}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'Shape test', url, lastAccessedAt: iso }] })
      .expect(200);
    const res = await request(app.getHttpServer())
      .get(`/sessions/${sessionId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const tab = res.body.groups
      .flatMap((g: any) => g.tabs)
      .find((t: any) => t.url === url);
    expect(tab.lastAccessedAt).toBe(iso);
    expect(tab.accessCount).toBe(1);
  });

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
          { title: 'A', url: `https://a-${uid}.example.com/a`, groupTitle: 'Work' },
          { title: 'B', url: `https://b-${uid}.example.com/b`, groupTitle: 'Work' },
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
          { title: 'A', url: `https://a-${uid}.example.com/a`, groupTitle: 'Work' },
          { title: 'B', url: `https://b-${uid}.example.com/b`, groupTitle: 'Archive' },
          { title: 'C', url: `https://c-${uid}.example.com/c`, groupTitle: 'Work' },
        ],
      })
      .expect(200);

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
});

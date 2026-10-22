import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';

describe('Tabs (e2e)', () => {
  let app: INestApplication;
  let token: string;
  let otherToken: string;
  let sessionId: string;
  let groupId: string;
  const uid = Date.now();

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    const r1 = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `tab1_${uid}@test.com`, password: 'password123' });
    token = r1.body.accessToken;

    const r2 = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `tab2_${uid}@test.com`, password: 'password123' });
    otherToken = r2.body.accessToken;

    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Tab session' });
    sessionId = sess.body.id;
    const grp = await request(app.getHttpServer())
      .post(`/sessions/${sess.body.id}/groups`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Tab group' });
    groupId = grp.body.id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('POST /groups/:groupId/tabs', () => {
    it('201 + new tab, no embedding yet (Prisma omits the Unsupported vector field)', async () => {
      const res = await request(app.getHttpServer())
        .post(`/groups/${groupId}/tabs`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'YouTube', url: 'https://youtube.com' })
        .expect(201);

      expect(res.body.id).toBeDefined();
      expect(res.body.title).toBe('YouTube');
      expect(res.body.url).toBe('https://youtube.com');
      expect(res.body.groupId).toBe(groupId);
      expect(res.body.embedding).toBeUndefined();
    });

    it('400 when title or url is missing', () => {
      return request(app.getHttpServer())
        .post(`/groups/${groupId}/tabs`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: '', url: 'not-a-url' })
        .expect(400);
    });

    it('403 when creating a tab inside another user\'s group', () => {
      return request(app.getHttpServer())
        .post(`/groups/${groupId}/tabs`)
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ title: 'Sneaky', url: 'https://example.com' })
        .expect(403);
    });

    it('404 when the group does not exist', () => {
      return request(app.getHttpServer())
        .post('/groups/nonexistent-id/tabs')
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Ghost', url: 'https://example.com' })
        .expect(404);
    });
  });

  describe('PATCH /tabs/:id (move to another group, same session)', () => {
    let tab1: any;
    let group2Id: string;

    beforeAll(async () => {
      tab1 = await request(app.getHttpServer())
        .post(`/groups/${groupId}/tabs`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Movable', url: 'https://move.example.com' });
      const g2 = await request(app.getHttpServer())
        .post(`/sessions/${sessionId}/groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'G2' });
      group2Id = g2.body.id;
    });

    it('200 + tab moved to a groupId in the same session', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/tabs/${tab1.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ groupId: group2Id })
        .expect(200);
      expect(res.body.id).toBe(tab1.body.id);
      expect(res.body.groupId).toBe(group2Id);
    });

    it('400 empty groupId and negative position', async () => {
      await request(app.getHttpServer())
        .patch(`/tabs/${tab1.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ groupId: '' })
        .expect(400);
      await request(app.getHttpServer())
        .patch(`/tabs/${tab1.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ groupId: group2Id, position: -1 })
        .expect(400);
    });

    it('403 moving another user\'s tab', () => {
      return request(app.getHttpServer())
        .patch(`/tabs/${tab1.body.id}`)
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ groupId: group2Id })
        .expect(403);
    });

    it('409 when moving a tab to a group in another session', async () => {
      const otherSess = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Other sess' });
      const otherGrp = await request(app.getHttpServer())
        .post(`/sessions/${otherSess.body.id}/groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'OG' });
      return request(app.getHttpServer())
        .patch(`/tabs/${tab1.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ groupId: otherGrp.body.id })
        .expect(409);
    });
  });

  describe('DELETE /tabs/:id', () => {
    it('204 + tab disappears', async () => {
      const tab = await request(app.getHttpServer())
        .post(`/groups/${groupId}/tabs`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'To delete', url: 'https://example.com' });

      await request(app.getHttpServer())
        .delete(`/tabs/${tab.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(204);

      return request(app.getHttpServer())
        .delete(`/tabs/${tab.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });

    it('403 when deleting another user\'s tab', async () => {
      const tab = await request(app.getHttpServer())
        .post(`/groups/${groupId}/tabs`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Protected', url: 'https://example.com' });

      return request(app.getHttpServer())
        .delete(`/tabs/${tab.body.id}`)
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(403);
    });
  });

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
        .patch(`/tabs/${ids[0]}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ position: 99 })
        .expect(200);

      const read = await request(app.getHttpServer())
        .get(`/sessions/${sess.body.id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(read.body.groups[0].tabs.map((t: any) => t.title)).toEqual([
        'three',
        'two',
        'one',
      ]);
    });
  });
});
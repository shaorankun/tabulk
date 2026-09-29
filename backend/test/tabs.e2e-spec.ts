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

    it('400 missing groupId', () => {
      return request(app.getHttpServer())
        .patch(`/tabs/${tab1.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({})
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
});
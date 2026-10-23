import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';

describe('Sessions (e2e)', () => {
  let app: INestApplication;
  let token: string;
  let otherToken: string;
  const uid = Date.now();

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    // Create 2 users to test ownership
    const r1 = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `sess1_${uid}@test.com`, password: 'password123' });
    token = r1.body.accessToken;

    const r2 = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `sess2_${uid}@test.com`, password: 'password123' });
    otherToken = r2.body.accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /sessions', () => {
    it('401 when there is no token', () => {
      return request(app.getHttpServer()).get('/sessions').expect(401);
    });

    it('200 + empty array at first', async () => {
      const res = await request(app.getHttpServer())
        .get('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('200 + each session carries tabCount, groupCount', async () => {
      const created = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Counted' });

      const g = await request(app.getHttpServer())
        .post(`/sessions/${created.body.id}/groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'G1' });

      await request(app.getHttpServer())
        .post(`/groups/${g.body.id}/tabs`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'A', url: 'https://a.com' })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/groups/${g.body.id}/tabs`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'B', url: 'https://b.com' })
        .expect(201);

      const res = await request(app.getHttpServer())
        .get('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const counted = res.body.find((s: any) => s.id === created.body.id);
      expect(counted).toBeDefined();
      expect(counted.groupCount).toBe(1);
      expect(counted.tabCount).toBe(2);
    });
  });

  describe('POST /sessions', () => {
    it('201 + session object', async () => {
      const res = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Work tabs' })
        .expect(201);

      expect(res.body.id).toBeDefined();
      expect(res.body.name).toBe('Work tabs');
    });

    it('400 when name is empty', () => {
      return request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: '' })
        .expect(400);
    });
  });

  describe('GET /sessions/:id', () => {
    let sessionId: string;

    beforeAll(async () => {
      const res = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'My session' });
      sessionId = res.body.id;
    });

    it('200 + session with a groups array', async () => {
      const res = await request(app.getHttpServer())
        .get(`/sessions/${sessionId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(res.body.id).toBe(sessionId);
      expect(Array.isArray(res.body.groups)).toBe(true);
    });

    it('403 when another user tries to access it', () => {
      return request(app.getHttpServer())
        .get(`/sessions/${sessionId}`)
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(403);
    });

    it('404 when the session does not exist', () => {
      return request(app.getHttpServer())
        .get('/sessions/nonexistent-id')
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });
  });

  describe('PATCH /sessions/:id', () => {
    let sessionId: string;

    beforeAll(async () => {
      const res = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Before rename' });
      sessionId = res.body.id;
    });

    it('200 + session with the new name', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/sessions/${sessionId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'After rename' })
        .expect(200);

      expect(res.body.id).toBe(sessionId);
      expect(res.body.name).toBe('After rename');
    });

    it('400 when name is empty', () => {
      return request(app.getHttpServer())
        .patch(`/sessions/${sessionId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: '' })
        .expect(400);
    });

    it('403 when another user tries to rename it', () => {
      return request(app.getHttpServer())
        .patch(`/sessions/${sessionId}`)
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ name: 'Hack' })
        .expect(403);
    });

    it('404 when the session does not exist', () => {
      return request(app.getHttpServer())
        .patch('/sessions/nonexistent-id')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Nope' })
        .expect(404);
    });
  });

  describe('DELETE /sessions/:id', () => {
    it('204 on successful delete', async () => {
      const sess = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'To delete' });

      await request(app.getHttpServer())
        .delete(`/sessions/${sess.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(204);

      // Confirm the delete
      return request(app.getHttpServer())
        .get(`/sessions/${sess.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });

    it('403 when another user tries to delete it', async () => {
      const sess = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Protected session' });

      return request(app.getHttpServer())
        .delete(`/sessions/${sess.body.id}`)
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(403);
    });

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
  });

  describe('GET /sessions/:id/export', () => {
    it('200 + groups and tabs in stored order, no ids', async () => {
      const created = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Exported' });
      const sid = created.body.id;
      const titles = ['one', 'two', 'three'];
      await request(app.getHttpServer())
        .post(`/sessions/${sid}/sync`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          tabs: titles.map((title, i) => ({
            title,
            url: `https://example.com/exp-${i}`,
            groupTitle: i === 2 ? 'Second' : 'First',
          })),
        })
        .expect(200);

      const res = await request(app.getHttpServer())
        .get(`/sessions/${sid}/export`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(res.body.format).toBe('tabulk-session');
      expect(res.body.version).toBe(1);
      expect(res.body.session).toEqual({ name: 'Exported' });
      expect(res.body.groups.map((g: any) => g.name)).toEqual(['First', 'Second']);
      expect(res.body.groups[0].tabs.map((t: any) => t.title)).toEqual(['one', 'two']);
      expect(res.body.groups[1].tabs.map((t: any) => t.title)).toEqual(['three']);
      expect(JSON.stringify(res.body)).not.toContain('"groupId"');
    });

    it("403s another user's session", async () => {
      const created = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Mine only' });
      await request(app.getHttpServer())
        .get(`/sessions/${created.body.id}/export`)
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(403);
    });
  });
});

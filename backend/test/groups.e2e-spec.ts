import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';

describe('Groups (e2e)', () => {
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

    const r1 = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `grp1_${uid}@test.com`, password: 'password123' });
    token = r1.body.accessToken;

    const r2 = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `grp2_${uid}@test.com`, password: 'password123' });
    otherToken = r2.body.accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  const createSession = (authToken: string, name = 'Session') =>
    request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ name });

  describe('POST /sessions/:sessionId/groups', () => {
    it('201 + group', async () => {
      const sess = await createSession(token);
      const res = await request(app.getHttpServer())
        .post(`/sessions/${sess.body.id}/groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Work' })
        .expect(201);

      expect(res.body.id).toBeDefined();
      expect(res.body.name).toBe('Work');
      expect(res.body.sessionId).toBe(sess.body.id);
    });

    it('400 khi name rỗng', async () => {
      const sess = await createSession(token);
      return request(app.getHttpServer())
        .post(`/sessions/${sess.body.id}/groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: '' })
        .expect(400);
    });

    it('403 khi tạo group trong session của user khác', async () => {
      const sess = await createSession(token);
      return request(app.getHttpServer())
        .post(`/sessions/${sess.body.id}/groups`)
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ name: 'Sneaky' })
        .expect(403);
    });

    it('404 khi session không tồn tại', () =>
      request(app.getHttpServer())
        .post('/sessions/nonexistent-id/groups')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Ghost' })
        .expect(404));
  });

  describe('PUT /groups/:id', () => {
    it('200 + group đã đổi tên', async () => {
      const sess = await createSession(token);
      const grp = await request(app.getHttpServer())
        .post(`/sessions/${sess.body.id}/groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Old name' });

      const res = await request(app.getHttpServer())
        .put(`/groups/${grp.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'New name' })
        .expect(200);

      expect(res.body.name).toBe('New name');
    });

    it('403 khi đổi tên group của user khác', async () => {
      const sess = await createSession(token);
      const grp = await request(app.getHttpServer())
        .post(`/sessions/${sess.body.id}/groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Private group' });

      return request(app.getHttpServer())
        .put(`/groups/${grp.body.id}`)
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ name: 'Hijack' })
        .expect(403);
    });
  });

  describe('DELETE /groups/:id', () => {
    it('204 + group biến mất', async () => {
      const sess = await createSession(token);
      const grp = await request(app.getHttpServer())
        .post(`/sessions/${sess.body.id}/groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'To delete' });

      await request(app.getHttpServer())
        .delete(`/groups/${grp.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(204);

      return request(app.getHttpServer())
        .put(`/groups/${grp.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Zombie' })
        .expect(404);
    });

    it('403 khi xóa group của user khác', async () => {
      const sess = await createSession(token);
      const grp = await request(app.getHttpServer())
        .post(`/sessions/${sess.body.id}/groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Protected' });

      return request(app.getHttpServer())
        .delete(`/groups/${grp.body.id}`)
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(403);
    });
  });
});
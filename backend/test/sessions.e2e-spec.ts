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

    // Tạo 2 user để test ownership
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
    it('401 khi không có token', () => {
      return request(app.getHttpServer()).get('/sessions').expect(401);
    });

    it('200 + mảng rỗng ban đầu', async () => {
      const res = await request(app.getHttpServer())
        .get('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('200 + mỗi session có tabCount, groupCount', async () => {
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

    it('400 khi name rỗng', () => {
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

    it('200 + session với groups array', async () => {
      const res = await request(app.getHttpServer())
        .get(`/sessions/${sessionId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(res.body.id).toBe(sessionId);
      expect(Array.isArray(res.body.groups)).toBe(true);
    });

    it('403 khi user khác cố truy cập', () => {
      return request(app.getHttpServer())
        .get(`/sessions/${sessionId}`)
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(403);
    });

    it('404 khi session không tồn tại', () => {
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

    it('200 + session với name đã đổi', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/sessions/${sessionId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'After rename' })
        .expect(200);

      expect(res.body.id).toBe(sessionId);
      expect(res.body.name).toBe('After rename');
    });

    it('400 khi name rỗng', () => {
      return request(app.getHttpServer())
        .patch(`/sessions/${sessionId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: '' })
        .expect(400);
    });

    it('403 khi user khác cố đổi tên', () => {
      return request(app.getHttpServer())
        .patch(`/sessions/${sessionId}`)
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ name: 'Hack' })
        .expect(403);
    });

    it('404 khi session không tồn tại', () => {
      return request(app.getHttpServer())
        .patch('/sessions/nonexistent-id')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Nope' })
        .expect(404);
    });
  });

  describe('DELETE /sessions/:id', () => {
    it('204 khi xóa thành công', async () => {
      const sess = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'To delete' });

      await request(app.getHttpServer())
        .delete(`/sessions/${sess.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(204);

      // Confirm đã xóa
      return request(app.getHttpServer())
        .get(`/sessions/${sess.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });

    it('403 khi user khác cố xóa', async () => {
      const sess = await request(app.getHttpServer())
        .post('/sessions')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Protected session' });

      return request(app.getHttpServer())
        .delete(`/sessions/${sess.body.id}`)
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(403);
    });
  });
});

import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';

describe('Tabs (e2e)', () => {
  let app: INestApplication;
  let token: string;
  let otherToken: string;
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
    it('201 + tab mới, chưa có embedding (Prisma bỏ Unsupported vector field)', async () => {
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

    it('400 khi thiếu title hoặc url', () => {
      return request(app.getHttpServer())
        .post(`/groups/${groupId}/tabs`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: '', url: 'not-a-url' })
        .expect(400);
    });

    it('403 khi tạo tab trong group của user khác', () => {
      return request(app.getHttpServer())
        .post(`/groups/${groupId}/tabs`)
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ title: 'Sneaky', url: 'https://example.com' })
        .expect(403);
    });

    it('404 khi group không tồn tại', () => {
      return request(app.getHttpServer())
        .post('/groups/nonexistent-id/tabs')
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Ghost', url: 'https://example.com' })
        .expect(404);
    });
  });

  describe('DELETE /tabs/:id', () => {
    it('204 + tab biến mất', async () => {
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

    it('403 khi xóa tab của user khác', async () => {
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
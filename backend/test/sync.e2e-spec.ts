import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';

describe('Sync (e2e)', () => {
  let app: INestApplication;
  let token: string;
  let otherToken: string;
  let sessionId: string;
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

    // Group cũ với 1 tab — sẽ bị sync xóa hết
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

  it('200 + synced:3, tabs cũ bị xóa, group mới tên Synced', async () => {
    const res = await request(app.getHttpServer())
      .post(`/sessions/${sessionId}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        tabs: [
          { title: 'GitHub', url: 'https://github.com' },
          { title: 'YouTube', url: 'https://youtube.com' },
          { title: 'MDN', url: 'https://developer.mozilla.org' },
        ],
      })
      .expect(200);

    expect(res.body.synced).toBe(3);

    const sess = await request(app.getHttpServer())
      .get(`/sessions/${sessionId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(sess.body.groups).toHaveLength(1);
    expect(sess.body.groups[0].name).toBe('Synced');
    const titles = sess.body.groups[0].tabs.map((t: { title: string }) => t.title);
    expect(titles.sort()).toEqual(['GitHub', 'MDN', 'YouTube']);
    expect(titles).not.toContain('Old tab');
  });

  it('403 khi sync session của user khác', () => {
    return request(app.getHttpServer())
      .post(`/sessions/${sessionId}/sync`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ tabs: [{ title: 'X', url: 'https://x.com' }] })
      .expect(403);
  });

  it('404 khi session không tồn tại', () => {
    return request(app.getHttpServer())
      .post('/sessions/nonexistent-id/sync')
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'X', url: 'https://x.com' }] })
      .expect(404);
  });

  it('400 khi tabs không phải mảng', () => {
    return request(app.getHttpServer())
      .post(`/sessions/${sessionId}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: 'not-an-array' })
      .expect(400);
  });
});
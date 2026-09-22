import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('Search (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let token: string;
  let otherToken: string;
  let sessionId: string;
  let seededTabId: string;
  const uid = Date.now();

  // Mock AI service /embed - không cần ai-service chạy
  const mockHttp = {
    post: () => of({ data: { vector: Array.from({ length: 384 }, () => Math.random()) } }),
  };

  beforeAll(async () => {
    const ref = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(HttpService)
      .useValue(mockHttp)
      .compile();
    app = ref.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    const r1 = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `search1_${uid}@test.com`, password: 'password123' });
    token = r1.body.accessToken;

    const r2 = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `search2_${uid}@test.com`, password: 'password123' });
    otherToken = r2.body.accessToken;

    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Search session' });
    sessionId = sess.body.id;

    const grp = await request(app.getHttpServer())
      .post(`/sessions/${sessionId}/groups`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'G' });

    // Tab có embedding (seed vector trực tiếp) + tab chưa embed (null -> phải bị skip)
    const t1 = await request(app.getHttpServer())
      .post(`/groups/${grp.body.id}/tabs`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'YouTube', url: 'https://youtube.com' });
    seededTabId = t1.body.id;

    await request(app.getHttpServer())
      .post(`/groups/${grp.body.id}/tabs`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Pending tab', url: 'https://pending.example.com' });

    await prisma.$executeRaw`
      UPDATE "Tab" SET embedding = ${`[${Array.from({ length: 384 }, () => 0.1).join(',')}]`}::vector
      WHERE id = ${seededTabId}
    `;
  });

  afterAll(async () => {
    await app.close();
  });

  it('200 + danh sách tab có distance, skip tab chưa embed', async () => {
    const res = await request(app.getHttpServer())
      .get(`/sessions/${sessionId}/search`)
      .set('Authorization', `Bearer ${token}`)
      .query({ q: 'youtube' })
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ id: seededTabId, title: 'YouTube', url: 'https://youtube.com' });
    expect(typeof res.body[0].distance).toBe('number');
  });

  it('403 khi search session của user khác', () => {
    return request(app.getHttpServer())
      .get(`/sessions/${sessionId}/search`)
      .set('Authorization', `Bearer ${otherToken}`)
      .query({ q: 'youtube' })
      .expect(403);
  });

  it('400 khi thiếu query q', () => {
    return request(app.getHttpServer())
      .get(`/sessions/${sessionId}/search`)
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
  });

  it('404 khi session không tồn tại', () => {
    return request(app.getHttpServer())
      .get('/sessions/nonexistent-id/search')
      .set('Authorization', `Bearer ${token}`)
      .query({ q: 'youtube' })
      .expect(404);
  });
});
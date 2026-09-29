import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../src/app.module.js';

describe('AI Client callback (e2e)', () => {
  let app: INestApplication;
  let token: string;
  let tabId: string;
  let internalKey: string;
  const prisma = new PrismaClient();
  const uid = Date.now();

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    internalKey = process.env.INTERNAL_API_KEY as string;
    expect(internalKey).toBeDefined();

    const r = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `ai${uid}@test.com`, password: 'password123' });
    token = r.body.accessToken;

    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'AI session' });
    const grp = await request(app.getHttpServer())
      .post(`/sessions/${sess.body.id}/groups`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'AI group' });
    const tab = await request(app.getHttpServer())
      .post(`/groups/${grp.body.id}/tabs`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Embed me', url: 'https://example.com' });
    tabId = tab.body.id;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('200 + ok:true, embedding stored in pgvector', async () => {
    const vector = Array.from({ length: 384 }, (_, i) => i / 384);

    await request(app.getHttpServer())
      .post(`/internal/vectors/${tabId}`)
      .set('x-internal-key', internalKey)
      .send({ vector })
      .expect(200)
      .expect((res) => expect(res.body.ok).toBe(true));

    const rows = await prisma.$queryRaw<{ embedding: unknown }[]>`
      SELECT embedding::text AS embedding FROM "Tab" WHERE id = ${tabId}
    `;
    expect(rows[0]?.embedding).not.toBeNull();
  });

  it('403 when the internal key is wrong or missing', () => {
    return request(app.getHttpServer())
      .post(`/internal/vectors/${tabId}`)
      .send({ vector: Array.from({ length: 384 }, () => 0.1) })
      .expect(403);
  });

  it('404 when the tab does not exist', () => {
    return request(app.getHttpServer())
      .post('/internal/vectors/nonexistent-id')
      .set('x-internal-key', internalKey)
      .send({ vector: Array.from({ length: 384 }, () => 0.1) })
      .expect(404);
  });

  it('400 when the vector is not an array of numbers', () => {
    return request(app.getHttpServer())
      .post(`/internal/vectors/${tabId}`)
      .set('x-internal-key', internalKey)
      .send({ vector: 'not-an-array' })
      .expect(400);
  });
});
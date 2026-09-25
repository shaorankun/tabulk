import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';

describe('Split group (e2e)', () => {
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

    const r1 = await request(app.getHttpServer()).post('/auth/register')
      .send({ email: `split1_${uid}@test.com`, password: 'password123' });
    token = r1.body.accessToken;
    const r2 = await request(app.getHttpServer()).post('/auth/register')
      .send({ email: `split2_${uid}@test.com`, password: 'password123' });
    otherToken = r2.body.accessToken;
  });

  afterAll(async () => await app.close());

  it('group không tồn tại → 404', () => {
    return request(app.getHttpServer())
      .post('/groups/nonexistent/split')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('group có < 2 tab embedding → 409', async () => {
    const sess = await request(app.getHttpServer()).post('/sessions')
      .set('Authorization', `Bearer ${token}`).send({ name: 'split sess' });
    const grp = await request(app.getHttpServer())
      .post(`/sessions/${sess.body.id}/groups`)
      .set('Authorization', `Bearer ${token}`).send({ name: 'split grp' });
    return request(app.getHttpServer())
      .post(`/groups/${grp.body.id}/split`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);
  });

  it('group đủ tab nhưng không embedding → tách keyword, response có mode keyword', async () => {
    const sess = await request(app.getHttpServer()).post('/sessions')
      .set('Authorization', `Bearer ${token}`).send({ name: 'split keyword' });
    const grp = await request(app.getHttpServer())
      .post(`/sessions/${sess.body.id}/groups`)
      .set('Authorization', `Bearer ${token}`).send({ name: 'kw' });
    for (const t of [
      { title: 'React hooks guide', url: 'https://react.dev/hooks' },
      { title: 'React state guide', url: 'https://react.dev/state' },
      { title: 'Prisma schema', url: 'https://prisma.io/schema' },
    ]) {
      await request(app.getHttpServer())
        .post(`/groups/${grp.body.id}/tabs`)
        .set('Authorization', `Bearer ${token}`).send(t);
    }
    const res = await request(app.getHttpServer())
      .post(`/groups/${grp.body.id}/split`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    expect(res.body.mode).toBe('keyword');
    expect(res.body.session.id).toBe(sess.body.id);
    expect(Array.isArray(res.body.session.groups)).toBe(true);
  });

  it('không phải owner → 403', async () => {
    const sess = await request(app.getHttpServer()).post('/sessions')
      .set('Authorization', `Bearer ${token}`).send({ name: 'split2' });
    const grp = await request(app.getHttpServer())
      .post(`/sessions/${sess.body.id}/groups`)
      .set('Authorization', `Bearer ${token}`).send({ name: 'grp2' });
    return request(app.getHttpServer())
      .post(`/groups/${grp.body.id}/split`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(403);
  });
});
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('Split group (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let token: string;
  let otherToken: string;
  const uid = Date.now();

  // Mock ai-service /cluster — vector đầu label 0, các vector sau label 1.
  // Nhờ mock, case "mode ai" không phụ thuộc ai-service có đang chạy hay không.
  const mockHttp = {
    post: (_url: string, body: { vectors: number[][] }) =>
      of({
        data: {
          labels: (body?.vectors ?? []).map((_v: number[], i: number) => (i === 0 ? 0 : 1)),
          names: ['first', 'react'],
        },
      }),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(HttpService)
      .useValue(mockHttp)
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    const r1 = await request(app.getHttpServer()).post('/auth/register')
      .send({ email: `split1_${uid}@test.com`, password: 'password123' });
    token = r1.body.accessToken;
    const r2 = await request(app.getHttpServer()).post('/auth/register')
      .send({ email: `split2_${uid}@test.com`, password: 'password123' });
    otherToken = r2.body.accessToken;
  });

  afterAll(async () => await app.close());

  // Seed tab trực tiếp qua Prisma (KHÔNG qua POST /groups/:id/tabs) để không enqueue
  // job embed vào BullMQ — worker thật (docker compose) sẽ embed tab nếu dùng HTTP.
  async function seedTabs(groupId: string, tabs: { title: string; url: string }[], embed?: number) {
    const ids: string[] = [];
    for (const t of tabs) {
      const tab = await prisma.tab.create({ data: { ...t, groupId }, select: { id: true } });
      ids.push(tab.id);
      if (embed !== undefined) {
        const vec = `[${Array.from({ length: 384 }, () => embed).join(',')}]`;
        await prisma.$executeRaw`UPDATE "Tab" SET embedding = ${vec}::vector WHERE id = ${tab.id}`;
      }
    }
    return ids;
  }

  async function newSessionGroup(name: string) {
    const sess = await request(app.getHttpServer()).post('/sessions')
      .set('Authorization', `Bearer ${token}`).send({ name });
    const grp = await request(app.getHttpServer())
      .post(`/sessions/${sess.body.id}/groups`)
      .set('Authorization', `Bearer ${token}`).send({ name: `${name} grp` });
    return { sessionId: sess.body.id, groupId: grp.body.id };
  }

  it('group không tồn tại → 404', () => {
    return request(app.getHttpServer())
      .post('/groups/nonexistent/split')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('group có < 2 tab embedding → 409', async () => {
    const { groupId } = await newSessionGroup('split empty');
    return request(app.getHttpServer())
      .post(`/groups/${groupId}/split`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);
  });

  it('group đủ tab nhưng không embedding → tách keyword, 201 + mode keyword', async () => {
    const { sessionId, groupId } = await newSessionGroup('split keyword');
    await seedTabs(groupId, [
      { title: 'React hooks guide', url: 'https://react.dev/hooks' },
      { title: 'React state guide', url: 'https://react.dev/state' },
      { title: 'Prisma schema', url: 'https://prisma.io/schema' },
    ]);

    const res = await request(app.getHttpServer())
      .post(`/groups/${groupId}/split`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    expect(res.body.mode).toBe('keyword');
    expect(res.body.session.id).toBe(sessionId);
    expect(Array.isArray(res.body.session.groups)).toBe(true);
  });

  it('group ≥ 2 tab embedding + ai-service trả labels → 201 + mode ai, tên group lấy từ AI', async () => {
    const { sessionId, groupId } = await newSessionGroup('split ai');
    await seedTabs(
      groupId,
      [
        { title: 'React hooks guide', url: 'https://react.dev/hooks' },
        { title: 'React state guide', url: 'https://react.dev/state' },
        { title: 'Prisma schema', url: 'https://prisma.io/schema' },
      ],
      0.1,
    );

    const res = await request(app.getHttpServer())
      .post(`/groups/${groupId}/split`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    expect(res.body.mode).toBe('ai');
    expect(res.body.session.id).toBe(sessionId);
    expect(res.body.session.groups.some((g: { name: string }) => g.name === 'react')).toBe(true);
  });

  it('không phải owner → 403', async () => {
    const { groupId } = await newSessionGroup('split2');
    return request(app.getHttpServer())
      .post(`/groups/${groupId}/split`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(403);
  });
});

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

  // Mock ai-service /cluster — 6 vectors yield 3 clusters, otherwise label 0/1.
  const mockHttp = {
    post: (_url: string, body: { vectors: number[][] }) => {
      const n = body?.vectors?.length ?? 0;
      const labels = n >= 6 ? [0, 0, 1, 1, 2, 2] : Array.from({ length: n }, (_v, i) => (i === 0 ? 0 : 1));
      const names = n >= 6 ? ['', 'react', 'vue'] : ['first', 'react'];
      return of({ data: { labels, names } });
    },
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

  // Seed tabs directly through Prisma (NOT via POST /groups/:id/tabs) so no embed job
  // is enqueued into BullMQ — the real worker (docker compose) would embed the tab if we used HTTP.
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

  it('group does not exist → 404', () => {
    return request(app.getHttpServer())
      .post('/groups/nonexistent/split')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('group has < 2 embedded tabs → 409', async () => {
    const { groupId } = await newSessionGroup('split empty');
    return request(app.getHttpServer())
      .post(`/groups/${groupId}/split`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);
  });

  it('group has enough tabs but no embeddings → keyword split, 201 + mode keyword', async () => {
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

  it('group ≥ 2 embedded tabs + ai-service returns labels → 201 + mode ai, group names taken from the AI', async () => {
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

  it('ai-service returns 3 clusters → 2 new groups, groupsCreated=2', async () => {
    const { sessionId, groupId } = await newSessionGroup('split k3');
    await seedTabs(
      groupId,
      [
        { title: 'React hooks guide', url: 'https://react.dev/hooks' },
        { title: 'React state guide', url: 'https://react.dev/state' },
        { title: 'Prisma schema', url: 'https://prisma.io/schema' },
        { title: 'Prisma docs', url: 'https://prisma.io/docs' },
        { title: 'Vue basics', url: 'https://vuejs.org/basics' },
        { title: 'Vue router', url: 'https://vuejs.org/router' },
      ],
      0.1,
    );

    const res = await request(app.getHttpServer())
      .post(`/groups/${groupId}/split`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    expect(res.body.mode).toBe('ai');
    expect(res.body.groupsCreated).toBe(2);
    expect(res.body.session.id).toBe(sessionId);
    expect(res.body.session.groups).toHaveLength(3); // 1 old + 2 new
    expect(res.body.session.groups.some((g: { name: string }) => g.name === 'react')).toBe(true);
    expect(res.body.session.groups.some((g: { name: string }) => g.name === 'vue')).toBe(true);
  });

  it('not the owner → 403', async () => {
    const { groupId } = await newSessionGroup('split2');
    return request(app.getHttpServer())
      .post(`/groups/${groupId}/split`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(403);
  });
});

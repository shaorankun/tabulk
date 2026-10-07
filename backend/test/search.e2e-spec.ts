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
  let sessionBId: string;
  let oldTabId: string;
  let nullAccessedTabId: string;
  let keywordSessionId: string;
  let grpCId: string;
  const uid = Date.now();

  // Mock AI service /embed - no need for ai-service to be running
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

    // Seed the tab directly through Prisma (NOT via POST /groups/:id/tabs) so that no
    // embed job is enqueued — the real worker (docker compose) would embed it if we used HTTP.
    const t1 = await prisma.tab.create({
      data: { title: 'YouTube', url: 'https://youtube.com', groupId: grp.body.id, lastAccessedAt: new Date() },
      select: { id: true },
    });
    seededTabId = t1.id;

    await prisma.tab.create({
      data: { title: 'Pending tab', url: 'https://pending.example.com', groupId: grp.body.id },
    });

    // A tab with an embedding (vector seeded directly) + a tab not yet embedded
    // (null -> must be skipped)
    await prisma.$executeRaw`
      UPDATE "Tab" SET embedding = ${`[${Array.from({ length: 384 }, () => 0.1).join(',')}]`}::vector
      WHERE id = ${seededTabId}
    `;

    // Session B: one old tab (40 days) and one never-accessed tab, both embedded.
    // The scalar-uniform fill makes every vector distance a tie, so the cross-session
    // assertions must not depend on row order — LIMIT 10 over the 3 embedded rows
    // returns all of them regardless of ordering.
    const sessB = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Search B' });
    sessionBId = sessB.body.id;

    const grpB = await request(app.getHttpServer())
      .post(`/sessions/${sessionBId}/groups`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'G2' });

    const tOld = await prisma.tab.create({
      data: {
        title: 'Old research',
        url: 'https://old-research.example.com',
        groupId: grpB.body.id,
        lastAccessedAt: new Date(Date.now() - 40 * 86_400_000),
      },
      select: { id: true },
    });
    oldTabId = tOld.id;

    const tNull = await prisma.tab.create({
      data: {
        title: 'Unknown access',
        url: 'https://never-accessed.example.com',
        groupId: grpB.body.id,
      },
      select: { id: true },
    });
    nullAccessedTabId = tNull.id;

    // Vector-seed both B tabs (no embed job fires via Prisma direct writes), with the same
    // uniform-fill trick as session A's seeded tab.
    await prisma.$executeRaw`
      UPDATE "Tab" SET embedding = ${`[${Array.from({ length: 384 }, () => 0.1).join(',')}]`}::vector
      WHERE id = ${oldTabId}
    `;
    await prisma.$executeRaw`
      UPDATE "Tab" SET embedding = ${`[${Array.from({ length: 384 }, () => 0.1).join(',')}]`}::vector
      WHERE id = ${nullAccessedTabId}
    `;

    // A third session with NO embedded tab at all: the vector path returns zero rows there,
    // so the keyword fallback has to fire and still return session metadata.
    const sessC = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Search C keyword' });
    keywordSessionId = sessC.body.id;

    const grpC = await request(app.getHttpServer())
      .post(`/sessions/${keywordSessionId}/groups`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'G3' });
    grpCId = grpC.body.id;

    await prisma.tab.create({
      data: {
        title: 'Keyboard-only tab',
        url: 'https://pending-c.example.net',
        groupId: grpC.body.id,
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('200 + list of tabs with distance, skips tabs not yet embedded', async () => {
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

  it('403 when searching another user\'s session', () => {
    return request(app.getHttpServer())
      .get(`/sessions/${sessionId}/search`)
      .set('Authorization', `Bearer ${otherToken}`)
      .query({ q: 'youtube' })
      .expect(403);
  });

  it('400 when the q query param is missing', () => {
    return request(app.getHttpServer())
      .get(`/sessions/${sessionId}/search`)
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
  });

  it('404 when the session does not exist', () => {
    return request(app.getHttpServer())
      .get('/sessions/nonexistent-id/search')
      .set('Authorization', `Bearer ${token}`)
      .query({ q: 'youtube' })
      .expect(404);
  });

  it('GET /search (unscoped) returns hits from every session, each carrying sessionId + sessionName', async () => {
    const res = await request(app.getHttpServer())
      .get('/search')
      .set('Authorization', `Bearer ${token}`)
      .query({ q: 'youtube' })
      .expect(200);

    expect(res.body).toHaveLength(3);
    expect(res.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ title: 'YouTube', sessionId, sessionName: 'Search session', url: 'https://youtube.com' }),
        expect.objectContaining({ title: 'Old research', sessionName: 'Search B', url: 'https://old-research.example.com' }),
        expect.objectContaining({ title: 'Unknown access', sessionName: 'Search B', url: 'https://never-accessed.example.com' }),
      ]),
    );
    expect(typeof res.body[0].distance).toBe('number');
  });

  it('GET /search unscoped never returns another user\'s tabs', async () => {
    // The `s."userId" = userId` filter is the ONLY thing standing between an unscoped
    // query and every other user's tab history, so the absence is asserted directly:
    // all seeded rows belong to the `token` user.
    const res = await request(app.getHttpServer())
      .get('/search')
      .set('Authorization', `Bearer ${otherToken}`)
      .query({ q: 'youtube' })
      .expect(200);

    expect(res.body).toHaveLength(0);
    expect(res.body).not.toContainEqual(expect.objectContaining({ title: 'YouTube' }));
  });

  it('GET /search with since excludes stale and never-accessed rows', async () => {
    const res = await request(app.getHttpServer())
      .get('/search')
      .set('Authorization', `Bearer ${token}`)
      .query({ q: 'youtube', since: new Date(Date.now() - 30 * 86_400_000).toISOString() })
      .expect(200);

    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ title: 'YouTube', sessionName: 'Search session', sessionId });
  });

  it('GET /search with until keeps only the old row (null access rows excluded)', async () => {
    const res = await request(app.getHttpServer())
      .get('/search')
      .set('Authorization', `Bearer ${token}`)
      .query({
        q: 'youtube',
        since: new Date(Date.now() - 400 * 86_400_000).toISOString(),
        until: new Date(Date.now() - 30 * 86_400_000).toISOString(),
      })
      .expect(200);

    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ title: 'Old research', sessionName: 'Search B', sessionId: sessionBId });
  });

  it('GET /search with until alone applies only the upper bound (no implicit since)', async () => {
    // The untilClause must be independent of sinceClause: with no lower bound the recent
    // row and the never-accessed row are excluded purely by the upper bound.
    const res = await request(app.getHttpServer())
      .get('/search')
      .set('Authorization', `Bearer ${token}`)
      .query({ q: 'youtube', until: new Date(Date.now() - 30 * 86_400_000).toISOString() })
      .expect(200);

    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ title: 'Old research', sessionName: 'Search B', sessionId: sessionBId });
  });

  it('GET /search with sessionId scopes to that session and still enforces ownership', async () => {
    const scoped = await request(app.getHttpServer())
      .get('/search')
      .set('Authorization', `Bearer ${token}`)
      .query({ q: 'youtube', sessionId: sessionBId })
      .expect(200);
    expect(scoped.body).toHaveLength(2);

    await request(app.getHttpServer())
      .get('/search')
      .set('Authorization', `Bearer ${otherToken}`)
      .query({ q: 'youtube', sessionId: sessionBId })
      .expect(403);
  });

  it('400 when since is after until', () => {
    return request(app.getHttpServer())
      .get('/search')
      .set('Authorization', `Bearer ${token}`)
      .query({ q: 'youtube', since: '2026-10-08T00:00:00.000Z', until: '2026-10-01T00:00:00.000Z' })
      .expect(400);
  });

  it('400 when since is not an ISO date', () => {
    return request(app.getHttpServer())
      .get('/search')
      .set('Authorization', `Bearer ${token}`)
      .query({ q: 'youtube', since: '2026-99-99' })
      .expect(400);
  });

  it('keyword fallback serves a session with no embeddings, with session metadata', async () => {
    const res = await request(app.getHttpServer())
      .get('/search')
      .set('Authorization', `Bearer ${token}`)
      .query({ q: 'pending', sessionId: keywordSessionId })
      .expect(200);

    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({
      title: 'Keyboard-only tab',
      url: 'https://pending-c.example.net',
      sessionName: 'Search C keyword',
      sessionId: keywordSessionId,
    });
    expect(res.body[0].distance).toBeUndefined();
  });

  it('keyword fallback orders most-recently-accessed first, never-accessed last', async () => {
    // A second matching row in the keyword-only session: 40 days old, so it must come
    // BEFORE the existing row (null lastAccessedAt -> NULLS LAST). createdAt order would
    // put the newly seeded row last, so this pins both halves of the ORDER BY.
    await prisma.tab.create({
      data: {
        title: 'Old pending row',
        url: 'https://pending-older.example.net',
        groupId: grpCId,
        lastAccessedAt: new Date(Date.now() - 40 * 86_400_000),
      },
    });

    const res = await request(app.getHttpServer())
      .get('/search')
      .set('Authorization', `Bearer ${token}`)
      .query({ q: 'pending', sessionId: keywordSessionId })
      .expect(200);

    expect(res.body.map((r: { title: string }) => r.title)).toEqual([
      'Old pending row',
      'Keyboard-only tab',
    ]);
  });
});
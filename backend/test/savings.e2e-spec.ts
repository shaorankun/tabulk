import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('Savings (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let token: string;
  let otherToken: string;
  const uid = Date.now();

  const event = (kind: 'close' | 'suspend' | 'reopen', url: string, mb: number, at: number) => ({
    id: randomUUID(),
    kind,
    url,
    domain: new URL(url).hostname,
    mb,
    occurredAt: new Date(at).toISOString(),
  });

  const post = (body: unknown, auth = token) =>
    request(app.getHttpServer())
      .post('/savings/events')
      .set('Authorization', `Bearer ${auth}`)
      .send(body as object);

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    const r1 = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `sav1_${uid}@test.com`, password: 'password123' });
    token = r1.body.accessToken;
    const r2 = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `sav2_${uid}@test.com`, password: 'password123' });
    otherToken = r2.body.accessToken;
  });

  afterAll(async () => {
    await prisma.savingsEvent.deleteMany({
      where: { url: { startsWith: `https://savings-${uid}.` } },
    });
    await app.close();
  });

  const url = (name: string) => `https://savings-${uid}.${name}.test/`;

  test('accepts a batch and reports the accepted count', async () => {
    const res = await post({
      events: [event('close', url('a'), 90, Date.now()), event('suspend', url('b'), 20, Date.now())],
    });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ accepted: 2, duplicates: 0, reversed: 0 });
  });

  test('replaying the same batch counts the rows as duplicates', async () => {
    const e = event('close', url('dup'), 90, Date.now());
    await post({ events: [e] });
    const again = await post({ events: [e] });
    expect(again.status).toBe(201);
    expect(again.body).toEqual({ accepted: 0, duplicates: 1, reversed: 0 });
    const rows = await prisma.savingsEvent.count({ where: { id: e.id } });
    expect(rows).toBe(1);
  });

  test('a mixed batch with a duplicate and a new event accepts the new row without aborting', async () => {
    const existing = event('close', url('mixed-dup'), 90, Date.now() - 1000);
    await post({ events: [existing] });
    const fresh = event('close', url('mixed-new'), 140, Date.now());
    const res = await post({ events: [existing, fresh] });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ accepted: 1, duplicates: 1, reversed: 0 });
    expect(await prisma.savingsEvent.count({ where: { id: fresh.id } })).toBe(1);
  });

  test('two users may submit the same event UUID without colliding', async () => {
    const shared = event('close', url('shared-id'), 90, Date.now());
    const r1 = await post({ events: [shared] }, token);
    const r2 = await post({ events: [shared] }, otherToken);
    expect(r1.status).toBe(201);
    expect(r1.body).toEqual({ accepted: 1, duplicates: 0, reversed: 0 });
    expect(r2.status).toBe(201);
    expect(r2.body).toEqual({ accepted: 1, duplicates: 0, reversed: 0 });
    expect(await prisma.savingsEvent.count({ where: { id: shared.id } })).toBe(2);
  });

  test('a reopen reverses the newest unreversed close for the same url', async () => {
    const t = Date.now();
    const older = event('close', url('rev'), 90, t - 2000);
    const newer = event('close', url('rev'), 90, t - 1000);
    await post({ events: [older, newer] });
    const res = await post({ events: [event('reopen', url('rev'), 0, t)] });
    expect(res.body).toEqual({ accepted: 1, duplicates: 0, reversed: 1 });
    const rows = await prisma.savingsEvent.findMany({
      where: { url: url('rev') },
      orderBy: { occurredAt: 'asc' },
      select: { id: true, reversed: true },
    });
    expect(rows.find((r) => r.id === newer.id)).toEqual({ id: newer.id, reversed: true });
    expect(rows.find((r) => r.id === older.id)).toEqual({ id: older.id, reversed: false });
  });

  test('a reopen with nothing to reverse is accepted and reverses nothing', async () => {
    const res = await post({ events: [event('reopen', url('lonely'), 0, Date.now())] });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ accepted: 1, duplicates: 0, reversed: 0 });
  });

  test('rejects a whole batch when one occurredAt is far in the future', async () => {
    const good = event('close', url('future-good'), 90, Date.now());
    const future = event('close', url('future-bad'), 90, Date.now() + 3 * 60 * 60 * 1000);
    const res = await post({ events: [good, future] });
    expect(res.status).toBe(400);
    expect(await prisma.savingsEvent.count({ where: { id: good.id } })).toBe(0);
  });

  test('rejects an unknown kind and an empty batch', async () => {
    expect(
      (
        await post({
          events: [{ ...event('close', url('k'), 1, Date.now()), kind: 'explode' }],
        })
      ).status,
    ).toBe(400);
    expect((await post({ events: [] })).status).toBe(400);
  });

  test('one user cannot reverse another user close for the same url', async () => {
    const mine = event('close', url('iso'), 90, Date.now() - 1000);
    await post({ events: [mine] });
    await post({ events: [event('reopen', url('iso'), 0, Date.now())] }, otherToken);
    const row = await prisma.savingsEvent.findFirst({ where: { id: mine.id } });
    expect(row?.reversed).toBe(false);
  });

  test('summary nets out reversed rows and zero-fills the requested days', async () => {
    const now = Date.now();
    await post({
      events: [
        event('close', url('sum-a'), 90, now - 2 * 86_400_000),
        event('suspend', url('sum-b'), 500, now - 86_400_000),
        event('reopen', url('sum-a'), 0, now),
      ],
    });
    const res = await request(app.getHttpServer())
      .get('/savings/summary?days=7&tzOffsetMinutes=0')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const body = res.body;
    expect(body.daily).toHaveLength(7);
    const dates = body.daily.map((d: { date: string }) => d.date);
    expect(dates.every((d: string, i: number) => i === 0 || dates[i - 1] <= d)).toBe(true);
    expect(body.daily[6].reversed).toBeGreaterThanOrEqual(1);
    const sumB = body.topDomains.find((d: { domain: string }) => d.domain.endsWith('sum-b.test'));
    expect(sumB).toEqual({ domain: `savings-${uid}.sum-b.test`, savedMb: 500, tabs: 1 });
    expect(body.topDomains.some((d: { domain: string }) => d.domain.endsWith('sum-a.test'))).toBe(
      false,
    );
    expect(body.firstEventAt).not.toBeNull();
    expect(body.last7Mb).toBeGreaterThanOrEqual(500);
  });

  test('summary rejects an out-of-range query', async () => {
    const res = await request(app.getHttpServer())
      .get('/savings/summary?days=1000')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });
});

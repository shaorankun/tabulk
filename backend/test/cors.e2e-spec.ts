import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/main.js';

describe('CORS (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('preflight OPTIONS from the extension origin returns the full set of CORS headers', async () => {
    const res = await request(app.getHttpServer())
      .options('/sessions')
      .set('Origin', 'chrome-extension://abcdefghijklmnop')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,content-type');

    expect(res.headers['access-control-allow-origin']).toBeDefined();
    expect(res.headers['access-control-allow-methods']).toContain('POST');
    const allowHeaders = String(res.headers['access-control-allow-headers']).toLowerCase();
    expect(allowHeaders).toContain('authorization');
  });

  it('a normal request returns access-control-allow-origin so the browser does not block it', async () => {
    const res = await request(app.getHttpServer())
      .get('/sessions')
      .set('Origin', 'chrome-extension://abcdefghijklmnop');

    expect(res.headers['access-control-allow-origin']).toBeDefined();
  });
});
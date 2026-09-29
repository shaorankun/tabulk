import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';

describe('Auth (e2e)', () => {
  let app: INestApplication;
  // unique suffix to avoid conflicts when run repeatedly against the same DB
  const uid = Date.now();

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('POST /auth/register', () => {
    it('201 + accessToken on successful registration', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: `reg_${uid}@test.com`, password: 'password123' })
        .expect(201);

      expect(res.body.accessToken).toBeDefined();
      expect(typeof res.body.accessToken).toBe('string');
    });

    it('409 when the email already exists', async () => {
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: `dup_${uid}@test.com`, password: 'password123' });

      return request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: `dup_${uid}@test.com`, password: 'password123' })
        .expect(409);
    });

    it('400 when the password is < 8 characters', () => {
      return request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: 'short@test.com', password: '123' })
        .expect(400);
    });

    it('400 when the email is invalid', () => {
      return request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: 'not-an-email', password: 'password123' })
        .expect(400);
    });
  });

  describe('POST /auth/login', () => {
    beforeAll(async () => {
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: `login_${uid}@test.com`, password: 'password123' });
    });

    it('200 + accessToken on correct login', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: `login_${uid}@test.com`, password: 'password123' })
        .expect(200);

      expect(res.body.accessToken).toBeDefined();
    });

    it('401 when the password is wrong', () => {
      return request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: `login_${uid}@test.com`, password: 'wrongpassword' })
        .expect(401);
    });

    it('401 when the email does not exist', () => {
      return request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'notexist@test.com', password: 'password123' })
        .expect(401);
    });
  });
});

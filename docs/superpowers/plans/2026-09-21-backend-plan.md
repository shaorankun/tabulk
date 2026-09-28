# Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a complete NestJS REST API for Tab Manager, covering Auth, CRUD, an async embed queue (BullMQ), vector search and a sync endpoint.

**Architecture:** Domain-based modules (auth, sessions, groups, tabs, ai-client, sync). Prisma ORM + pgvector. Async embed flow through BullMQ → Redis → AI service callback.

**Tech Stack:** NestJS, TypeScript, Prisma, PostgreSQL + pgvector, BullMQ, Redis, JWT (HS256), bcryptjs, @nestjs/swagger, Jest, supertest, k6

**Spec:** `docs/superpowers/specs/2026-09-21-tab-manager-design.md`

## Global Constraints

- Node.js ≥ 20, NestJS ≥ 10
- Prisma ≥ 5 (pgvector uses `Unsupported("vector(384)")`)
- All endpoints (except `/internal/*`) must have a JWT guard
- Every module reaches the DB only through PrismaService — no raw SQL except in migrations and vector search
- Commit each task on its own — never commit another task's files at the same time
- Conventional Commits: `feat:`, `test:`, `chore:`, `fix:`
- Never commit `.env` files (only `.env.example`)

## Review Focus

- **Ownership check:** GET /sessions/:id must return 403 if the session does not belong to the currently logged-in user
- **Lost BullMQ job:** If the AI service is down, the job must still be in the queue (not lost) — Redis persists
- **pgvector null:** A new tab whose embed has not finished → embedding = null → the search endpoint must skip null vectors
- **Sync overwrite:** POST /sessions/:id/sync deletes the old tabs before inserting the new ones → must use a transaction
- **JWT expired:** The guard must return a clear 401, not crash

---

## Task 1: Project Scaffold + Infra

**Files:**
- Create: `backend/` (NestJS project init)
- Modify: `docker-compose.yml` (add the Redis service)
- Create: `backend/.env.example`

**Interfaces:**
- Produces: a NestJS app running at `localhost:3000`, Redis at `localhost:6379`

- [ ] **Step 1: Init NestJS project**

```bash
cd backend
npx -y @nestjs/cli@latest new . --package-manager npm --skip-git
```

- [ ] **Step 2: Install dependencies**

```bash
cd backend
npm install @prisma/client @nestjs/jwt @nestjs/passport passport passport-jwt \
  bullmq ioredis @nestjs/bull @nestjs/swagger swagger-ui-express bcryptjs \
  class-validator class-transformer @nestjs/config @nestjs/axios axios

npm install -D prisma @types/passport-jwt @types/bcryptjs @types/jest \
  jest ts-jest @nestjs/testing supertest @types/supertest
```

- [ ] **Step 3: Add Redis to docker-compose.yml**

Add to `docker-compose.yml` after the `db:` block:

```yaml
  redis:
    image: redis:7-alpine
    restart: unless-stopped
    ports:
      - "6379:6379"
    volumes:
      - redis_data:/data
```

Add `redis_data:` to the `volumes:` section and add `redis` to the `depends_on` of the backend service.

- [ ] **Step 4: Create .env.example**

```
# backend/.env.example
DATABASE_URL="postgresql://tabmanager:tabmanager@localhost:5432/tabmanager"
REDIS_URL="redis://localhost:6379"
JWT_SECRET="change-me-in-production-min-32-chars"
JWT_EXPIRES_IN="7d"
AI_SERVICE_URL="http://localhost:8000"
PORT=3000
```

- [ ] **Step 5: Copy .env (do not commit)**

```bash
cp backend/.env.example backend/.env
```

- [ ] **Step 6: Check that the app starts**

```bash
cd backend && npm run start:dev
```

Expected: `Application is running on: http://[::1]:3000`

- [ ] **Step 7: Commit**

```bash
git add docker-compose.yml backend/ && git reset HEAD backend/.env
git commit -m "chore: scaffold NestJS backend + add Redis to docker-compose"
```

---

## Task 2: Prisma Schema + PrismaService

**Files:**
- Create: `backend/prisma/schema.prisma`
- Create: `backend/src/prisma/prisma.module.ts`
- Create: `backend/src/prisma/prisma.service.ts`

**Interfaces:**
- Produces: `PrismaService` injectable — `prisma.user`, `prisma.session`, `prisma.group`, `prisma.tab`

- [ ] **Step 1: Init Prisma**

```bash
cd backend && npx prisma init --datasource-provider postgresql
```

- [ ] **Step 2: Write schema.prisma**

```prisma
generator client {
  provider        = "prisma-client-js"
  previewFeatures = ["postgresqlExtensions"]
}

datasource db {
  provider   = "postgresql"
  url        = env("DATABASE_URL")
  extensions = [pgvector(map: "vector")]
}

model User {
  id        String    @id @default(cuid())
  email     String    @unique
  password  String
  sessions  Session[]
  createdAt DateTime  @default(now())
}

model Session {
  id        String   @id @default(cuid())
  name      String
  userId    String
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  groups    Group[]
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}

model Group {
  id        String   @id @default(cuid())
  name      String
  sessionId String
  session   Session  @relation(fields: [sessionId], references: [id], onDelete: Cascade)
  tabs      Tab[]
  createdAt DateTime @default(now())
}

model Tab {
  id        String                      @id @default(cuid())
  title     String
  url       String
  groupId   String
  group     Group                       @relation(fields: [groupId], references: [id], onDelete: Cascade)
  embedding Unsupported("vector(384)")?
  createdAt DateTime                    @default(now())
}
```

- [ ] **Step 3: Run the migration**

```bash
cd backend && npx prisma migrate dev --name init
```

- [ ] **Step 4: Add the HNSW index to the migration file**

Open the file that was just created at `prisma/migrations/*_init/migration.sql` and append to the end:

```sql
CREATE INDEX IF NOT EXISTS tabs_embedding_hnsw_idx
ON "Tab" USING hnsw (embedding vector_cosine_ops)
WITH (m = 16, ef_construction = 64);
```

Then:
```bash
npx prisma migrate deploy
```

- [ ] **Step 5: Create PrismaService**

```typescript
// backend/src/prisma/prisma.service.ts
import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  async onModuleInit() { await this.$connect(); }
}
```

```typescript
// backend/src/prisma/prisma.module.ts
import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

@Global()
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class PrismaModule {}
```

- [ ] **Step 6: AppModule setup**

```typescript
// backend/src/app.module.ts
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule],
})
export class AppModule {}
```

- [ ] **Step 7: Verify build**

```bash
cd backend && npx prisma generate && npm run build
```

Expected: no type errors.

- [ ] **Step 8: Commit**

```bash
git add backend/prisma/ backend/src/prisma/ backend/src/app.module.ts
git commit -m "feat: Prisma schema with pgvector + HNSW index, PrismaService"
```

---

## Task 3: Auth Module

**Files:**
- Create: `backend/src/auth/auth.module.ts`
- Create: `backend/src/auth/auth.controller.ts`
- Create: `backend/src/auth/auth.service.ts`
- Create: `backend/src/auth/dto/auth.dto.ts`
- Create: `backend/src/auth/strategies/jwt.strategy.ts`
- Create: `backend/src/auth/guards/jwt-auth.guard.ts`
- Create: `backend/src/auth/decorators/current-user.decorator.ts`
- Test: `backend/test/auth.e2e-spec.ts`

**Interfaces:**
- Consumes: `PrismaService`
- Produces:
  - `POST /auth/register` → `{ accessToken: string }`
  - `POST /auth/login` → `{ accessToken: string }`
  - `JwtAuthGuard` — exported for the other modules to use
  - `@CurrentUser()` decorator → `{ id: string, email: string }`

- [ ] **Step 1: Write the E2E test**

```typescript
// backend/test/auth.e2e-spec.ts
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';

describe('Auth (e2e)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    const ref = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = ref.createNestApplication();
    app.useGlobalPipes(new ValidationPipe());
    await app.init();
  });
  afterAll(() => app.close());

  it('POST /auth/register → 201 + accessToken', () =>
    request(app.getHttpServer())
      .post('/auth/register').send({ email: 'a@test.com', password: 'password123' })
      .expect(201).expect(r => expect(r.body.accessToken).toBeDefined()));

  it('POST /auth/login → 200 + accessToken', async () => {
    await request(app.getHttpServer()).post('/auth/register')
      .send({ email: 'b@test.com', password: 'password123' });
    return request(app.getHttpServer())
      .post('/auth/login').send({ email: 'b@test.com', password: 'password123' })
      .expect(200).expect(r => expect(r.body.accessToken).toBeDefined());
  });

  it('POST /auth/login sai password → 401', () =>
    request(app.getHttpServer())
      .post('/auth/login').send({ email: 'b@test.com', password: 'wrong' })
      .expect(401));
});
```

- [ ] **Step 2: Run the test, confirm it fails**

```bash
cd backend && npm run test:e2e -- --testPathPattern=auth
```

- [ ] **Step 3: Implement DTOs**

```typescript
// backend/src/auth/dto/auth.dto.ts
import { IsEmail, IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class RegisterDto {
  @ApiProperty() @IsEmail() email: string;
  @ApiProperty() @IsString() @MinLength(8) password: string;
}
export class LoginDto {
  @ApiProperty() @IsEmail() email: string;
  @ApiProperty() @IsString() password: string;
}
```

- [ ] **Step 4: JwtStrategy**

```typescript
// backend/src/auth/strategies/jwt.strategy.ts
import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService) {
    super({ jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(), secretOrKey: config.get('JWT_SECRET') });
  }
  validate(payload: { sub: string; email: string }) {
    return { id: payload.sub, email: payload.email };
  }
}
```

- [ ] **Step 5: Guard + Decorator**

```typescript
// backend/src/auth/guards/jwt-auth.guard.ts
import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {}
```

```typescript
// backend/src/auth/decorators/current-user.decorator.ts
import { createParamDecorator, ExecutionContext } from '@nestjs/common';
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  ctx.switchToHttp().getRequest().user);
```

- [ ] **Step 6: AuthService**

```typescript
// backend/src/auth/auth.service.ts
import { Injectable, ConflictException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import * as bcrypt from 'bcryptjs';

@Injectable()
export class AuthService {
  constructor(private prisma: PrismaService, private jwt: JwtService) {}

  async register(email: string, password: string) {
    const exists = await this.prisma.user.findUnique({ where: { email } });
    if (exists) throw new ConflictException('Email already registered');
    const hashed = await bcrypt.hash(password, 10);
    const user = await this.prisma.user.create({ data: { email, password: hashed } });
    return { accessToken: this.jwt.sign({ sub: user.id, email }) };
  }

  async login(email: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !(await bcrypt.compare(password, user.password)))
      throw new UnauthorizedException('Invalid credentials');
    return { accessToken: this.jwt.sign({ sub: user.id, email }) };
  }
}
```

- [ ] **Step 7: AuthController + AuthModule**

```typescript
// backend/src/auth/auth.controller.ts
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { RegisterDto, LoginDto } from './dto/auth.dto';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}
  @Post('register') register(@Body() dto: RegisterDto) { return this.auth.register(dto.email, dto.password); }
  @Post('login') @HttpCode(200) login(@Body() dto: LoginDto) { return this.auth.login(dto.email, dto.password); }
}
```

```typescript
// backend/src/auth/auth.module.ts
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

@Module({
  imports: [
    PassportModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (c: ConfigService) => ({ secret: c.get('JWT_SECRET'), signOptions: { expiresIn: c.get('JWT_EXPIRES_IN', '7d') } }),
      inject: [ConfigService],
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, JwtAuthGuard],
  exports: [JwtAuthGuard],
})
export class AuthModule {}
```

- [ ] **Step 8: Add the global ValidationPipe to main.ts**

```typescript
app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
```

- [ ] **Step 9: Run the test, confirm it passes**

```bash
cd backend && npm run test:e2e -- --testPathPattern=auth
```

Expected: 3 PASS.

- [ ] **Step 10: Commit**

```bash
git add backend/src/auth/ backend/src/main.ts backend/src/app.module.ts backend/test/auth.e2e-spec.ts
git commit -m "feat: auth module with register, login, JWT guard"
```

---

## Task 4: Sessions Module

**Files:**
- Create: `backend/src/sessions/sessions.module.ts`
- Create: `backend/src/sessions/sessions.controller.ts`
- Create: `backend/src/sessions/sessions.service.ts`
- Create: `backend/src/sessions/dto/session.dto.ts`
- Test: `backend/test/sessions.e2e-spec.ts`

**Interfaces:**
- Consumes: `PrismaService`, `JwtAuthGuard`, `@CurrentUser()`
- Produces: `SessionsService` (exported — used by GroupsModule, SyncModule, SearchModule)

- [ ] **Step 1: Write the E2E test**

```typescript
// backend/test/sessions.e2e-spec.ts
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';

describe('Sessions (e2e)', () => {
  let app: INestApplication;
  let token: string;
  let otherToken: string;

  beforeAll(async () => {
    const ref = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = ref.createNestApplication();
    app.useGlobalPipes(new ValidationPipe());
    await app.init();

    token = (await request(app.getHttpServer()).post('/auth/register')
      .send({ email: 'sess@test.com', password: 'password123' })).body.accessToken;
    otherToken = (await request(app.getHttpServer()).post('/auth/register')
      .send({ email: 'other@test.com', password: 'password123' })).body.accessToken;
  });
  afterAll(() => app.close());

  it('GET /sessions không có token → 401', () =>
    request(app.getHttpServer()).get('/sessions').expect(401));

  it('POST /sessions → 201 + session', () =>
    request(app.getHttpServer()).post('/sessions')
      .set('Authorization', `Bearer ${token}`).send({ name: 'Work' })
      .expect(201).expect(r => expect(r.body.id).toBeDefined()));

  it('GET /sessions/:id của user khác → 403', async () => {
    const sess = await request(app.getHttpServer()).post('/sessions')
      .set('Authorization', `Bearer ${token}`).send({ name: 'Private' });
    return request(app.getHttpServer()).get(`/sessions/${sess.body.id}`)
      .set('Authorization', `Bearer ${otherToken}`).expect(403);
  });
});
```

- [ ] **Step 2: Run the test, confirm it fails**

```bash
cd backend && npm run test:e2e -- --testPathPattern=sessions
```

- [ ] **Step 3: Implement SessionsService**

```typescript
// backend/src/sessions/sessions.service.ts
import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class SessionsService {
  constructor(private prisma: PrismaService) {}

  findAll(userId: string) {
    return this.prisma.session.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' } });
  }

  create(userId: string, name: string) {
    return this.prisma.session.create({ data: { name, userId } });
  }

  async findOne(id: string, userId: string) {
    const s = await this.prisma.session.findUnique({ where: { id }, include: { groups: { include: { tabs: true } } } });
    if (!s) throw new NotFoundException('Session not found');
    if (s.userId !== userId) throw new ForbiddenException();
    return s;
  }

  async remove(id: string, userId: string) {
    await this.findOne(id, userId);
    await this.prisma.session.delete({ where: { id } });
  }
}
```

- [ ] **Step 4: Implement SessionsController**

```typescript
// backend/src/sessions/sessions.controller.ts
import { Body, Controller, Delete, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { SessionsService } from './sessions.service';
import { IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

class CreateSessionDto {
  @ApiProperty() @IsString() @MinLength(1) name: string;
}

@ApiTags('sessions') @ApiBearerAuth() @UseGuards(JwtAuthGuard)
@Controller('sessions')
export class SessionsController {
  constructor(private sessions: SessionsService) {}
  @Get() findAll(@CurrentUser() u: { id: string }) { return this.sessions.findAll(u.id); }
  @Post() create(@CurrentUser() u: { id: string }, @Body() dto: CreateSessionDto) { return this.sessions.create(u.id, dto.name); }
  @Get(':id') findOne(@Param('id') id: string, @CurrentUser() u: { id: string }) { return this.sessions.findOne(id, u.id); }
  @Delete(':id') @HttpCode(204) remove(@Param('id') id: string, @CurrentUser() u: { id: string }) { return this.sessions.remove(id, u.id); }
}
```

- [ ] **Step 5: SessionsModule**

```typescript
// backend/src/sessions/sessions.module.ts
import { Module } from '@nestjs/common';
import { SessionsController } from './sessions.controller';
import { SessionsService } from './sessions.service';

@Module({ controllers: [SessionsController], providers: [SessionsService], exports: [SessionsService] })
export class SessionsModule {}
```

- [ ] **Step 6: Run the test, confirm it passes**

```bash
cd backend && npm run test:e2e -- --testPathPattern=sessions
```

Expected: 3 PASS.

- [ ] **Step 7: Commit**

```bash
git add backend/src/sessions/ backend/src/app.module.ts backend/test/sessions.e2e-spec.ts
git commit -m "feat: sessions module CRUD with ownership check"
```

---

## Task 5: Groups Module

**Files:**
- Create: `backend/src/groups/groups.module.ts`
- Create: `backend/src/groups/groups.controller.ts`
- Create: `backend/src/groups/groups.service.ts`
- Test: `backend/test/groups.e2e-spec.ts`

**Interfaces:**
- Consumes: `PrismaService`, `SessionsService`
- Produces: `GroupsService` (exported — used by TabsModule, SyncModule)

- [ ] **Step 1: Write the E2E test**

```typescript
// backend/test/groups.e2e-spec.ts
// Setup: register → create session → test groups CRUD
// Pattern identical to sessions.e2e-spec.ts — register a user, take a token, create a session first
describe('Groups (e2e)', () => {
  // test: POST /sessions/:id/groups → 201
  // test: PUT /groups/:id → 200
  // test: DELETE /groups/:id → 204
  // test: another user cannot create a group in someone else's session → 403
});
```

Test code details — the pattern is identical to Task 4, with the extra session setup before each test.

- [ ] **Step 2: Run the test, confirm it fails**

```bash
cd backend && npm run test:e2e -- --testPathPattern=groups
```

- [ ] **Step 3: Implement GroupsService**

```typescript
// backend/src/groups/groups.service.ts
import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SessionsService } from '../sessions/sessions.service';

@Injectable()
export class GroupsService {
  constructor(private prisma: PrismaService, private sessions: SessionsService) {}

  async create(sessionId: string, userId: string, name: string) {
    await this.sessions.findOne(sessionId, userId); // throws 403 if not owner
    return this.prisma.group.create({ data: { name, sessionId } });
  }

  async update(id: string, userId: string, name: string) {
    const g = await this.prisma.group.findUnique({ where: { id }, include: { session: true } });
    if (!g) throw new NotFoundException('Group not found');
    if (g.session.userId !== userId) throw new ForbiddenException();
    return this.prisma.group.update({ where: { id }, data: { name } });
  }

  async remove(id: string, userId: string) {
    const g = await this.prisma.group.findUnique({ where: { id }, include: { session: true } });
    if (!g) throw new NotFoundException('Group not found');
    if (g.session.userId !== userId) throw new ForbiddenException();
    await this.prisma.group.delete({ where: { id } });
  }
}
```

- [ ] **Step 4: GroupsController + GroupsModule**

Controller exposes: `POST /sessions/:sessionId/groups`, `PUT /groups/:id`, `DELETE /groups/:id`.
The module imports SessionsModule and exports GroupsService.

- [ ] **Step 5: Run the test, confirm it passes**

```bash
cd backend && npm run test:e2e -- --testPathPattern=groups
```

- [ ] **Step 6: Commit**

```bash
git add backend/src/groups/ backend/src/app.module.ts backend/test/groups.e2e-spec.ts
git commit -m "feat: groups module CRUD"
```

---

## Task 6: Tabs Module + BullMQ Producer

**Files:**
- Create: `backend/src/tabs/tabs.module.ts`
- Create: `backend/src/tabs/tabs.controller.ts`
- Create: `backend/src/tabs/tabs.service.ts`
- Test: `backend/test/tabs.e2e-spec.ts`

**Interfaces:**
- Consumes: `PrismaService`, `GroupsService`, BullMQ queue `embed-jobs`
- Produces:
  - `POST /groups/:groupId/tabs` → `Tab`
  - `DELETE /tabs/:id` → 204
  - Job pushed: `{ tabId: string, title: string, url: string }` into the `embed-jobs` queue

- [ ] **Step 1: Write the E2E test**

```typescript
// backend/test/tabs.e2e-spec.ts
// Setup: register → session → group → test tabs
it('POST /groups/:id/tabs → 201, embedding = null ban đầu', async () => {
  const res = await request(app.getHttpServer())
    .post(`/groups/${groupId}/tabs`)
    .set('Authorization', `Bearer ${token}`)
    .send({ title: 'YouTube', url: 'https://youtube.com' })
    .expect(201);
  expect(res.body.embedding).toBeNull();
});
```

- [ ] **Step 2: Run the test, confirm it fails**

- [ ] **Step 3: Implement TabsService**

```typescript
// backend/src/tabs/tabs.service.ts
import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class TabsService {
  constructor(
    private prisma: PrismaService,
    @InjectQueue('embed-jobs') private embedQueue: Queue,
  ) {}

  async create(groupId: string, userId: string, title: string, url: string) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId }, include: { session: true },
    });
    if (!group) throw new NotFoundException('Group not found');
    if (group.session.userId !== userId) throw new ForbiddenException();

    const tab = await this.prisma.tab.create({ data: { title, url, groupId } });
    await this.embedQueue.add('embed', { tabId: tab.id, title, url }); // fire and forget
    return tab;
  }

  async remove(id: string, userId: string) {
    const tab = await this.prisma.tab.findUnique({
      where: { id }, include: { group: { include: { session: true } } },
    });
    if (!tab) throw new NotFoundException('Tab not found');
    if (tab.group.session.userId !== userId) throw new ForbiddenException();
    await this.prisma.tab.delete({ where: { id } });
  }
}
```

- [ ] **Step 4: TabsModule with the BullMQ config**

```typescript
// backend/src/tabs/tabs.module.ts
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { TabsController } from './tabs.controller';
import { TabsService } from './tabs.service';

@Module({
  imports: [BullModule.registerQueue({ name: 'embed-jobs' })],
  controllers: [TabsController],
  providers: [TabsService],
  exports: [TabsService],
})
export class TabsModule {}
```

In AppModule, add BullModule.forRootAsync with REDIS_URL from the config.

- [ ] **Step 5: Redis must be running**

```bash
docker compose up redis -d
```

- [ ] **Step 6: Run the test, confirm it passes**

```bash
cd backend && npm run test:e2e -- --testPathPattern=tabs
```

- [ ] **Step 7: Commit**

```bash
git add backend/src/tabs/ backend/src/app.module.ts backend/test/tabs.e2e-spec.ts
git commit -m "feat: tabs module with BullMQ embed job producer"
```

---

## Task 7: AI Client — Callback Receiver

**Files:**
- Create: `backend/src/ai-client/ai-client.module.ts`
- Create: `backend/src/ai-client/ai-client.controller.ts`
- Create: `backend/src/ai-client/ai-client.service.ts`
- Test: `backend/test/ai-client.e2e-spec.ts`

**Interfaces:**
- Consumes: `PrismaService`
- Produces: `POST /internal/vectors/:tabId` body `{ vector: number[384] }` → 200

- [ ] **Step 1: Implement AiClientService**

```typescript
// backend/src/ai-client/ai-client.service.ts
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AiClientService {
  constructor(private prisma: PrismaService) {}

  async saveVector(tabId: string, vector: number[]) {
    const tab = await this.prisma.tab.findUnique({ where: { id: tabId } });
    if (!tab) throw new NotFoundException('Tab not found');

    const vectorStr = `[${vector.join(',')}]`;
    await this.prisma.$executeRaw`
      UPDATE "Tab" SET embedding = ${vectorStr}::vector WHERE id = ${tabId}
    `;
    return { ok: true };
  }
}
```

- [ ] **Step 2: AiClientController**

```typescript
// backend/src/ai-client/ai-client.controller.ts
import { Body, Controller, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsArray, IsNumber } from 'class-validator';
import { AiClientService } from './ai-client.service';

class VectorDto { @IsArray() @IsNumber({}, { each: true }) vector: number[]; }

@ApiTags('internal')
@Controller('internal')
export class AiClientController {
  constructor(private svc: AiClientService) {}
  @Post('vectors/:tabId')
  save(@Param('tabId') tabId: string, @Body() dto: VectorDto) {
    return this.svc.saveVector(tabId, dto.vector);
  }
}
```

- [ ] **Step 3: Test E2E**

```typescript
// backend/test/ai-client.e2e-spec.ts
it('POST /internal/vectors/:tabId → 200, embedding được lưu', async () => {
  // setup: create a real tab, get the tabId
  const vector = Array.from({ length: 384 }, () => Math.random());
  await request(app.getHttpServer())
    .post(`/internal/vectors/${tabId}`)
    .send({ vector })
    .expect(200)
    .expect(r => expect(r.body.ok).toBe(true));
  // verify: query the DB directly through PrismaService to confirm embedding != null
});
```

- [ ] **Step 4: Run the test, confirm it passes**

```bash
cd backend && npm run test:e2e -- --testPathPattern=ai-client
```

- [ ] **Step 5: Commit**

```bash
git add backend/src/ai-client/ backend/src/app.module.ts backend/test/ai-client.e2e-spec.ts
git commit -m "feat: ai-client callback receiver POST /internal/vectors/:tabId"
```

---

## Task 8: Sync Endpoint

**Files:**
- Create: `backend/src/sync/sync.module.ts`
- Create: `backend/src/sync/sync.controller.ts`
- Create: `backend/src/sync/sync.service.ts`
- Test: `backend/test/sync.e2e-spec.ts`

**Interfaces:**
- Consumes: `PrismaService`, `SessionsService`, BullMQ `embed-jobs`
- Produces: `POST /sessions/:id/sync` body `{ tabs: {title,url}[] }` → `{ synced: number }`

- [ ] **Step 1: Implement SyncService**

```typescript
// backend/src/sync/sync.service.ts
import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { PrismaService } from '../prisma/prisma.service';
import { SessionsService } from '../sessions/sessions.service';

@Injectable()
export class SyncService {
  constructor(
    private prisma: PrismaService,
    private sessions: SessionsService,
    @InjectQueue('embed-jobs') private queue: Queue,
  ) {}

  async syncTabs(sessionId: string, userId: string, tabs: { title: string; url: string }[]) {
    await this.sessions.findOne(sessionId, userId); // 403 if not owner

    // Inside the transaction: delete the old groups → create the new group → insert the tabs
    await this.prisma.$transaction(async (tx) => {
      await tx.group.deleteMany({ where: { sessionId } });
      const group = await tx.group.create({ data: { name: 'Synced', sessionId } });
      await tx.tab.createMany({ data: tabs.map(t => ({ ...t, groupId: group.id })) });
    });

    // After the transaction: fetch the new tabs, push the embed jobs
    const sess = await this.prisma.session.findUnique({
      where: { id: sessionId }, include: { groups: { include: { tabs: true } } },
    });
    const newTabs = sess!.groups.flatMap(g => g.tabs);
    await Promise.all(newTabs.map(t =>
      this.queue.add('embed', { tabId: t.id, title: t.title, url: t.url })
    ));

    return { synced: newTabs.length };
  }
}
```

- [ ] **Step 2: Test E2E**

```typescript
// backend/test/sync.e2e-spec.ts
it('POST /sessions/:id/sync → 200, { synced: 3 }, tabs cũ bị xóa', async () => {
  // create a session with 1 tab → sync 3 new tabs → verify the session only has 3 tabs
  const res = await request(app.getHttpServer())
    .post(`/sessions/${sessionId}/sync`)
    .set('Authorization', `Bearer ${token}`)
    .send({ tabs: [
      { title: 'GitHub', url: 'https://github.com' },
      { title: 'YouTube', url: 'https://youtube.com' },
      { title: 'MDN', url: 'https://developer.mozilla.org' },
    ]}).expect(200);
  expect(res.body.synced).toBe(3);
});
```

- [ ] **Step 3: Run the test, confirm it passes**

```bash
cd backend && npm run test:e2e -- --testPathPattern=sync
```

- [ ] **Step 4: Commit**

```bash
git add backend/src/sync/ backend/src/app.module.ts backend/test/sync.e2e-spec.ts
git commit -m "feat: sync endpoint POST /sessions/:id/sync with transaction"
```

---

## Task 9: Vector Search

**Files:**
- Create: `backend/src/search/search.module.ts`
- Create: `backend/src/search/search.controller.ts`
- Create: `backend/src/search/search.service.ts`
- Test: `backend/src/search/search.service.spec.ts` (unit, mock HTTP)

**Interfaces:**
- Consumes: `PrismaService`, `SessionsService`, `HttpService` (calls the AI service `POST /embed` synchronously)
- Produces: `GET /sessions/:id/search?q=text` → `{ id, title, url, distance }[]`

> The AI service needs an endpoint `POST /embed` body `{ text: string }` → `{ vector: number[384] }`. Implement it in the AI Service task.

- [ ] **Step 1: Implement SearchService**

```typescript
// backend/src/search/search.service.ts
import { Injectable } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { SessionsService } from '../sessions/sessions.service';

@Injectable()
export class SearchService {
  constructor(
    private prisma: PrismaService,
    private sessions: SessionsService,
    private http: HttpService,
    private config: ConfigService,
  ) {}

  async search(sessionId: string, userId: string, query: string) {
    await this.sessions.findOne(sessionId, userId);

    const aiUrl = this.config.get<string>('AI_SERVICE_URL');
    const { data } = await firstValueFrom(
      this.http.post<{ vector: number[] }>(`${aiUrl}/embed`, { text: query }),
    );
    const vectorStr = `[${data.vector.join(',')}]`;

    return this.prisma.$queryRaw<{ id: string; title: string; url: string; distance: number }[]>`
      SELECT t.id, t.title, t.url,
             (t.embedding <=> ${vectorStr}::vector) AS distance
      FROM "Tab" t
      JOIN "Group" g ON t."groupId" = g.id
      WHERE g."sessionId" = ${sessionId}
        AND t.embedding IS NOT NULL
      ORDER BY distance ASC
      LIMIT 10
    `;
  }
}
```

- [ ] **Step 2: Unit test with a mock (no running AI service needed)**

```typescript
// backend/src/search/search.service.spec.ts
import { Test } from '@nestjs/testing';
import { SearchService } from './search.service';
import { PrismaService } from '../prisma/prisma.service';
import { SessionsService } from '../sessions/sessions.service';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { of } from 'rxjs';

describe('SearchService', () => {
  let service: SearchService;
  const mockPrisma = { $queryRaw: jest.fn().mockResolvedValue([]) };
  const mockHttp = { post: jest.fn().mockReturnValue(of({ data: { vector: new Array(384).fill(0.1) } })) };

  beforeEach(async () => {
    const mod = await Test.createTestingModule({
      providers: [
        SearchService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: SessionsService, useValue: { findOne: jest.fn() } },
        { provide: HttpService, useValue: mockHttp },
        { provide: ConfigService, useValue: { get: jest.fn().mockReturnValue('http://ai:8000') } },
      ],
    }).compile();
    service = mod.get(SearchService);
  });

  it('gọi AI service embed rồi query pgvector', async () => {
    await service.search('sess-1', 'user-1', 'youtube music');
    expect(mockHttp.post).toHaveBeenCalledWith('http://ai:8000/embed', { text: 'youtube music' });
    expect(mockPrisma.$queryRaw).toHaveBeenCalled();
  });
});
```

- [ ] **Step 3: Run the unit test**

```bash
cd backend && npm run test -- --testPathPattern=search
```

Expected: 1 PASS.

- [ ] **Step 4: Commit**

```bash
git add backend/src/search/ backend/src/app.module.ts
git commit -m "feat: vector search GET /sessions/:id/search with pgvector cosine"
```

---

## Task 10: Swagger + Verification

- [ ] **Step 1: Setup Swagger trong main.ts**

```typescript
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';

const config = new DocumentBuilder()
  .setTitle('Tab Manager API')
  .setVersion('1.0')
  .addBearerAuth()
  .build();
SwaggerModule.setup('api', app, SwaggerModule.createDocument(app, config));
```

- [ ] **Step 2: Run the whole test suite**

```bash
cd backend && npm run test && npm run test:e2e
```

Expected: everything PASSES.

- [ ] **Step 3: Verify Swagger UI at http://localhost:3000/api**

Confirm that all the endpoints are displayed.

- [ ] **Step 4: Commit**

```bash
git add backend/src/main.ts
git commit -m "feat: Swagger OpenAPI docs at /api"
```

---

## Task 11: Load Test (k6) + pgvector Benchmark

- [ ] **Step 1: Write the k6 script**

```javascript
// backend/test/load/queue-throughput.js
import http from 'k6/http';
import { check, sleep } from 'k6';

const TOKEN = __ENV.TOKEN;
const GROUP_ID = __ENV.GROUP_ID;

export const options = {
  stages: [
    { duration: '10s', target: 100 },
    { duration: '30s', target: 1000 },
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<200'],
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  const res = http.post(
    `http://localhost:3000/groups/${GROUP_ID}/tabs`,
    JSON.stringify({ title: `Tab ${Date.now()}`, url: 'https://example.com' }),
    { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` } },
  );
  check(res, { 'status 201': r => r.status === 201 });
  sleep(0.01);
}
```

- [ ] **Step 2: Run the load test**

```bash
# You need a real TOKEN and GROUP_ID — take them from the Swagger UI or curl beforehand
TOKEN=<jwt> GROUP_ID=<id> k6 run backend/test/load/queue-throughput.js
```

- [ ] **Step 3: pgvector HNSW benchmark**

```sql
-- Step 1: drop the index
DROP INDEX tabs_embedding_hnsw_idx;
-- Step 2: EXPLAIN ANALYZE without the index (record the Execution Time)
EXPLAIN ANALYZE SELECT id, (embedding <=> '[0.1,...]'::vector) dist FROM "Tab" ORDER BY dist LIMIT 10;
-- Step 3: recreate the HNSW index
CREATE INDEX tabs_embedding_hnsw_idx ON "Tab" USING hnsw(embedding vector_cosine_ops);
-- Step 4: EXPLAIN ANALYZE with the index (record the Execution Time)
EXPLAIN ANALYZE SELECT id, (embedding <=> '[0.1,...]'::vector) dist FROM "Tab" ORDER BY dist LIMIT 10;
```

- [ ] **Step 4: Fill the results into docs/benchmarks.md**

- [ ] **Step 5: Commit**

```bash
git add backend/test/load/ docs/benchmarks.md
git commit -m "test: k6 load test + pgvector HNSW benchmark results"
```

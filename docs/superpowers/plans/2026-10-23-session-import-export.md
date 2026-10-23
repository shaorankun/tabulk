# Session import / export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Export one session to a JSON file and import it back as a new session, keeping group/tab order and the client-side keep state.

**Architecture:** Two backend endpoints own the structural work (`GET /sessions/:id/export` reads, `POST /sessions/import` validates and writes one transaction). The extension's service worker adds/reads the client-side `keep`/`closedSince` state, and the manager only downloads/uploads the file. No Prisma migration, no new dependency.

**Tech Stack:** NestJS 12 + Prisma/Postgres backend; React + MV3 service worker extension; vitest (backend), jest + Playwright (extension).

**Spec:** `docs/superpowers/specs/2026-10-23-session-import-export-design.md`

## Global Constraints

- All code, comments, test names and docs are English; user-facing strings live in `extension/src/shared/i18n/messages.ts` (`en` and `vi` both).
- The backend <-> extension contract changes on both sides in the same plan: `EXPORT_SESSION`/`IMPORT_SESSION` and the two endpoints (spec IE2, IE8).
- No new npm dependency, no Prisma migration.
- File format: `format: 'tabulk-session'`, `version: 1`, nested groups, no database ids (IE1).
- Limits: 10 MB request body, 20,000 tabs (IE7). Import is always a new session, name collision gets ` (2)` (IE3).
- Import resets `lastAccessedAt`/`accessCount` and writes `createdAt = base + index` per group (IE4).
- Backend commands: `npx vitest run`, `npx vitest run --config vitest.config.e2e.ts`, `npm run lint`, `npx tsc --noEmit`.
- Extension commands: `npx jest`, `npx tsc --noEmit`, `npm run build`, `npx playwright test`.
- Guard, from the repo root: `node scripts/check-english.mjs` and `node scripts/check-english.test.mjs`.
- Rebuild the backend container (`docker compose build backend; docker compose up -d backend`) before any Playwright run that exercises new backend code.
- Write files with the editor tool; PowerShell `Set-Content -Encoding UTF8` adds a BOM and breaks ts-jest/vitest.

## Review Focus

Each line is pinned by the task named in brackets.

1. A hand-edited file whose session holds the same url twice must import both rows (no dedupe) [Task 3 e2e].
2. A captured session may hold `chrome://extensions` rows; export must round-trip them instead of rejecting a non-http scheme [Task 2 unit, Task 3 e2e].
3. Importing the same file twice must yield `Work`, `Work (2)`, `Work (3)` - no unique violation, no silent overwrite [Task 3 unit + e2e].
4. A real session export is bigger than Nest's 100 KB default body limit; a ~200 KB import must succeed [Task 3 e2e].
5. An empty group and a session with zero tabs must survive export -> import unchanged [Task 1 unit, Task 3 e2e].

---

### Task 1: Backend export endpoint

**Files:**
- Create: `backend/src/sessions/session-export.ts`
- Modify: `backend/src/sessions/sessions.service.ts` (add `exportOne` after `findOne`)
- Modify: `backend/src/sessions/sessions.controller.ts`
- Test: `backend/src/sessions/sessions.service.spec.ts` (new `describe`), `backend/test/sessions.e2e-spec.ts`

**Interfaces:**
- Produces: `EXPORT_FORMAT`, `EXPORT_VERSION`, `MAX_IMPORT_TABS`, `MAX_IMPORT_BYTES`, types `ExportedTab`, `ExportedGroup`, `SessionExportDoc`, and `SessionsService.exportOne(id: string, userId: string): Promise<SessionExportDoc>`.

- [ ] **Step 1: Add the shared format module**

```ts
// backend/src/sessions/session-export.ts
export const EXPORT_FORMAT = 'tabulk-session';
export const EXPORT_VERSION = 1;
export const MAX_IMPORT_TABS = 20_000;
/** The HTTP body limit main.ts applies; 413 is what the client sees above it (IE7). */
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

export interface ExportedTab {
  url: string;
  title: string;
  favIconUrl: string | null;
}

export interface ExportedGroup {
  name: string;
  tabs: ExportedTab[];
}

export interface SessionExportDoc {
  format: string;
  version: number;
  exportedAt: string;
  session: { name: string };
  groups: ExportedGroup[];
  keep?: string[];
  closedSince?: Record<string, number>;
}
```

- [ ] **Step 2: Write the failing unit tests**

Add to `backend/src/sessions/sessions.service.spec.ts` (its own `describe`, own mock - the file already has a `describe('SessionsService.remove')` with a `prisma`/`tx` fixture, so use a fresh one):

```ts
describe('SessionsService.exportOne', () => {
  const prisma = { session: { findUnique: vi.fn() } };
  let service: SessionsService;

  beforeEach(async () => {
    vi.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        SessionsService,
        { provide: PrismaService, useValue: prisma },
        { provide: OperationsService, useValue: { log: vi.fn() } },
      ],
    }).compile();
    service = moduleRef.get(SessionsService);
  });

  const row = (groups: unknown[]) => ({
    id: 's1', name: 'Work', userId: 'u1',
    createdAt: new Date('2026-10-01T00:00:00.000Z'),
    groups,
  });

  it('writes the document in the order the read returns, without ids', async () => {
    prisma.session.findUnique.mockResolvedValue(row([
      { id: 'g1', name: 'Alpha', tabs: [
        { id: 't1', url: 'https://a.com/1', title: 'A1', favIconUrl: null },
        { id: 't2', url: 'https://a.com/2', title: 'A2', favIconUrl: 'https://a.com/f.ico' },
      ] },
      { id: 'g2', name: 'Empty', tabs: [] },
    ]));

    const doc = await service.exportOne('s1', 'u1');

    expect(doc.format).toBe('tabulk-session');
    expect(doc.version).toBe(1);
    expect(doc.session).toEqual({ name: 'Work' });
    expect(doc.groups).toEqual([
      { name: 'Alpha', tabs: [
        { url: 'https://a.com/1', title: 'A1', favIconUrl: null },
        { url: 'https://a.com/2', title: 'A2', favIconUrl: 'https://a.com/f.ico' },
      ] },
      { name: 'Empty', tabs: [] },
    ]);
    expect(JSON.stringify(doc)).not.toContain('"id"');
    expect(prisma.session.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 's1' },
      include: { groups: expect.objectContaining({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }) },
    }));
  });

  it('404s a missing session and 403s someone else\'s', async () => {
    prisma.session.findUnique.mockResolvedValueOnce(null);
    await expect(service.exportOne('s1', 'u1')).rejects.toBeInstanceOf(NotFoundException);

    prisma.session.findUnique.mockResolvedValueOnce({ ...row([]), userId: 'u2' });
    await expect(service.exportOne('s1', 'u1')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `npx vitest run src/sessions/sessions.service.spec.ts`
Expected: FAIL - `service.exportOne is not a function`.

- [ ] **Step 4: Implement `exportOne` and the route**

```ts
// sessions.service.ts - after findOne
async exportOne(id: string, userId: string): Promise<SessionExportDoc> {
  const session = await this.prisma.session.findUnique({
    where: { id },
    include: {
      groups: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: { tabs: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] } },
      },
    },
  });
  if (!session) throw new NotFoundException('Session not found');
  if (session.userId !== userId) throw new ForbiddenException();
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    session: { name: session.name },
    groups: session.groups.map((g) => ({
      name: g.name,
      tabs: g.tabs.map((t) => ({ url: t.url, title: t.title, favIconUrl: t.favIconUrl })),
    })),
  };
}
```

```ts
// sessions.controller.ts - add above findOne
@Get(':id/export')
@ApiOperation({ summary: 'Export one session as a JSON document' })
exportOne(@Param('id') id: string, @CurrentUser() user: { id: string }) {
  return this.sessions.exportOne(id, user.id);
}
```

- [ ] **Step 5: Run the unit test green**

Run: `npx vitest run src/sessions/sessions.service.spec.ts`
Expected: PASS.

- [ ] **Step 6: Add the e2e test**

In `backend/test/sessions.e2e-spec.ts`, add a `describe('GET /sessions/:id/export')`:

```ts
it('200 + groups and tabs in stored order, no ids', async () => {
  const created = await request(app.getHttpServer())
    .post('/sessions').set('Authorization', `Bearer ${token}`).send({ name: 'Exported' });
  const sid = created.body.id;
  const titles = ['one', 'two', 'three'];
  await request(app.getHttpServer())
    .post(`/sessions/${sid}/sync`)
    .set('Authorization', `Bearer ${token}`)
    .send({ tabs: titles.map((title, i) => ({
      title, url: `https://example.com/exp-${i}`, groupTitle: i === 2 ? 'Second' : 'First',
    })) })
    .expect(200);

  const res = await request(app.getHttpServer())
    .get(`/sessions/${sid}/export`).set('Authorization', `Bearer ${token}`).expect(200);

  expect(res.body.format).toBe('tabulk-session');
  expect(res.body.session).toEqual({ name: 'Exported' });
  expect(res.body.groups.map((g: any) => g.name)).toEqual(['First', 'Second']);
  expect(res.body.groups[0].tabs.map((t: any) => t.title)).toEqual(['one', 'two']);
  expect(res.body.groups[1].tabs.map((t: any) => t.title)).toEqual(['three']);
  expect(JSON.stringify(res.body)).not.toContain('"groupId"');
});

it('403s another user\'s session', async () => {
  const created = await request(app.getHttpServer())
    .post('/sessions').set('Authorization', `Bearer ${token}`).send({ name: 'Mine only' });
  await request(app.getHttpServer())
    .get(`/sessions/${created.body.id}/export`)
    .set('Authorization', `Bearer ${otherToken}`).expect(403);
});
```

- [ ] **Step 7: Run backend unit + e2e**

Run: `npx vitest run; npx vitest run --config vitest.config.e2e.ts; npx tsc --noEmit`
Expected: all green, tsc 0. The e2e needs the compose DB up (`docker compose up -d db`).

- [ ] **Step 8: Commit**

```bash
git add backend/src/sessions/session-export.ts backend/src/sessions/sessions.service.ts backend/src/sessions/sessions.controller.ts backend/src/sessions/sessions.service.spec.ts backend/test/sessions.e2e-spec.ts
git commit -m "feat(backend): export one session as a JSON document (IE1, IE10)"
```

---

### Task 2: Import document validation (pure)

**Files:**
- Modify: `backend/src/sessions/session-export.ts`
- Test: `backend/src/sessions/session-export.spec.ts` (new)

**Interfaces:**
- Consumes: `SessionExportDoc` and the constants from Task 1.
- Produces: `InvalidExportError { path: string }`, `ExportTooLargeError { count, max }`, `parseSessionExport(input: unknown): SessionExportDoc`.

- [ ] **Step 1: Write the failing tests**

```ts
// backend/src/sessions/session-export.spec.ts
import { describe, it, expect } from 'vitest';
import {
  InvalidExportError,
  ExportTooLargeError,
  MAX_IMPORT_TABS,
  parseSessionExport,
} from './session-export.js';

const base = () => ({
  format: 'tabulk-session',
  version: 1,
  exportedAt: '2026-10-23T00:00:00.000Z',
  session: { name: 'Work' },
  groups: [{ name: 'Alpha', tabs: [{ url: 'https://a.com/1', title: 'A1' }] }],
});

const pathOf = (input: unknown): string => {
  try { parseSessionExport(input); } catch (e) { return (e as InvalidExportError).path; }
  throw new Error('expected a rejection');
};

describe('parseSessionExport', () => {
  it('normalises a valid document and defaults the optional tab fields', () => {
    const doc = parseSessionExport({
      ...base(),
      groups: [{ name: '  Alpha  ', tabs: [{ url: 'https://a.com/1' }, { url: 'chrome://extensions', title: '  ' }] }],
    });
    expect(doc.groups).toEqual([
      { name: 'Alpha', tabs: [
        { url: 'https://a.com/1', title: 'https://a.com/1', favIconUrl: null },
        { url: 'chrome://extensions', title: 'chrome://extensions', favIconUrl: null },
      ] },
    ]);
    expect(doc.keep).toBeUndefined();
  });

  it('rejects bad shape, naming the offending path', () => {
    expect(pathOf(null)).toBe('document');
    expect(pathOf({ ...base(), format: 'other' })).toBe('format');
    expect(pathOf({ ...base(), version: 2 })).toBe('version');
    expect(pathOf({ ...base(), session: { name: '   ' } })).toBe('session.name');
    expect(pathOf({ ...base(), groups: 'nope' })).toBe('groups');
    expect(pathOf({ ...base(), groups: [{ name: '', tabs: [] }] })).toBe('groups[0].name');
    expect(pathOf({ ...base(), groups: [{ name: 'g', tabs: [{ url: 'nope' }] }] })).toBe('groups[0].tabs[0].url');
    expect(pathOf({ ...base(), groups: [{ name: 'g', tabs: [{}] }] })).toBe('groups[0].tabs[0].url');
  });

  it('rejects more tabs than the cap', () => {
    const tabs = Array.from({ length: MAX_IMPORT_TABS + 1 }, (_, i) => ({ url: `https://a.com/${i}` }));
    expect(() => parseSessionExport({ ...base(), groups: [{ name: 'g', tabs }] }))
      .toThrow(ExportTooLargeError);
  });

  it('records the tab count it validated', () => {
    expect(parseSessionExport(base()).groups[0].tabs).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run src/sessions/session-export.spec.ts`
Expected: FAIL - `parseSessionExport` is not exported.

- [ ] **Step 3: Implement the parser**

```ts
// appended to backend/src/sessions/session-export.ts
export class InvalidExportError extends Error {
  constructor(readonly path: string) { super(path); this.name = 'InvalidExportError'; }
}

export class ExportTooLargeError extends Error {
  constructor(readonly count: number, readonly max: number) {
    super(`export-too-large: ${count} > ${max}`);
    this.name = 'ExportTooLargeError';
  }
}

const asRecord = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : null;

const isParsableUrl = (value: string): boolean => {
  try { new URL(value); return true; } catch { return false; }
};

/**
 * Validates an import document and normalises the optional tab fields. Every rejection names the
 * path it failed on because the file is meant to be hand-edited (IE7).
 */
export function parseSessionExport(input: unknown): SessionExportDoc {
  const doc = asRecord(input);
  if (!doc) throw new InvalidExportError('document');
  if (doc.format !== EXPORT_FORMAT) throw new InvalidExportError('format');
  if (doc.version !== EXPORT_VERSION) throw new InvalidExportError('version');

  const session = asRecord(doc.session);
  const name = typeof session?.name === 'string' ? session.name.trim() : '';
  if (!name || name.length > 120) throw new InvalidExportError('session.name');

  if (!Array.isArray(doc.groups)) throw new InvalidExportError('groups');
  let count = 0;
  const groups = doc.groups.map((rawGroup, gi): ExportedGroup => {
    const groupPath = `groups[${gi}]`;
    const group = asRecord(rawGroup);
    if (!group) throw new InvalidExportError(groupPath);
    const groupName = typeof group.name === 'string' ? group.name.trim() : '';
    if (!groupName || groupName.length > 200) throw new InvalidExportError(`${groupPath}.name`);
    if (!Array.isArray(group.tabs)) throw new InvalidExportError(`${groupPath}.tabs`);
    const tabs = group.tabs.map((rawTab, ti): ExportedTab => {
      const tabPath = `${groupPath}.tabs[${ti}]`;
      const tab = asRecord(rawTab);
      if (!tab) throw new InvalidExportError(tabPath);
      if (typeof tab.url !== 'string' || !isParsableUrl(tab.url)) {
        throw new InvalidExportError(`${tabPath}.url`);
      }
      const title = typeof tab.title === 'string' && tab.title.trim() ? tab.title.trim() : tab.url;
      const favIconUrl =
        typeof tab.favIconUrl === 'string' && tab.favIconUrl ? tab.favIconUrl : null;
      count += 1;
      return { url: tab.url, title, favIconUrl };
    });
    return { name: groupName, tabs };
  });

  if (count > MAX_IMPORT_TABS) throw new ExportTooLargeError(count, MAX_IMPORT_TABS);

  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: typeof doc.exportedAt === 'string' ? doc.exportedAt : new Date().toISOString(),
    session: { name },
    groups,
  };
}
```

- [ ] **Step 4: Run the test green**

Run: `npx vitest run src/sessions/session-export.spec.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add backend/src/sessions/session-export.ts backend/src/sessions/session-export.spec.ts
git commit -m "feat(backend): validate an import document by path (IE7)"
```

---

### Task 3: Import endpoint

**Files:**
- Modify: `backend/src/sessions/sessions.service.ts`
- Modify: `backend/src/sessions/sessions.controller.ts`
- Modify: `backend/src/sessions/sessions.module.ts`
- Modify: `backend/src/main.ts`
- Test: `backend/src/sessions/sessions.service.spec.ts`, `backend/test/sessions.e2e-spec.ts`

**Interfaces:**
- Consumes: `parseSessionExport`, `InvalidExportError`, `ExportTooLargeError` (Task 2).
- Produces: `SessionsService.importOne(userId: string, input: unknown): Promise<{ id: string; name: string; groupCount: number; tabCount: number }>`.

- [ ] **Step 1: Write the failing unit tests**

```ts
describe('SessionsService.importOne', () => {
  const prisma = {
    session: { findMany: vi.fn() },
    $transaction: vi.fn(),
  };
  const embedQueue = { addBulk: vi.fn().mockResolvedValue([]) };
  const tx = {
    session: { findMany: vi.fn(), create: vi.fn() },
    group: { create: vi.fn() },
    tab: { create: vi.fn() },
  };
  let service: SessionsService;

  const doc = () => ({
    format: 'tabulk-session', version: 1, exportedAt: '2026-10-23T00:00:00.000Z',
    session: { name: 'Work' },
    groups: [
      { name: 'Alpha', tabs: [{ url: 'https://a.com/1', title: 'A1' }, { url: 'https://a.com/1', title: 'A1 dup' }] },
      { name: 'Beta', tabs: [] },
    ],
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    prisma.$transaction.mockImplementation(async (cb: any) => cb(tx));
    tx.session.findMany.mockResolvedValue([]);
    tx.session.create.mockResolvedValue({ id: 'new1', name: 'Work' });
    tx.group.create.mockImplementation(async ({ data }: any) => ({ id: `g-${data.name}`, ...data }));
    tx.tab.create.mockImplementation(async ({ data }: any) => ({ id: `t-${data.url}-${data.position}`, ...data }));
    const moduleRef = await Test.createTestingModule({
      providers: [
        SessionsService,
        { provide: PrismaService, useValue: prisma },
        { provide: OperationsService, useValue: { log: vi.fn() } },
        { provide: getQueueToken('embed-jobs'), useValue: embedQueue },
      ],
    }).compile();
    service = moduleRef.get(SessionsService);
  });

  it('creates the session, groups and tabs inside one transaction, in file order', async () => {
    const result = await service.importOne('u1', doc());

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ id: 'new1', name: 'Work', groupCount: 2, tabCount: 2 });
    expect(tx.group.create.mock.calls.map((c: any) => c[0].data.name)).toEqual(['Alpha', 'Beta']);
    expect(tx.group.create.mock.calls.map((c: any) => c[0].data.createdAt.getTime())).toEqual([
      expect.any(Number), expect.any(Number),
    ]);
    const first = tx.group.create.mock.calls[0][0].data.createdAt.getTime();
    expect(tx.group.create.mock.calls[1][0].data.createdAt.getTime()).toBe(first + 1);
    expect(tx.tab.create.mock.calls.map((c: any) => c[0].data.position)).toEqual([0, 1]);
    expect(tx.tab.create.mock.calls[0][0].data).toMatchObject({ accessCount: 0, lastAccessedAt: expect.any(Date) });
    expect(embedQueue.addBulk).toHaveBeenCalledWith([
      { name: 'embed', data: { tabId: 't-https://a.com/1-0', title: 'A1', url: 'https://a.com/1' } },
      { name: 'embed', data: { tabId: 't-https://a.com/1-1', title: 'A1 dup', url: 'https://a.com/1' } },
    ]);
  });

  it('suffixes a name that is already taken, inside the transaction', async () => {
    tx.session.findMany.mockResolvedValue([{ name: 'Work' }, { name: 'Work (2)' }]);
    await service.importOne('u1', doc());
    expect(tx.session.create).toHaveBeenCalledWith({ data: { name: 'Work (3)', userId: 'u1', createdAt: expect.any(Date) } });
  });

  it('maps the two document failures to their stable codes and writes nothing', async () => {
    await expect(service.importOne('u1', { format: 'nope' }))
      .rejects.toMatchObject({ message: 'invalid-export: format' });
    const tabs = Array.from({ length: 20_001 }, () => ({ url: 'https://a.com' }));
    await expect(service.importOne('u1', { ...doc(), groups: [{ name: 'g', tabs }] }))
      .rejects.toMatchObject({ message: 'export-too-large' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run src/sessions/sessions.service.spec.ts`
Expected: FAIL - `service.importOne is not a function`.

- [ ] **Step 3: Implement `importOne` and wire the endpoint**

```ts
// sessions.service.ts - constructor gains the queue
constructor(
  private readonly prisma: PrismaService,
  private readonly operations: OperationsService,
  @InjectQueue('embed-jobs') private readonly embedQueue: Queue,
) {}
```

```ts
// sessions.service.ts - after exportOne
async importOne(userId: string, input: unknown) {
  let doc: SessionExportDoc;
  try {
    doc = parseSessionExport(input);
  } catch (e) {
    if (e instanceof ExportTooLargeError) throw new BadRequestException('export-too-large');
    const path = e instanceof InvalidExportError ? e.path : 'document';
    throw new BadRequestException(`invalid-export: ${path}`);
  }

  const created = await this.prisma.$transaction(async (tx) => {
    const name = await this.uniqueName(tx, userId, doc.session.name);
    const base = Date.now();
    const session = await tx.session.create({
      data: { name, userId, createdAt: new Date(base) },
    });
    const jobs: { name: string; data: { tabId: string; title: string; url: string } }[] = [];
    let tabCount = 0;
    for (const [gi, group] of doc.groups.entries()) {
      const row = await tx.group.create({
        data: { name: group.name, sessionId: session.id, createdAt: new Date(base + gi) },
      });
      for (const [ti, tab] of group.tabs.entries()) {
        const createdTab = await tx.tab.create({
          data: {
            title: tab.title,
            url: tab.url,
            favIconUrl: tab.favIconUrl,
            groupId: row.id,
            position: ti,
            lastAccessedAt: new Date(base),
            accessCount: 0,
          },
        });
        jobs.push({ name: 'embed', data: { tabId: createdTab.id, title: tab.title, url: tab.url } });
        tabCount += 1;
      }
    }
    return { session, jobs, tabCount, groupCount: doc.groups.length };
  });

  if (created.jobs.length) await this.embedQueue.addBulk(created.jobs);
  return {
    id: created.session.id,
    name: created.session.name,
    groupCount: created.groupCount,
    tabCount: created.tabCount,
  };
}

/** `Work`, then `Work (2)`, `Work (3)` - the suffix a user would type (IE3). */
private async uniqueName(
  tx: Prisma.TransactionClient,
  userId: string,
  base: string,
): Promise<string> {
  const rows = await tx.session.findMany({
    where: { userId, name: { startsWith: base } },
    select: { name: true },
  });
  const taken = new Set(rows.map((r) => r.name));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} (${n})`)) n += 1;
  return `${base} (${n})`;
}
```

Required imports: `BadRequestException` from `@nestjs/common`; `InjectQueue` from
`@nestjs/bull`; `Queue` from `bullmq`; `Prisma` from `@prisma/client` (type the `uniqueName`
parameter as `Prisma.TransactionClient`); `{ parseSessionExport, InvalidExportError,
ExportTooLargeError, type SessionExportDoc }` from `./session-export.js`. The unit test needs
`getQueueToken` from `@nestjs/bull`. The repo uses the legacy @nestjs/bull wrapper
(the app module registers with BullModule.forRootAsync from @nestjs/bull), not @nestjs/bullmq.

```ts
// sessions.module.ts
import { BullModule } from '@nestjs/bull';
// ...
imports: [BullModule.registerQueue({ name: 'embed-jobs' }), OperationsModule],
```

```ts
// sessions.controller.ts
@Post('import')
@ApiOperation({ summary: 'Create a session from an exported document' })
importOne(@CurrentUser() user: { id: string }, @Body() body: unknown) {
  return this.sessions.importOne(user.id, body);
}
```

```ts
// main.ts - inside configureApp, before the validation pipe
// A real session export is well over Express's 100 KB default, so the import route would 413
// on files the export endpoint itself produced (IE7).
(app as NestExpressApplication).useBodyParser('json', { limit: '10mb' });
```

Import `NestExpressApplication` from `@nestjs/platform-express` in `main.ts`.

- [ ] **Step 4: Point the sessions e2e app at the shipped configuration**

In `backend/test/sessions.e2e-spec.ts`, replace the manual pipe with the real config so the body
limit is under test:

```ts
import { configureApp } from '../src/main.js';
// ...
app = moduleRef.createNestApplication();
configureApp(app); // body limit + validation, exactly what main.ts ships
await app.init();
```

- [ ] **Step 5: Add the e2e tests**

```ts
describe('POST /sessions/import', () => {
  it('round-trips an export: order, duplicate url, empty group, chrome:// row', async () => {
    const source = await request(app.getHttpServer())
      .post('/sessions').set('Authorization', `Bearer ${token}`).send({ name: 'Round trip' });
    const sid = source.body.id;

    const doc = {
      format: 'tabulk-session', version: 1, exportedAt: new Date().toISOString(),
      session: { name: 'Round trip' },
      groups: [
        { name: 'Beta', tabs: [{ url: 'https://example.com/rt-1', title: 'one' }] },
        { name: 'Empty', tabs: [] },
        { name: 'Alpha', tabs: [
          { url: 'https://example.com/rt-2', title: 'two' },
          { url: 'https://example.com/rt-2', title: 'two again' },
          { url: 'chrome://extensions', title: 'Extensions' },
        ] },
      ],
    };

    const res = await request(app.getHttpServer())
      .post('/sessions/import').set('Authorization', `Bearer ${token}`).send(doc).expect(201);
    expect(res.body).toMatchObject({ name: 'Round trip (2)', groupCount: 3, tabCount: 4 });

    const imported = await request(app.getHttpServer())
      .get(`/sessions/${res.body.id}`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(imported.body.groups.map((g: any) => g.name)).toEqual(['Beta', 'Empty', 'Alpha']);
    expect(imported.body.groups[2].tabs.map((t: any) => t.title)).toEqual(['two', 'two again', 'Extensions']);
    expect(imported.body.groups[2].tabs.map((t: any) => t.position)).toEqual([0, 1, 2]);
    expect(imported.body.groups[2].tabs[0].lastAccessedAt).toBeTruthy();
    expect(imported.body.groups[2].tabs[0].accessCount).toBe(0);
    expect(sid).not.toBe(res.body.id);
  });

  it('suffixes the name on every repeat of the same file', async () => {
    const doc = {
      format: 'tabulk-session', version: 1, session: { name: 'Repeated' },
      groups: [{ name: 'G', tabs: [{ url: 'https://example.com/rep', title: 'r' }] }],
    };
    const a = await request(app.getHttpServer()).post('/sessions/import')
      .set('Authorization', `Bearer ${token}`).send(doc).expect(201);
    const b = await request(app.getHttpServer()).post('/sessions/import')
      .set('Authorization', `Bearer ${token}`).send(doc).expect(201);
    expect([a.body.name, b.body.name]).toEqual(['Repeated', 'Repeated (2)']);
  });

  it('400 invalid-export names the offending path and creates nothing', async () => {
    const before = await request(app.getHttpServer())
      .get('/sessions').set('Authorization', `Bearer ${token}`);
    const res = await request(app.getHttpServer()).post('/sessions/import')
      .set('Authorization', `Bearer ${token}`)
      .send({ format: 'tabulk-session', version: 1, session: { name: 'X' },
        groups: [{ name: 'G', tabs: [{ url: 'not a url' }] }] })
      .expect(400);
    expect(res.body.message).toContain('groups[0].tabs[0].url');
    const after = await request(app.getHttpServer())
      .get('/sessions').set('Authorization', `Bearer ${token}`);
    expect(after.body.length).toBe(before.body.length);
  });

  it('accepts a document well over the 100 KB default body limit', async () => {
    const extra = 'x'.repeat(200 * 1024);
    const doc = {
      format: 'tabulk-session', version: 1, session: { name: 'Big' },
      groups: [{ name: 'G', tabs: [{ url: 'https://example.com/big', title: extra }] }],
    };
    await request(app.getHttpServer()).post('/sessions/import')
      .set('Authorization', `Bearer ${token}`).send(doc).expect(201);
  });
});
```

- [ ] **Step 6: Run the suites**

Run: `npx vitest run; npx vitest run --config vitest.config.e2e.ts; npm run lint; npx tsc --noEmit`
Expected: green, lint 0, tsc 0.

- [ ] **Step 7: Commit**

```bash
git add backend/src/sessions backend/src/main.ts backend/test/sessions.e2e-spec.ts
git commit -m "feat(backend): import a session document in one transaction (IE3-IE7)"
```

---

### Task 4: Extension export pipeline

**Files:**
- Create: `extension/src/shared/exportFile.ts`
- Modify: `extension/src/shared/protocol.ts`, `extension/src/shared/apiClient.ts`,
  `extension/src/shared/i18n/errors.ts`, `extension/src/shared/i18n/messages.ts`,
  `extension/src/background/handlers.ts`
- Test: `extension/src/shared/exportFile.test.ts`, `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `GET /sessions/:id/export` (Task 1).
- Produces: `EXPORT_SESSION { id }` -> `{ ok: true, data: { filename: string, text: string } }`;
  `exportFilename(name: string, at?: Date): string`; `slug(name: string): string`;
  `MAX_IMPORT_BYTES`; `apiClient.exportSession(token, id)`.

- [ ] **Step 1: Write the failing filename tests**

```ts
// extension/src/shared/exportFile.test.ts
import { exportFilename, slug } from './exportFile';

test('slug lowercases and collapses anything that is not a letter or digit', () => {
  expect(slug('Dev Task')).toBe('dev-task');
  expect(slug('  Work: 2026 / backup  ')).toBe('work-2026-backup');
});

test('slug keeps the fallback for a name with no usable characters', () => {
  expect(slug('***')).toBe('session');
  expect(slug('')).toBe('session');
});

test('slug caps the length at 60 characters', () => {
  expect(slug('a'.repeat(100))).toHaveLength(60);
});

test('a filename is the slug plus the local date', () => {
  expect(exportFilename('Dev Task', new Date(2026, 9, 23))).toBe('dev-task-2026-10-23.json');
});
```

- [ ] **Step 2: Run and watch it fail**

Run: `npx jest src/shared/exportFile.test.ts`
Expected: FAIL - cannot find module `./exportFile`.

- [ ] **Step 3: Implement the module**

```ts
// extension/src/shared/exportFile.ts
/** The backend refuses a larger body with 413; the manager refuses the file first (IE9). */
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

export function slug(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return cleaned || 'session';
}

export function exportFilename(name: string, at = new Date()): string {
  const y = at.getFullYear();
  const m = String(at.getMonth() + 1).padStart(2, '0');
  const d = String(at.getDate()).padStart(2, '0');
  return `${slug(name)}-${y}-${m}-${d}.json`;
}
```

- [ ] **Step 4: Add the protocol, client and handler**

```ts
// protocol.ts - inside UiToSw
// Whole-session transfer (IE1/IE8): the worker owns the token and the client-side state.
| { type: 'EXPORT_SESSION'; id: string }
```

```ts
// apiClient.ts - interface + implementation
exportSession(token: string, id: string): Promise<Record<string, unknown>>;
// ...
exportSession: (token, id) => req<Record<string, unknown>>(`/sessions/${id}/export`, {
  headers: authHeaders(token),
}),
```

```ts
// errors.ts - inside ERROR_KEYS
'invalid-export': 'error.invalidExport',
'export-too-large': 'error.exportTooLarge',
```

```ts
// messages.ts - both catalogs
'en': { /* ... */ }
'session.export': 'Export',
'import.title': 'Import a session',
'import.done': 'Imported {tabs} tabs',
'import.invalidFile': 'That file is not a Tabulk session export',
'palette.exportSession': 'Export this session',
'palette.importSession': 'Import a session...',
'error.invalidExport': 'That file is not a Tabulk session export',
'error.exportTooLarge': 'The file is too large or has too many tabs',
'vi':
'session.export': 'Xuất',
'import.title': 'Nhập phiên',
'import.done': 'Đã nhập {tabs} tab',
'import.invalidFile': 'Tệp này không phải bản xuất phiên của Tabulk',
'palette.exportSession': 'Xuất phiên này',
'palette.importSession': 'Nhập một phiên...',
'error.invalidExport': 'Tệp này không phải bản xuất phiên của Tabulk',
'error.exportTooLarge': 'Tệp quá lớn hoặc quá nhiều tab',
```

(`import.invalidFile` is used by the manager when `file.text()` itself fails; the two `error.*`
keys cover the worker's codes.)

```ts
// handlers.ts - before default
case 'EXPORT_SESSION': {
  const token = await getToken();
  if (!token) return { ok: false, error: 'not-authenticated' };
  const settings = await getSettings();
  const client = apiClientFor(settings.apiBaseUrl);
  const doc = await client.exportSession(token, msg.id);
  // keep/closedSince are this browser's state, not the backend's (IE2).
  const keep = await getSessionKeep(msg.id);
  const closedSince = await getSessionClosedSince(msg.id);
  const sessionName = (doc as { session?: { name?: string } }).session?.name ?? 'session';
  return {
    ok: true,
    data: { filename: exportFilename(sessionName), text: JSON.stringify({ ...doc, keep, closedSince }) },
  };
}
```

Imports needed in `handlers.ts`: `exportFilename` from `../shared/exportFile`;
`getSessionKeep`, `getSessionClosedSince` from `../shared/storage`.

- [ ] **Step 5: Write the handler tests**

In `extension/src/background/handlers.test.ts`, extend the `apiClientFor` mock object with
`exportSession: jest.fn().mockResolvedValue({ session: { name: 'Work' }, groups: [] })`, then:

```ts
test('EXPORT_SESSION merges this browser keep/closedSince into the document', async () => {
  const { setSessionKeep, setSessionClosedSince } = jest.requireMock('../shared/storage');
  await setSessionKeep('s1', ['https://a.com/kept']);
  await setSessionClosedSince('s1', { 'https://a.com/kept': 1761000000000 });

  const res = await handleMessage({ type: 'EXPORT_SESSION', id: 's1' });

  expect(res.ok).toBe(true);
  const data = (res as any).data;
  expect(data.filename).toMatch(/^work-\d{4}-\d{2}-\d{2}\.json$/);
  const doc = JSON.parse(data.text);
  expect(doc.session).toEqual({ name: 'Work' });
  expect(doc.keep).toEqual(['https://a.com/kept']);
  expect(doc.closedSince).toEqual({ 'https://a.com/kept': 1761000000000 });
});

test('EXPORT_SESSION without a token refuses before calling the API', async () => {
  const { getToken } = jest.requireMock('../shared/storage');
  getToken.mockResolvedValueOnce(null);
  const res = await handleMessage({ type: 'EXPORT_SESSION', id: 's1' });
  expect(res).toEqual({ ok: false, error: 'not-authenticated' });
});
```

- [ ] **Step 6: Run jest, tsc and the guard**

Run: `npx jest src/shared/exportFile.test.ts src/background/handlers.test.ts; npx tsc --noEmit`
Then from the repo root: `node scripts/check-english.mjs`
Expected: green, tsc 0, guard clean.

- [ ] **Step 7: Commit**

```bash
git add extension/src/shared/exportFile.ts extension/src/shared/exportFile.test.ts extension/src/shared/protocol.ts extension/src/shared/apiClient.ts extension/src/shared/i18n/errors.ts extension/src/shared/i18n/messages.ts extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): export a session through the service worker (IE2, IE8)"
```

---

### Task 5: Extension import pipeline

**Files:**
- Modify: `extension/src/shared/protocol.ts`, `extension/src/shared/apiClient.ts`,
  `extension/src/background/handlers.ts`
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `POST /sessions/import` (Task 3), `MAX_IMPORT_BYTES` (Task 4).
- Produces: `IMPORT_SESSION { text }` -> `{ ok: true, data: { id, name, groupCount, tabCount } }`;
  `apiClient.importSession(token, text)`.

- [ ] **Step 1: Write the failing tests**

First add `importSession: jest.fn()` to the same `apiClientFor` mock object in
`extension/src/background/handlers.test.ts` (next to `exportSession`), then:

```ts
test('IMPORT_SESSION posts the text unchanged and stores keep/closedSince for the new id', async () => {
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.importSession as jest.Mock).mockResolvedValueOnce({
    id: 'new1', name: 'Work', groupCount: 2, tabCount: 4,
  });
  const text = JSON.stringify({
    format: 'tabulk-session', version: 1, session: { name: 'Work' },
    groups: [], keep: ['https://a.com'], closedSince: { 'https://a.com': 5 },
  });

  const res = await handleMessage({ type: 'IMPORT_SESSION', text });

  expect(client.importSession).toHaveBeenCalledWith('tok', text);
  expect(res).toEqual({ ok: true, data: { id: 'new1', name: 'Work', groupCount: 2, tabCount: 4 } });
  const { getSessionKeep, getSessionClosedSince } = jest.requireMock('../shared/storage');
  expect(await getSessionKeep('new1')).toEqual(['https://a.com']);
  expect(await getSessionClosedSince('new1')).toEqual({ 'https://a.com': 5 });
  expect((await chrome.storage.local.get('sessionTouchedAt')).sessionTouchedAt).toBeTruthy();
});

test('IMPORT_SESSION maps the backend failures to stable codes', async () => {
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  (client.importSession as jest.Mock).mockRejectedValueOnce({ message: 'invalid-export: groups[0].url' });
  expect(await handleMessage({ type: 'IMPORT_SESSION', text: '{}' }))
    .toEqual({ ok: false, error: 'invalid-export' });

  (client.importSession as jest.Mock).mockRejectedValueOnce({ status: 413, message: 'payload too large' });
  expect(await handleMessage({ type: 'IMPORT_SESSION', text: '{}' }))
    .toEqual({ ok: false, error: 'export-too-large' });
});

test('IMPORT_SESSION refuses an oversized text before sending it', async () => {
  const client = (await import('../shared/apiClient')).apiClientFor('http://localhost:3000');
  const res = await handleMessage({
    type: 'IMPORT_SESSION',
    text: 'x'.repeat(10 * 1024 * 1024 + 1),
  });
  expect(res).toEqual({ ok: false, error: 'export-too-large' });
  expect(client.importSession).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `npx jest src/background/handlers.test.ts -t IMPORT_SESSION`
Expected: FAIL - the message type is unknown (`{ ok: false, error: 'unknown message' }`).

- [ ] **Step 3: Implement the message**

```ts
// protocol.ts
| { type: 'IMPORT_SESSION'; text: string }
```

```ts
// apiClient.ts
importSession(
  token: string,
  text: string,
): Promise<{ id: string; name: string; groupCount: number; tabCount: number }>;
// ...
importSession: (token, text) =>
  req<{ id: string; name: string; groupCount: number; tabCount: number }>('/sessions/import', {
    method: 'POST',
    headers: authHeaders(token),
    body: text, // posted unchanged (IE9): no re-serialisation of a hand-edited file
  }),
```

```ts
// handlers.ts - before default, after EXPORT_SESSION
case 'IMPORT_SESSION': {
  const token = await getToken();
  if (!token) return { ok: false, error: 'not-authenticated' };
  if (msg.text.length > MAX_IMPORT_BYTES) return { ok: false, error: 'export-too-large' };

  let parsed: { keep?: unknown; closedSince?: unknown };
  try {
    parsed = JSON.parse(msg.text) as { keep?: unknown; closedSince?: unknown };
  } catch {
    return { ok: false, error: 'invalid-export' };
  }

  const settings = await getSettings();
  const client = apiClientFor(settings.apiBaseUrl);
  let result: { id: string; name: string; groupCount: number; tabCount: number };
  try {
    result = await client.importSession(token, msg.text);
  } catch (e) {
    const failure = e as { status?: number; message?: string };
    if (failure.status === 413) return { ok: false, error: 'export-too-large' };
    if (failure.message?.startsWith('invalid-export')) return { ok: false, error: 'invalid-export' };
    if (failure.message === 'export-too-large') return { ok: false, error: 'export-too-large' };
    throw e;
  }

  const keep = Array.isArray(parsed.keep)
    ? parsed.keep.filter((u): u is string => typeof u === 'string')
    : [];
  if (keep.length) await setSessionKeep(result.id, keep);
  const closedSince =
    parsed.closedSince && typeof parsed.closedSince === 'object'
      ? (parsed.closedSince as Record<string, number>)
      : {};
  if (Object.keys(closedSince).length) await setSessionClosedSince(result.id, closedSince);

  await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
  return { ok: true, data: result };
}
```

Imports in `handlers.ts`: `MAX_IMPORT_BYTES` from `../shared/exportFile`;
`setSessionKeep`, `setSessionClosedSince` from `../shared/storage`.

- [ ] **Step 4: Run jest + tsc**

Run: `npx jest src/background/handlers.test.ts; npx tsc --noEmit`
Expected: PASS, tsc 0.

- [ ] **Step 5: Commit**

```bash
git add extension/src/shared/protocol.ts extension/src/shared/apiClient.ts extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): import a session and store its client-side state (IE2, IE7)"
```

---

### Task 6: Rail export action

**Files:**
- Modify: `extension/src/manager/SessionRail.tsx`, `extension/src/manager/App.tsx`
- Test: `extension/src/manager/SessionRail.test.tsx`, `extension/src/manager/App.test.tsx`

**Interfaces:**
- Consumes: `EXPORT_SESSION` (Task 4), `exportFilename` (Task 4).
- Produces: `SessionRail` prop `onExport: (id: string) => void`; `App` downloads the blob.

- [ ] **Step 1: Write the failing rail test**

```ts
test('the export action reports the row id and does not select it', () => {
  const onExport = jest.fn();
  const onSelect = jest.fn();
  render(
    <SessionRail
      sessions={sessions} activeId="s1" liveSessionId={null} dirty={false}
      onSelect={onSelect} onCreated={jest.fn()} onDelete={jest.fn()} onLoad={jest.fn()}
      onExport={onExport}
    />,
  );
  const row = screen.getByText('Research').closest('li') as HTMLElement;
  fireEvent.click(within(row).getByRole('button', { name: translate('vi', 'session.export') }));
  expect(onExport).toHaveBeenCalledWith('s2');
  expect(onSelect).not.toHaveBeenCalled();
});
```

`within` is already imported in that file? If not, add it to the `@testing-library/react` import.

- [ ] **Step 2: Run and watch it fail**

Run: `npx jest src/manager/SessionRail.test.tsx`
Expected: FAIL - `onExport` is not a prop / no such button.

- [ ] **Step 3: Implement the rail button**

```tsx
// SessionRail.tsx - add to the props type and destructuring
onExport: (id: string) => void;
// inside <span className="rail-row-actions">, before the delete button
<button
  type="button"
  className="icon-btn"
  aria-label={t('session.export')}
  title={t('session.export')}
  onClick={() => onExport(s.id)}
>
  <svg width="13" height="13" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round">
    <path d="M128 184V40" />
    <path d="M80 88l48-48 48 48" />
    <path d="M40 208h176" />
  </svg>
</button>
```

- [ ] **Step 4: Write the failing App download test**

```ts
test('exporting a session downloads the worker file under the session name', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: mockState().data });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'EXPORT_SESSION') {
      cb?.({ ok: true, data: { filename: 'dev-task-2026-10-23.json', text: '{"k":1}' } });
    } else cb?.({ ok: true });
    return true;
  });
  const createObjectURL = jest.fn(() => 'blob:fake');
  const revokeObjectURL = jest.fn();
  Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
  Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'session.export') }));

  await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
  const sent = (gChrome.runtime.sendMessage as jest.Mock).mock.calls
    .map((c) => c[0]).find((m) => m.type === 'EXPORT_SESSION');
  expect(sent).toEqual({ type: 'EXPORT_SESSION', id: 's1' });
  const anchor = click.mock.instances[0] as HTMLAnchorElement;
  expect(anchor.download).toBe('dev-task-2026-10-23.json');
  click.mockRestore();
  (URL as any).createObjectURL = undefined;
  (URL as any).revokeObjectURL = undefined;
});
```

- [ ] **Step 5: Implement the App side**

```tsx
// App.tsx - next to refreshState, i.e. BEFORE the buildCommands useMemo, so the palette
// action can close over it
const downloadSession = (id: string) => {
  void send({ type: 'EXPORT_SESSION', id })
    .then((res) => {
      if (!res.ok) {
        toast(errorMessage(res.error, t), 'error');
        return;
      }
      const { filename, text } = res.data as { filename: string; text: string };
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      URL.revokeObjectURL(url);
    })
    .catch((e) => toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error'));
};
```

Pass `onExport={downloadSession}` to `<SessionRail>`.

- [ ] **Step 6: Run jest + tsc**

Run: `npx jest src/manager/SessionRail.test.tsx src/manager/App.test.tsx; npx tsc --noEmit`
Expected: PASS, tsc 0. If revoking immediately breaks the real download, move
`URL.revokeObjectURL(url)` into `setTimeout(..., 0)` and keep the test asserting the call.

- [ ] **Step 7: Commit**

```bash
git add extension/src/manager/SessionRail.tsx extension/src/manager/SessionRail.test.tsx extension/src/manager/App.tsx extension/src/manager/App.test.tsx
git commit -m "feat(manager): export a session from its rail row (IE8)"
```

---

### Task 7: Topbar import action

**Files:**
- Modify: `extension/src/manager/App.tsx`
- Test: `extension/src/manager/App.test.tsx`

**Interfaces:**
- Consumes: `IMPORT_SESSION` (Task 5), `MAX_IMPORT_BYTES` (Task 4), `import.done`/`error.*` keys.

- [ ] **Step 1: Write the failing tests**

```ts
test('importing a file toasts the tab count and refetches the rail', async () => {
  let stateCalls = 0;
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') { stateCalls += 1; cb?.({ ok: true, data: mockState().data }); }
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'IMPORT_SESSION') {
      cb?.({ ok: true, data: { id: 'new1', name: 'Imported', groupCount: 2, tabCount: 4 } });
    } else cb?.({ ok: true });
    return true;
  });

  render(<App />);
  await screen.findByText('Dev Task');
  const before = stateCalls;
  const file = new File(['{"format":"tabulk-session"}'], 'work.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: () => Promise.resolve('{"format":"tabulk-session"}') });
  fireEvent.change(document.querySelector('.import-input') as HTMLInputElement, {
    target: { files: [file] },
  });

  await waitFor(() => expect(stateCalls).toBeGreaterThan(before));
  const sent = (gChrome.runtime.sendMessage as jest.Mock).mock.calls
    .map((c) => c[0]).find((m) => m.type === 'IMPORT_SESSION');
  expect(sent).toEqual({ type: 'IMPORT_SESSION', text: '{"format":"tabulk-session"}' });
  expect(await screen.findByText(translate('vi', 'import.done', { tabs: 4 }))).toBeInTheDocument();
});

test('an oversized file is refused in the manager, before any message', async () => {
  render(<App />);
  await screen.findByText('Dev Task');
  const file = new File(['x'], 'huge.json', { type: 'application/json' });
  Object.defineProperty(file, 'size', { value: 10 * 1024 * 1024 + 1 });
  fireEvent.change(document.querySelector('.import-input') as HTMLInputElement, {
    target: { files: [file] },
  });
  expect((gChrome.runtime.sendMessage as jest.Mock).mock.calls
    .some((c) => c[0].type === 'IMPORT_SESSION')).toBe(false);
  expect(await screen.findByText(translate('vi', 'error.exportTooLarge'))).toBeInTheDocument();
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `npx jest src/manager/App.test.tsx -t import`
Expected: FAIL - `.import-input` does not exist.

- [ ] **Step 3: Implement the topbar button + hidden input**

```tsx
// App.tsx - state + ref
const importRef = useRef<HTMLInputElement>(null);

const importSessionFile = async (file: File) => {
  if (file.size > MAX_IMPORT_BYTES) {
    toast(t('error.exportTooLarge'), 'error');
    return;
  }
  let text: string;
  try {
    text = await file.text();
  } catch {
    toast(t('import.invalidFile'), 'error');
    return;
  }
  try {
    const res = await send({ type: 'IMPORT_SESSION', text });
    if (!res.ok) {
      toast(errorMessage(res.error, t), 'error');
      return;
    }
    const data = res.data as { tabCount: number };
    toast(t('import.done', { tabs: data.tabCount }), 'success');
    void refreshState();
  } catch (e) {
    toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error');
  }
};
```

```tsx
// inside <div className="topbar">, next to the help button
<button
  type="button"
  className="icon-btn"
  aria-label={t('import.title')}
  title={t('import.title')}
  onClick={() => importRef.current?.click()}
>
  <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round">
    <path d="M128 40v144" />
    <path d="M80 136l48 48 48-48" />
    <path d="M40 208h176" />
  </svg>
</button>
<input
  ref={importRef}
  className="import-input"
  type="file"
  accept="application/json,.json"
  hidden
  onChange={(e) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (file) void importSessionFile(file);
  }}
/>
```

Import `MAX_IMPORT_BYTES` from `../shared/exportFile` and `useRef` from React.

- [ ] **Step 4: Run jest + tsc, then the guard**

Run: `npx jest src/manager/App.test.tsx; npx tsc --noEmit`
From the repo root: `node scripts/check-english.mjs`
Expected: PASS, tsc 0, guard clean.

- [ ] **Step 5: Commit**

```bash
git add extension/src/manager/App.tsx extension/src/manager/App.test.tsx
git commit -m "feat(manager): import a session from the topbar (IE8, IE9)"
```

---

### Task 8: Command palette entries

**Files:**
- Modify: `extension/src/manager/commands.ts`, `extension/src/manager/App.tsx`
- Test: `extension/src/manager/commands.test.ts`

**Interfaces:**
- Consumes: the two `App` callbacks from Tasks 6-7.
- Produces: `CommandActions.exportSession: () => void` and `CommandActions.importSession: () => void`;
  commands `action:export-session` and `action:import-session`.

- [ ] **Step 1: Write the failing tests**

```ts
test('export and import are palette commands that call their action', () => {
  const a = actions();
  const list = buildCommands(ctx({ actions: a }), t);
  expect(byId(list, 'action:export-session').label).toBe('palette.exportSession');
  expect(byId(list, 'action:import-session').label).toBe('palette.importSession');
  byId(list, 'action:export-session').run();
  byId(list, 'action:import-session').run();
  expect(a.exportSession).toHaveBeenCalledTimes(1);
  expect(a.importSession).toHaveBeenCalledTimes(1);
});
```

Add `exportSession: jest.fn()` and `importSession: jest.fn()` to the `actions()` fixture in that
file - the `CommandActions` type now requires them.

- [ ] **Step 2: Run and watch it fail**

Run: `npx jest src/manager/commands.test.ts`
Expected: FAIL - no command `action:export-session`.

- [ ] **Step 3: Implement the commands**

```ts
// commands.ts - CommandActions
exportSession: () => void;
importSession: () => void;

// inside actionsFirst, after action:new-session
{ id: 'action:export-session', label: t('palette.exportSession'), run: actions.exportSession },
{ id: 'action:import-session', label: t('palette.importSession'), run: actions.importSession },
```

```tsx
// App.tsx - actions object
exportSession: () => {
  if (activeId) downloadSession(activeId);
},
importSession: () => importRef.current?.click(),
```

(`downloadSession` is the callback from Task 6. `importRef` must be declared at the top of `App`
with the other hooks - never after the early returns.)

- [ ] **Step 4: Run jest + tsc**

Run: `npx jest src/manager/commands.test.ts src/manager/App.test.tsx; npx tsc --noEmit`
Expected: PASS, tsc 0.

- [ ] **Step 5: Commit**

```bash
git add extension/src/manager/commands.ts extension/src/manager/commands.test.ts extension/src/manager/App.tsx
git commit -m "feat(manager): export and import from the command palette (IE8)"
```

---

### Task 9: End-to-end transfer spec

**Files:**
- Create: `extension/e2e/transfer.spec.ts`

**Interfaces:**
- Consumes: everything above, plus the real backend.

- [ ] **Step 1: Write the spec**

```ts
import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'fs';
import { translate } from '../src/shared/i18n/translate';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API = 'http://localhost:3000';

async function api(p: string, init?: RequestInit) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers ?? {}) };
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body };
}

test('a session exports to a file and imports back with its structure', async () => {
  test.setTimeout(240_000);
  const uid = Date.now();
  const email = `transfer_${uid}@test.com`;
  const password = 'password123';
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };
  const sess = await api('/sessions', {
    method: 'POST', headers: auth, body: JSON.stringify({ name: 'Transfer' }),
  });
  const sid = (sess.body as { id: string }).id;
  await api(`/sessions/${sid}/sync`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      tabs: [
        { title: 'Beta one', url: 'https://example.com/tr-b1', groupTitle: 'Beta' },
        { title: 'Alpha one', url: 'https://example.com/tr-a1', groupTitle: 'Alpha' },
        { title: 'Alpha two', url: 'https://example.com/tr-a2', groupTitle: 'Alpha' },
      ],
    }),
  });

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-transfer-'));
  const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: false,
    reducedMotion: 'reduce',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 1280, height: 900 },
    acceptDownloads: true,
  });

  try {
    const [sw] = context.serviceWorkers();
    const worker = sw ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }));
    const extId = new URL(worker.url()).host;

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extId}/src/popup/index.html`);
    const login = await popup.evaluate(
      async ({ email, password }) =>
        new Promise<any>((r) =>
          chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, r)),
      { email, password },
    );
    expect(login).toMatchObject({ ok: true });

    const manager = await context.newPage();
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.manager', { timeout: 20_000 });
    await manager.getByText('Transfer', { exact: true }).first().waitFor();

    // Export the row through the real download pipeline, then read the file back.
    const downloadPromise = manager.waitForEvent('download');
    const row = manager.locator('.session-rail li', { hasText: 'Transfer' });
    await row.getByRole('button', { name: translate('vi', 'session.export') }).click();
    const download = await downloadPromise;
    const exportedPath = await download.path();
    expect(download.suggestedFilename()).toMatch(/^transfer-\d{4}-\d{2}-\d{2}\.json$/);
    const doc = JSON.parse(readFileSync(exportedPath!, 'utf8'));
    expect(doc.session).toEqual({ name: 'Transfer' });
    expect(doc.groups.map((g: any) => g.name)).toEqual(['Beta', 'Alpha']);
    expect(doc.groups[1].tabs.map((t: any) => t.title)).toEqual(['Alpha one', 'Alpha two']);

    // Hand-edit: rename and put Alpha first, keeping the tab order.
    doc.session.name = 'Transfer copy';
    doc.groups.reverse();
    const edited = path.join(profileDir, 'edited.json');
    writeFileSync(edited, JSON.stringify(doc), 'utf8');

    await manager.setInputFiles('.import-input', edited);
    await expect(manager.getByText(translate('vi', 'import.done', { tabs: 3 }))).toBeVisible();
    await manager.locator('.session-rail li', { hasText: 'Transfer copy' }).first().click();
    const groupTitles = manager.locator('.group-title .name');
    await expect(groupTitles).toHaveText(['Alpha', 'Beta']);
    await manager.locator('.group-title').first().click();
    await expect(manager.locator('.tab-row .tab-title')).toHaveText(['Alpha one', 'Alpha two']);

    // A file that is not ours adds nothing and says so.
    const rowsBefore = await manager.locator('.session-rail li').count();
    await manager.setInputFiles('.import-input', {
      name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"nope"}'),
    });
    await expect(manager.getByText(translate('vi', 'error.invalidExport'))).toBeVisible();
    expect(await manager.locator('.session-rail li').count()).toBe(rowsBefore);
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Rebuild and run it**

```bash
docker compose build backend; docker compose up -d backend
npm run build   # in extension/
npx playwright test e2e/transfer.spec.ts --reporter=line
```
Expected: 1 passed. If the backend answers 404 on the new routes, the container is stale -
rebuild it, do not change the spec.

- [ ] **Step 3: Run the whole Playwright suite**

Run: `npx playwright test --reporter=line`
Expected: 24/24.

- [ ] **Step 4: Commit**

```bash
git add extension/e2e/transfer.spec.ts
git commit -m "test(extension): export and import a session end to end (IE1-IE9)"
```

---

### Task 10: Full gate + docs

**Files:**
- Modify: `AGENTS.md`
- Modify: `docs/decisions.md` only if a decision changed while implementing

**Interfaces:** none.

- [ ] **Step 1: Run the whole gate**

```bash
# backend/
npx vitest run
npx vitest run --config vitest.config.e2e.ts
npm run lint
npx tsc --noEmit

# extension/
npx jest
npx tsc --noEmit
npm run build
npx playwright test

# repo root
node scripts/check-english.mjs
node scripts/check-english.test.mjs
```

Every command must be run and its output read before writing the History block; quote the real
counts.

- [ ] **Step 2: Write the History block in `AGENTS.md`**

Under `## Owed / not done yet`, add the round note as "most recent round" and a
`History of the 2026-10-23 session import/export round` block: skills used, what shipped
(endpoints, messages, UI, e2e), the decisions IE1-IE10 pointer, and the verified counts. Also
update the "Owed" list if anything was left as a deliberate non-goal (spec's Non-goals).

- [ ] **Step 3: Commit the docs**

```bash
git add AGENTS.md docs/decisions.md
git commit -m "docs: session import/export round history and counts"
```

---

## Self-Review

- **Spec coverage:** IE1 (Task 1 format), IE2 (Tasks 4-5 keep/closedSince), IE3 (Task 3 suffix),
  IE4 (Task 3 timestamps/stat reset), IE5 (Task 3 transaction/dup urls), IE6 (Task 3 addBulk),
  IE7 (Tasks 2-3 validation/limits, Task 5 cap), IE8 (Tasks 6-8), IE9 (Tasks 4-5 raw text,
  Task 7 size guard), IE10 (Task 1 read-only read). Non-goals have no tasks.
- **Placeholders:** none - every step carries the code or the command.
- **Type consistency:** `SessionExportDoc` (backend) <-> `exportSession` (extension) both speak
  `format/version/exportedAt/session/groups`; `importSession` returns
  `{ id, name, groupCount, tabCount }` in Tasks 3, 5 and 7; `MAX_IMPORT_BYTES` is defined once in
  the extension (Task 4) and once in the backend (Task 1) because the packages share no module.
- **Review Focus:** items 1-3 pinned in Task 3's e2e/unit, item 4 in Task 3's e2e, item 5 in
  Tasks 1 and 3.
```

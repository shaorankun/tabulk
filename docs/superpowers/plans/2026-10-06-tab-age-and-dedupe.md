# P3 — Tab Age: Dedupe + Stale Archive — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Surface duplicate and stale tabs per session so the user can clean 74k tabs without losing anything by accident.

**Architecture:** Two new nullable columns on `Tab` (`lastAccessedAt`, `accessCount`), populated on every sync. A pure URL normaliser detects duplicates; a pure sweep function finds duplicates + stale tabs. A Maintenance panel in the manager renders the report. No new message types — cleanup uses existing `TAB_DELETE`.

**Tech Stack:** Prisma migration (backend), TypeScript pure functions + React component (extension), jest + Playwright (tests).

**Spec:** `docs/superpowers/specs/2026-10-06-tab-age-and-dedupe-design.md`

## Outcome (executed 2026-10-06)

| | Verdict |
|---|---|
| Review Focus 1 — a `null` tab is never stale | Pinned by the explicit-null case in `maintenance.test.ts`; the capture omits `lastAccessedAt` when the Chrome tab carries no value (the field is Chrome 121+), and null means "unknown, not old" to the sweep. |
| Review Focus 2 — the normaliser is idempotent | Pinned by `normaliseUrl.test.ts` over fragments, trailing slashes and `utm_*` params combined. |
| Review Focus 3 — the keep tab is never sent for deletion | Pinned in `MaintenancePanel.test.tsx`: the ids sent per cluster and by "Remove all" are asserted to exclude `cluster.keep.id`. |
| Review Focus 4 — `accessCount` overflow | Noted, not mitigated: `Int` at one sync per minute is 4085 years. |
| Review Focus 5 — `staleThresholdDays: -1` disables stale | Pinned: the sweep returns an empty stale list and the panel falls back to its empty-state copy (the section heading stays, the bulk button and the count are conditional on a non-empty list). |
| The sweep | Runs inside the existing CAPTURE_NOW and GET_SESSION handlers and writes `maintenanceReport` to `storage.local`. No `chrome.alarms`, no new endpoint, no new message type. |
| The panel | Topbar wrench icon + the palette entry `action:maintenance`, both opening one Modal; every action is a plain `TAB_DELETE`. |
| The E2E | `e2e/maintenance.spec.ts` plants nothing: sync three real tabs, let the manager's own mount-time GET_SESSION run the real sweep, remove through `TAB_DELETE` -> `sessionTouchedAt` -> refetch, repaint from a live storage write. |

The execution record - per-task commits, the two deviations from this plan (Vietnamese translations
for the new catalog keys instead of the specified `vi === en`; the panel's ISO date), the three
repairs Task 9 needed (`settings.spec.ts` selector and select count, the 400px topbar overflow, the
stale backend container) and the final counts - is the "History of the 2026-10-06 P3 tab-age round"
block at the end of the root `AGENTS.md`.

## Global Constraints

- Conventional Commits, English messages.
- Never change the API contract between packages without updating both sides.
- `node scripts/check-english.mjs` clean before reporting done.
- TDD: RED → GREEN → mutation → commit per task.
- All project content in English; Vietnamese only in the i18n catalog.
- Extension jest + tsc + build + Playwright must pass at the end of each task.
- Backend unit + e2e + tsc must pass when backend is touched (Tasks 1–3).

## Review Focus

1. **A tab with `lastAccessedAt: null` must never appear in the stale list** — null means "unknown", not "old". The sweep must filter these out, and a test must pin that `null` tabs are excluded from stale results.
2. **The normaliser must be idempotent** — `normaliseUrl(normaliseUrl(x)) === normaliseUrl(x)`. A test must pin this for URLs with fragments, trailing slashes, and utm params combined.
3. **Deleting duplicates must not delete the "keep" tab** — the keep tab is the most recently accessed. The Maintenance panel must never include the keep tab's id in a TAB_DELETE call. A test must pin the ids sent.
4. **An `accessCount` overflow on a heavily synced tab** — `Int` in Postgres is 2^31. At one sync per minute, that's 4085 years. Not a real risk, but the plan notes it.
5. **The `staleThresholdDays: -1` ("never") setting must disable the stale section entirely** — the sweep returns an empty stale list, and the panel hides the section.

---

### Task 1: Backend migration + schema

**Files:**
- Modify: `backend/prisma/schema.prisma`
- Create: `backend/prisma/migrations/<timestamp>_add_tab_age/migration.sql` (auto-generated)
- Test: `backend/test/sync.e2e-spec.ts` (add assertions for the new columns)

**Interfaces:**
- Produces: `Tab` model with `lastAccessedAt DateTime?` and `accessCount Int @default(0)`.

- [ ] **Step 1: Add columns to schema.prisma**

In `backend/prisma/schema.prisma`, add to the `Tab` model:

```prisma
  lastAccessedAt DateTime?
  accessCount    Int       @default(0)
```

- [ ] **Step 2: Generate migration**

```bash
cd backend
npx prisma migrate dev --name add_tab_age
```

Expected: migration created, `prisma generate` succeeds.

- [ ] **Step 3: Verify the migration SQL**

The generated SQL should be `ALTER TABLE "Tab" ADD COLUMN "lastAccessedAt" TIMESTAMP(3), ADD COLUMN "accessCount" INTEGER NOT NULL DEFAULT 0`. No table rewrite on 74k rows.

- [ ] **Step 4: Run existing e2e tests to confirm no regression**

```bash
cd backend
npm run test:e2e
```

Expected: all existing tests pass (70/70).

- [ ] **Step 5: Commit**

```bash
git add backend/prisma/
git commit -m "feat(backend): add lastAccessedAt and accessCount columns to Tab"
```

---

### Task 2: Backend sync service — write access data

**Files:**
- Modify: `backend/src/sync/sync.service.ts`
- Modify: `backend/src/sync/sync.controller.ts`
- Test: `backend/test/sync.e2e-spec.ts`

**Interfaces:**
- Consumes: `Tab` model with `lastAccessedAt`, `accessCount`.
- Produces: `SyncTabInput.lastAccessedAt?: string`; sync writes `lastAccessedAt` and increments `accessCount` on refresh, sets initial values on create.

- [ ] **Step 1: Write failing e2e test for lastAccessedAt on create**

In `backend/test/sync.e2e-spec.ts`, add a test:

```typescript
it('stores lastAccessedAt on a newly created tab', async () => {
  const iso = new Date('2026-10-01T12:00:00Z').toISOString();
  await request(app.getHttpServer())
    .post(`/sessions/${sessionId}/sync`)
    .set('Authorization', `Bearer ${token}`)
    .send({ tabs: [{ title: 'Age test', url: 'https://age.example.com', lastAccessedAt: iso }] })
    .expect(200);
  const tab = await prisma.tab.findFirst({ where: { url: 'https://age.example.com' } });
  expect(tab!.lastAccessedAt!.toISOString()).toBe(iso);
  expect(tab!.accessCount).toBe(1);
});
```

- [ ] **Step 2: Write failing e2e test for lastAccessedAt + accessCount on refresh**

```typescript
it('updates lastAccessedAt and increments accessCount on refresh', async () => {
  const iso1 = new Date('2026-10-01T12:00:00Z').toISOString();
  const iso2 = new Date('2026-10-02T12:00:00Z').toISOString();
  await request(app.getHttpServer())
    .post(`/sessions/${sessionId}/sync`)
    .set('Authorization', `Bearer ${token}`)
    .send({ tabs: [{ title: 'Refresh test', url: 'https://refresh.example.com', lastAccessedAt: iso1 }] })
    .expect(200);
  await request(app.getHttpServer())
    .post(`/sessions/${sessionId}/sync`)
    .set('Authorization', `Bearer ${token}`)
    .send({ tabs: [{ title: 'Refresh test', url: 'https://refresh.example.com', lastAccessedAt: iso2 }] })
    .expect(200);
  const tab = await prisma.tab.findFirst({ where: { url: 'https://refresh.example.com' } });
  expect(tab!.lastAccessedAt!.toISOString()).toBe(iso2);
  expect(tab!.accessCount).toBe(2);
});
```

- [ ] **Step 3: Run tests to verify they fail**

Expected: FAIL — `lastAccessedAt` is null, `accessCount` is 0 (the service doesn't write them yet).

- [ ] **Step 4: Add `lastAccessedAt` to the DTO**

In `backend/src/sync/sync.controller.ts`, add to `TabInputDto`:

```typescript
  @ApiProperty({ example: '2026-10-01T12:00:00.000Z', required: false })
  @IsOptional()
  @IsISO8601()
  lastAccessedAt?: string;
```

Add `IsISO8601` to the import from `class-validator`.

- [ ] **Step 5: Update sync service to write access data**

In `backend/src/sync/sync.service.ts`, modify the create and refresh paths:

For **create** (inside the `for (const t of toAdd)` loop):
```typescript
const tab = await tx.tab.create({
  data: {
    title: t.title,
    url: t.url,
    favIconUrl: t.favIconUrl ?? null,
    groupId: group.id,
    lastAccessedAt: t.lastAccessedAt ? new Date(t.lastAccessedAt) : null,
    accessCount: 1,
  },
});
```

For **refresh** (inside the metadata update `for (const t of refreshed)` loop), add to the `data` object:
```typescript
data: {
  title: t.title,
  favIconUrl: t.favIconUrl ?? null,
  ...(t.lastAccessedAt ? { lastAccessedAt: new Date(t.lastAccessedAt) } : {}),
  accessCount: { increment: 1 },
},
```

- [ ] **Step 6: Run tests to verify they pass**

```bash
cd backend
npm run test:e2e
```

Expected: all tests pass including the 2 new ones.

- [ ] **Step 7: Commit**

```bash
git add backend/src/sync/ backend/test/
git commit -m "feat(backend): write lastAccessedAt and increment accessCount on sync"
```

---

### Task 3: Backend session response includes access data

**Files:**
- Test: `backend/test/sync.e2e-spec.ts` (verify response shape)

**Interfaces:**
- Produces: GET `/sessions/:id` response includes `lastAccessedAt` and `accessCount` on each tab.

- [ ] **Step 1: Write failing e2e test for response shape**

```typescript
it('includes lastAccessedAt and accessCount in session response', async () => {
  const iso = new Date('2026-10-03T08:00:00Z').toISOString();
  await request(app.getHttpServer())
    .post(`/sessions/${sessionId}/sync`)
    .set('Authorization', `Bearer ${token}`)
    .send({ tabs: [{ title: 'Shape test', url: 'https://shape.example.com', lastAccessedAt: iso }] })
    .expect(200);
  const res = await request(app.getHttpServer())
    .get(`/sessions/${sessionId}`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  const tab = res.body.groups
    .flatMap((g: any) => g.tabs)
    .find((t: any) => t.url === 'https://shape.example.com');
  expect(tab.lastAccessedAt).toBe(iso);
  expect(tab.accessCount).toBe(1);
});
```

- [ ] **Step 2: Run to verify it passes**

Prisma already includes all columns in `findUnique({ include: { groups: { include: { tabs: true } } } })`, so this should pass immediately. If it doesn't, add a `select` clause.

- [ ] **Step 3: Run full backend suite**

```bash
cd backend
npm test && npm run test:e2e && npx tsc --noEmit
```

Expected: all pass.

- [ ] **Step 4: Commit**

```bash
git add backend/test/
git commit -m "test(backend): pin lastAccessedAt and accessCount in session response"
```

---

### Task 4: URL normaliser (pure function + tests)

**Files:**
- Create: `extension/src/shared/engine/normaliseUrl.ts`
- Create: `extension/src/shared/engine/normaliseUrl.test.ts`

**Interfaces:**
- Produces: `normaliseUrl(url: string): string`

- [ ] **Step 1: Write failing tests**

Create `extension/src/shared/engine/normaliseUrl.test.ts`:

```typescript
import { normaliseUrl } from './normaliseUrl';

describe('normaliseUrl', () => {
  it('strips the fragment', () => {
    expect(normaliseUrl('https://example.com/page#section')).toBe('https://example.com/page');
  });

  it('strips a trailing slash from the pathname', () => {
    expect(normaliseUrl('https://example.com/page/')).toBe('https://example.com/page');
  });

  it('keeps the root path slash', () => {
    expect(normaliseUrl('https://example.com/')).toBe('https://example.com/');
  });

  it('removes utm_* query params', () => {
    expect(normaliseUrl('https://example.com/page?utm_source=twitter&utm_medium=social&real=1'))
      .toBe('https://example.com/page?real=1');
  });

  it('sorts remaining query params', () => {
    expect(normaliseUrl('https://example.com/page?z=2&a=1'))
      .toBe('https://example.com/page?a=1&z=2');
  });

  it('lowercases the hostname', () => {
    expect(normaliseUrl('https://EXAMPLE.COM/Page')).toBe('https://example.com/Page');
  });

  it('drops empty search after removing all params', () => {
    expect(normaliseUrl('https://example.com/page?utm_source=twitter'))
      .toBe('https://example.com/page');
  });

  it('is idempotent', () => {
    const url = 'https://example.com/page/?utm_source=x&b=2&a=1#frag';
    expect(normaliseUrl(normaliseUrl(url))).toBe(normaliseUrl(url));
  });

  it('returns an invalid URL unchanged', () => {
    expect(normaliseUrl('not-a-url')).toBe('not-a-url');
  });

  it('handles a URL with no path', () => {
    expect(normaliseUrl('https://example.com')).toBe('https://example.com/');
  });

  it('removes utm_campaign but keeps fbclid', () => {
    expect(normaliseUrl('https://example.com/page?utm_campaign=sale&fbclid=abc'))
      .toBe('https://example.com/page?fbclid=abc');
  });
});
```

- [ ] **Step 2: Run to verify they fail**

```bash
cd extension
npx jest normaliseUrl.test --no-coverage
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement normaliseUrl**

Create `extension/src/shared/engine/normaliseUrl.ts`:

```typescript
/**
 * Normalise a URL for duplicate detection: strip fragment, trailing slash,
 * utm_* params, sort remaining params, lowercase hostname.
 * Returns the original string unchanged if it cannot be parsed.
 */
export function normaliseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }

  // Strip fragment
  url.hash = '';

  // Remove utm_* params
  const keys = [...url.searchParams.keys()];
  for (const k of keys) {
    if (k.startsWith('utm_')) url.searchParams.delete(k);
  }

  // Sort remaining params
  url.searchParams.sort();

  // Strip trailing slash from pathname (but keep root "/")
  if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
    url.pathname = url.pathname.slice(0, -1);
  }

  return url.toString();
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd extension
npx jest normaliseUrl.test --no-coverage
```

Expected: all 11 tests pass.

- [ ] **Step 5: Commit**

```bash
git add extension/src/shared/engine/normaliseUrl.ts extension/src/shared/engine/normaliseUrl.test.ts
git commit -m "feat(extension): URL normaliser for duplicate detection"
```

---

### Task 5: Maintenance sweep (pure function + tests)

**Files:**
- Create: `extension/src/shared/engine/maintenance.ts`
- Create: `extension/src/shared/engine/maintenance.test.ts`

**Interfaces:**
- Consumes: `normaliseUrl` from Task 4, `BackendTab`/`BackendGroup` from `types.ts`.
- Produces: `MaintenanceReport`, `DuplicateCluster`, `runMaintenance(groups, staleThresholdDays, now?)`.

- [ ] **Step 1: Write failing tests**

Create `extension/src/shared/engine/maintenance.test.ts`:

```typescript
import { runMaintenance } from './maintenance';
import type { BackendGroup } from '../types';

const tab = (id: string, url: string, lastAccessedAt?: string, accessCount = 1) => ({
  id, title: `Tab ${id}`, url, favIconUrl: undefined, groupId: 'g1',
  ...(lastAccessedAt ? { lastAccessedAt } : {}),
  ...(accessCount ? { accessCount } : {}),
});

const group = (tabs: ReturnType<typeof tab>[]): BackendGroup => ({
  id: 'g1', name: 'Synced', tabs,
});

const DAY = 86_400_000;

describe('runMaintenance', () => {
  it('finds no duplicates when all URLs are unique', () => {
    const report = runMaintenance(
      [group([tab('1', 'https://a.com'), tab('2', 'https://b.com')])],
      30,
    );
    expect(report.duplicates).toHaveLength(0);
  });

  it('groups duplicates by normalised URL', () => {
    const now = Date.now();
    const report = runMaintenance(
      [group([
        tab('1', 'https://example.com/page', new Date(now - 1000).toISOString()),
        tab('2', 'https://example.com/page#section', new Date(now).toISOString()),
      ])],
      30,
      now,
    );
    expect(report.duplicates).toHaveLength(1);
    expect(report.duplicates[0].keep.id).toBe('2'); // most recent
    expect(report.duplicates[0].duplicates.map((t) => t.id)).toEqual(['1']);
  });

  it('keeps the most recently accessed tab', () => {
    const now = Date.now();
    const report = runMaintenance(
      [group([
        tab('old', 'https://x.com/', new Date(now - 5000).toISOString()),
        tab('mid', 'https://x.com', new Date(now - 3000).toISOString()),
        tab('new', 'https://x.com/#frag', new Date(now).toISOString()),
      ])],
      30,
      now,
    );
    expect(report.duplicates[0].keep.id).toBe('new');
    expect(report.duplicates[0].duplicates).toHaveLength(2);
  });

  it('finds stale tabs older than threshold', () => {
    const now = Date.now();
    const report = runMaintenance(
      [group([
        tab('stale', 'https://old.com', new Date(now - 31 * DAY).toISOString()),
        tab('fresh', 'https://new.com', new Date(now - 1 * DAY).toISOString()),
      ])],
      30,
      now,
    );
    expect(report.staleTabs.map((t) => t.id)).toEqual(['stale']);
  });

  it('excludes tabs with null lastAccessedAt from stale list', () => {
    const now = Date.now();
    const report = runMaintenance(
      [group([tab('unknown', 'https://unknown.com')])],
      30,
      now,
    );
    expect(report.staleTabs).toHaveLength(0);
  });

  it('returns empty stale list when threshold is -1 (never)', () => {
    const now = Date.now();
    const report = runMaintenance(
      [group([tab('old', 'https://old.com', new Date(now - 365 * DAY).toISOString())])],
      -1,
      now,
    );
    expect(report.staleTabs).toHaveLength(0);
  });

  it('a tab can be both duplicate and stale', () => {
    const now = Date.now();
    const report = runMaintenance(
      [group([
        tab('a', 'https://both.com', new Date(now - 60 * DAY).toISOString()),
        tab('b', 'https://both.com#x', new Date(now - 1 * DAY).toISOString()),
      ])],
      30,
      now,
    );
    expect(report.duplicates).toHaveLength(1);
    expect(report.staleTabs.map((t) => t.id)).toEqual(['a']);
  });

  it('handles tabs across multiple groups', () => {
    const now = Date.now();
    const g1: BackendGroup = {
      id: 'g1', name: 'Work',
      tabs: [tab('1', 'https://dup.com', new Date(now).toISOString())],
    };
    const g2: BackendGroup = {
      id: 'g2', name: 'Personal',
      tabs: [tab('2', 'https://dup.com/', new Date(now - 1000).toISOString())],
    };
    const report = runMaintenance([g1, g2], 30, now);
    expect(report.duplicates).toHaveLength(1);
    expect(report.duplicates[0].keep.id).toBe('1');
  });
});
```

- [ ] **Step 2: Run to verify they fail**

```bash
cd extension
npx jest maintenance.test --no-coverage
```

Expected: FAIL — module not found.

- [ ] **Step 3: Update `BackendTab` type to include access fields**

In `extension/src/shared/types.ts`, add to `BackendTab`:

```typescript
export interface BackendTab {
  id: string;
  title: string;
  url: string;
  favIconUrl?: string;
  groupId: string;
  lastAccessedAt?: string;
  accessCount?: number;
}
```

- [ ] **Step 4: Implement runMaintenance**

Create `extension/src/shared/engine/maintenance.ts`:

```typescript
import type { BackendGroup, BackendTab } from '../types';
import { normaliseUrl } from './normaliseUrl';

export interface DuplicateCluster {
  /** The normalised URL shared by all tabs in this cluster. */
  normalisedUrl: string;
  /** The tab to keep — the most recently accessed. */
  keep: BackendTab;
  /** The tabs to offer for removal, sorted by lastAccessedAt desc. */
  duplicates: BackendTab[];
}

export interface MaintenanceReport {
  duplicates: DuplicateCluster[];
  staleTabs: BackendTab[];
  staleThresholdDays: number;
  generatedAt: number;
}

function accessTime(tab: BackendTab): number {
  return tab.lastAccessedAt ? new Date(tab.lastAccessedAt).getTime() : 0;
}

export function runMaintenance(
  groups: BackendGroup[],
  staleThresholdDays: number,
  now: number = Date.now(),
): MaintenanceReport {
  const allTabs = groups.flatMap((g) => g.tabs);

  // --- Duplicates ---
  const byNorm = new Map<string, BackendTab[]>();
  for (const t of allTabs) {
    const key = normaliseUrl(t.url);
    const arr = byNorm.get(key);
    if (arr) arr.push(t);
    else byNorm.set(key, [t]);
  }

  const duplicates: DuplicateCluster[] = [];
  for (const [normalisedUrl, tabs] of byNorm) {
    if (tabs.length < 2) continue;
    // Sort by lastAccessedAt descending; the first is the keep
    tabs.sort((a, b) => accessTime(b) - accessTime(a));
    duplicates.push({
      normalisedUrl,
      keep: tabs[0],
      duplicates: tabs.slice(1),
    });
  }

  // --- Stale ---
  const staleTabs: BackendTab[] = [];
  if (staleThresholdDays !== -1) {
    const cutoff = now - staleThresholdDays * 86_400_000;
    for (const t of allTabs) {
      if (!t.lastAccessedAt) continue; // null = unknown, not old
      if (new Date(t.lastAccessedAt).getTime() < cutoff) {
        staleTabs.push(t);
      }
    }
    // Sort stale by access time ascending (oldest first)
    staleTabs.sort((a, b) => accessTime(a) - accessTime(b));
  }

  return { duplicates, staleTabs, staleThresholdDays, generatedAt: now };
}
```

- [ ] **Step 5: Run tests to verify they pass**

```bash
cd extension
npx jest maintenance.test --no-coverage
```

Expected: all 8 tests pass.

- [ ] **Step 6: Commit**

```bash
git add extension/src/shared/engine/maintenance.ts extension/src/shared/engine/maintenance.test.ts extension/src/shared/types.ts
git commit -m "feat(extension): maintenance sweep for duplicate and stale tab detection"
```

---

### Task 6: Capture sends `lastAccessedAt` + handler integration

**Files:**
- Modify: `extension/src/shared/types.ts` (`CapturedTab`)
- Modify: `extension/src/shared/engine/capture.ts`
- Modify: `extension/src/shared/engine/capture.test.ts`
- Modify: `extension/src/background/handlers.ts` (CAPTURE_NOW + GET_SESSION)
- Test: handler tests + capture tests

**Interfaces:**
- Consumes: `runMaintenance` from Task 5, `getSettings` from storage.
- Produces: `CapturedTab.lastAccessedAt`, maintenance report stored in `storage.local`.

- [ ] **Step 1: Add `lastAccessedAt` to `CapturedTab`**

In `extension/src/shared/types.ts`, add to `CapturedTab`:

```typescript
export interface CapturedTab {
  title: string;
  url: string;
  favIconUrl?: string;
  groupTitle?: string;
  lastAccessedAt?: string;
}
```

- [ ] **Step 2: Write failing capture test**

In `extension/src/shared/engine/capture.test.ts`, add:

```typescript
it('includes lastAccessedAt from chrome tab', async () => {
  const adapter = {
    queryWindowTabs: async () => [
      { url: 'https://example.com', title: 'Example', groupId: -1, lastAccessed: 1696161600000 },
    ],
    queryWindowGroups: async () => [],
  };
  const result = await captureWindow(adapter as any, 1);
  expect(result[0].lastAccessedAt).toBe(new Date(1696161600000).toISOString());
});

it('omits lastAccessedAt when chrome tab has no lastAccessed', async () => {
  const adapter = {
    queryWindowTabs: async () => [
      { url: 'https://example.com', title: 'Example', groupId: -1 },
    ],
    queryWindowGroups: async () => [],
  };
  const result = await captureWindow(adapter as any, 1);
  expect(result[0].lastAccessedAt).toBeUndefined();
});
```

- [ ] **Step 3: Run to verify they fail**

Expected: FAIL — `lastAccessedAt` is undefined.

- [ ] **Step 4: Update capture to read lastAccessed**

In `extension/src/shared/engine/capture.ts`, modify the `out.push()` call:

```typescript
out.push({
  title: t.title || t.url,
  url: t.url,
  favIconUrl: t.favIconUrl ?? undefined,
  ...(groupTitle ? { groupTitle } : {}),
  ...(t.lastAccessed ? { lastAccessedAt: new Date(t.lastAccessed).toISOString() } : {}),
});
```

The `ChromeAdapter` interface in `chromeAdapter.ts` may need `lastAccessed?: number` added to the tab shape it returns — check and add if missing.

- [ ] **Step 5: Run capture tests to verify they pass**

```bash
cd extension
npx jest capture.test --no-coverage
```

- [ ] **Step 6: Write failing handler test for maintenance report**

In the handler test file, add a test that after `CAPTURE_NOW` or `GET_SESSION`, `storage.local` contains a `maintenanceReport` key. The test should verify that the report contains the correct structure.

- [ ] **Step 7: Update handlers to run maintenance after session fetch**

In `extension/src/background/handlers.ts`:
- Import `runMaintenance` from `../shared/engine/maintenance`
- After `cleanupSession` in `CAPTURE_NOW`, add:

```typescript
const freshSession = await client.getSession(token, sessionId);
const maintenanceSettings = await getSettings();
const report = runMaintenance(
  freshSession.groups,
  maintenanceSettings.staleThresholdDays ?? 30,
);
await chrome.storage.local.set({ maintenanceReport: report });
```

- After `cleanupSession` in `GET_SESSION`, add the same pattern.

- [ ] **Step 8: Add `staleThresholdDays` to Settings type and defaults**

In `extension/src/shared/types.ts`, add to `Settings`:

```typescript
staleThresholdDays: 7 | 14 | 30 | 60 | -1;
```

In `extension/src/shared/storage.ts`, add to `DEFAULT_SETTINGS`:

```typescript
staleThresholdDays: 30,
```

- [ ] **Step 9: Run full extension test suite**

```bash
cd extension
npx jest --no-coverage && npx tsc --noEmit && npm run build
```

Expected: all pass.

- [ ] **Step 10: Commit**

```bash
git add extension/src/
git commit -m "feat(extension): capture sends lastAccessedAt, handlers run maintenance sweep"
```

---

### Task 7: Settings panel — stale threshold control

**Files:**
- Modify: `extension/src/manager/SettingsPanel.tsx`
- Modify: `extension/src/manager/SettingsPanel.test.tsx`
- Modify: `extension/src/shared/i18n/messages.ts` (add keys)

**Interfaces:**
- Consumes: `Settings.staleThresholdDays`, `setSetting`.
- Produces: a `<select>` in Settings for the stale threshold.

- [ ] **Step 1: Add i18n keys**

In `extension/src/shared/i18n/messages.ts`, add to both `en` and `vi` catalogs:

```typescript
// en
'settings.staleThreshold': 'Stale tab threshold',
'settings.staleNever': 'Never',
'settings.staleDays': '{count} days',

// vi
'settings.staleThreshold': 'Stale tab threshold',
'settings.staleNever': 'Never',
'settings.staleDays': '{count} days',
```

Note: these are technical settings, `vi === en` is acceptable per H12/H15.

- [ ] **Step 2: Write failing test for the settings control**

In `extension/src/manager/SettingsPanel.test.tsx`, add:

```typescript
it('renders the stale threshold select', () => {
  // render SettingsPanel with default settings
  // expect a select with the current value of 30
});
```

- [ ] **Step 3: Add the select to SettingsPanel**

Add a `<select>` for `staleThresholdDays` with options: 7, 14, 30, 60, -1 (Never). On change, call `setSetting('staleThresholdDays', value)`.

- [ ] **Step 4: Run tests**

```bash
cd extension
npx jest SettingsPanel.test --no-coverage
```

- [ ] **Step 5: Commit**

```bash
git add extension/src/
git commit -m "feat(extension): stale threshold setting in SettingsPanel"
```

---

### Task 8: Maintenance panel (UI + command palette + topbar)

**Files:**
- Create: `extension/src/manager/MaintenancePanel.tsx`
- Create: `extension/src/manager/MaintenancePanel.test.tsx`
- Modify: `extension/src/manager/App.tsx` (add topbar icon + state)
- Modify: `extension/src/manager/commands.ts` (add `action:maintenance`)
- Modify: `extension/src/manager/commands.test.ts`
- Modify: `extension/src/shared/i18n/messages.ts` (add keys)
- Modify: `extension/src/styles.css` (panel styles)

**Interfaces:**
- Consumes: `MaintenanceReport` from Task 5, `TAB_DELETE` message type, `Modal` component.
- Produces: Maintenance panel opened from topbar icon + command palette.

- [ ] **Step 1: Add i18n keys**

Add to both catalogs in `extension/src/shared/i18n/messages.ts`:

```typescript
// en
'maintenance.title': 'Maintenance',
'maintenance.duplicates': 'Duplicates',
'maintenance.duplicatesCount': { one: '{count} duplicate', other: '{count} duplicates' },
'maintenance.removeAll': 'Remove all',
'maintenance.removeDuplicates': { one: 'Remove {count} duplicate', other: 'Remove {count} duplicates' },
'maintenance.keep': 'Keep',
'maintenance.stale': 'Stale tabs',
'maintenance.staleCount': { one: '{count} stale tab', other: '{count} stale tabs' },
'maintenance.archiveAll': 'Archive all',
'maintenance.archive': 'Archive',
'maintenance.lastAccessed': 'Last accessed: {date}',
'maintenance.noDuplicates': 'No duplicates found',
'maintenance.noStale': 'No stale tabs',
'palette.maintenance': 'Maintenance',

// vi — same as en for technical terms, per H12/H15
'maintenance.title': 'Maintenance',
'maintenance.duplicates': 'Duplicates',
'maintenance.duplicatesCount': { one: '{count} duplicate', other: '{count} duplicates' },
'maintenance.removeAll': 'Remove all',
'maintenance.removeDuplicates': { one: 'Remove {count} duplicate', other: 'Remove {count} duplicates' },
'maintenance.keep': 'Keep',
'maintenance.stale': 'Stale tabs',
'maintenance.staleCount': { one: '{count} stale tab', other: '{count} stale tabs' },
'maintenance.archiveAll': 'Archive all',
'maintenance.archive': 'Archive',
'maintenance.lastAccessed': 'Last accessed: {date}',
'maintenance.noDuplicates': 'No duplicates found',
'maintenance.noStale': 'No stale tabs',
'palette.maintenance': 'Maintenance',
```

- [ ] **Step 2: Write failing tests for MaintenancePanel**

Create `extension/src/manager/MaintenancePanel.test.tsx`:

```typescript
import { render, screen, fireEvent } from '@testing-library/react';
import { MaintenancePanel } from './MaintenancePanel';
import type { MaintenanceReport } from '../shared/engine/maintenance';

const mockSend = jest.fn().mockResolvedValue({ ok: true });
jest.mock('../shared/protocol', () => ({ send: (...args: any[]) => mockSend(...args) }));

const t = (key: string) => key;

describe('MaintenancePanel', () => {
  const emptyReport: MaintenanceReport = {
    duplicates: [], staleTabs: [], staleThresholdDays: 30, generatedAt: Date.now(),
  };

  it('shows empty state when no duplicates or stale tabs', () => {
    render(<MaintenancePanel report={emptyReport} onClose={jest.fn()} t={t as any} onRefresh={jest.fn()} />);
    expect(screen.getByText('maintenance.noDuplicates')).toBeInTheDocument();
    expect(screen.getByText('maintenance.noStale')).toBeInTheDocument();
  });

  it('renders duplicate clusters with keep and remove buttons', () => {
    const report: MaintenanceReport = {
      ...emptyReport,
      duplicates: [{
        normalisedUrl: 'https://example.com/page',
        keep: { id: 'k1', title: 'Keep', url: 'https://example.com/page', groupId: 'g1' },
        duplicates: [
          { id: 'd1', title: 'Dup 1', url: 'https://example.com/page#a', groupId: 'g1' },
          { id: 'd2', title: 'Dup 2', url: 'https://example.com/page#b', groupId: 'g1' },
        ],
      }],
    };
    render(<MaintenancePanel report={report} onClose={jest.fn()} t={t as any} onRefresh={jest.fn()} />);
    expect(screen.getByText('Keep')).toBeInTheDocument();
    expect(screen.getByText('Dup 1')).toBeInTheDocument();
  });

  it('sends TAB_DELETE for each duplicate when remove is clicked', async () => {
    const report: MaintenanceReport = {
      ...emptyReport,
      duplicates: [{
        normalisedUrl: 'https://example.com/page',
        keep: { id: 'k1', title: 'Keep', url: 'https://example.com/page', groupId: 'g1' },
        duplicates: [
          { id: 'd1', title: 'Dup', url: 'https://example.com/page#a', groupId: 'g1' },
        ],
      }],
    };
    const onRefresh = jest.fn();
    render(<MaintenancePanel report={report} onClose={jest.fn()} t={t as any} onRefresh={onRefresh} />);
    // Click remove button for the cluster
    // Verify TAB_DELETE was sent with id 'd1', not 'k1'
  });

  it('never includes the keep tab id in TAB_DELETE calls', () => {
    // Pin: the keep tab must never be deleted
  });
});
```

- [ ] **Step 3: Implement MaintenancePanel**

Create `extension/src/manager/MaintenancePanel.tsx` with:
- Two sections: Duplicates and Stale
- Each duplicate cluster: normalised URL as header, keep tab shown normally with "Keep" badge, duplicates greyed-out with per-cluster "Remove N duplicates" button
- Stale section: each tab with last-accessed date, per-tab "Archive" button
- "Remove all" / "Archive all" bulk buttons at section headers
- All actions send `TAB_DELETE` via `send()` and call `onRefresh` after

- [ ] **Step 4: Add command palette entry**

In `extension/src/manager/commands.ts`, add to `CommandActions`:

```typescript
openMaintenance: () => void;
```

Add to `buildCommands`:

```typescript
{ id: 'action:maintenance', label: t('palette.maintenance'), run: actions.openMaintenance },
```

Update `commands.test.ts` to include the new action in mock context.

- [ ] **Step 5: Wire into App.tsx**

In `extension/src/manager/App.tsx`:
- Add `showMaintenance` state
- Add topbar icon (wrench/broom) that toggles `showMaintenance`
- Read `maintenanceReport` from `storage.local` and subscribe to changes
- Render `<MaintenancePanel>` in a `<Modal>` when `showMaintenance` is true
- Wire `openMaintenance` into the command palette's `actions`

- [ ] **Step 6: Add styles**

In `extension/src/styles.css`, add styles for:
- `.maintenance-section` — section container
- `.maintenance-cluster` — duplicate cluster card
- `.maintenance-tab--keep` — the kept tab (normal)
- `.maintenance-tab--dup` — greyed-out duplicate
- `.maintenance-tab--stale` — stale tab row with date

- [ ] **Step 7: Run tests**

```bash
cd extension
npx jest --no-coverage && npx tsc --noEmit && npm run build
```

- [ ] **Step 8: Commit**

```bash
git add extension/src/
git commit -m "feat(extension): Maintenance panel with duplicate and stale tab management"
```

---

### Task 9: i18n guard + Playwright E2E + final verification

**Files:**
- Modify: `extension/e2e/` (new spec or added to existing)
- Run: `node scripts/check-english.mjs`

**Interfaces:**
- Consumes: everything from Tasks 1–8.
- Produces: green suite, clean guard, passing E2E.

- [ ] **Step 1: Run the English guard**

```bash
node scripts/check-english.mjs
```

Fix any violations (new Vietnamese text outside the catalog).

- [ ] **Step 2: Run the full extension suite**

```bash
cd extension
npx jest --no-coverage && npx tsc --noEmit && npm run build
```

- [ ] **Step 3: Run Playwright**

```bash
cd extension
npx playwright test
```

Expected: all existing specs pass. Consider adding a maintenance-panel E2E if the scope allows.

- [ ] **Step 4: Run the full backend suite**

```bash
cd backend
npm test && npm run test:e2e && npx tsc --noEmit
```

- [ ] **Step 5: Run the English guard self-test**

```bash
node scripts/check-english.test.mjs
```

Expected: all cases pass.

- [ ] **Step 6: Commit any final fixes**

```bash
git add .
git commit -m "test: P3 final verification — guard clean, all suites green"
```

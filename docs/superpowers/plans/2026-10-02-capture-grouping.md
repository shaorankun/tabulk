# Capture-side grouping (P2b) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Capture mirrors the Chrome tab strip's groups into the backend session, so a window the user has organised comes back organised instead of flattened into one `Synced` group.

**Architecture:** One optional string (`groupTitle`) rides along on each captured tab across the extension→backend contract. The extension reads each tab's `groupId` from `chrome.tabs.query` and resolves it to a title with **one** `chrome.tabGroups.query({ windowId })` per capture. The backend reuses a group with that name inside the same session, creates it on demand, and moves a tab when the captured title differs from where the tab currently sits. Colour is untouched: it stays a pure function of the group id.

**Tech Stack:** TypeScript, Manifest V3 (`chrome.tabs` / `chrome.tabGroups`), Jest 27 + ts-jest (extension), Vitest + supertest + NestJS (backend), Playwright + Chromium bundle (E2E), Prisma + Postgres.

**Spec:** `docs/superpowers/specs/2026-10-02-capture-grouping-design.md` — read it first; the plan argues from it and the executor needs both.

## Global Constraints

- **Spec decisions D1–D5 are fixed.** `groupTitle` only, never a colour. Group identity is the title **within one session**. A tab the user moved is moved; a closed tab is never touched. Ungrouped → `Synced`. No new setting.
- **No Prisma migration.** `Group` has no colour column and gets none. The colour stays derived from the group id by `extension/src/shared/tabGroupColor.ts`.
- **The response shape of `POST /sessions/:id/sync` is unchanged** — `{ added, duplicates, total }`. Adding a `moved` field would break the `expect(res.body).toEqual(...)` assertions in `backend/test/sync.e2e-spec.ts:66,95,117`. Do not add one.
- **All code, comments and test names are English.** Run `node scripts/check-english.mjs` from the repo root **before reporting any task done**, not at the end of the round. A red guard turns into ten unrelated self-test failures that read like a broken guard.
- **Never write a Vietnamese literal through PowerShell.** `Set-Content -Encoding UTF8` adds a BOM (breaks ts-jest into reporting `0 total` tests) and `Add-Content` writes ANSI. Use the editor tool for any file containing user-facing text.
- **`chrome.runtime.sendMessage` is always 2-arg** `(msg, cb)` in extension UI code — RTL requires a callback.
- **`tabGroups` is already in `extension/manifest.config.json` permissions.** Do not add it again; do not touch the manifest.
- Conventional Commits, English message, no quotes inside the message (PowerShell eats them).

## Review Focus

Five input classes a person would expect to work, which no single task's tests obviously cover. Each is pinned to the task that owns the code.

1. **A tab moved between groups in Chrome with an unchanged title and favicon must still be moved.** `merge.ts:24` only queues a refresh when the title or favicon changed, so a pure move looks like a duplicate and is dropped before the request is built. This is the highest-value case in the round: it is the one the user explicitly asked for, and it is silently broken by existing code. → Task 4.
2. **`groupTitle: ''` (an untitled Chrome group) must be treated as ungrouped**, never as a group named "". Chrome allows an untitled group. → Task 2.
3. **Two sessions may each hold a group named `Research`.** Resolution must be scoped by `sessionId`; a global name lookup would move tabs between sessions. → Task 5.
4. **A failing `chrome.tabGroups.query` must not fail the capture.** The whole point is that the tabs still get synced; they just land in `Synced`. Losing a sync that used to work is worse than losing the grouping. → Task 2.
5. **The buffered offline path must carry `groupTitle`.** `handlers.ts:155` and `:199` both send the captured list, and a tab queued while offline and flushed later still needs its group. → Task 6.

---

### Task 1: `groupTitle` on the contract (both packages, no behaviour change)

**Files:**
- Modify: `extension/src/shared/types.ts:1-5`
- Modify: `backend/src/sync/sync.service.ts:7-11`
- Modify: `backend/src/sync/sync.controller.ts:8-24`
- Test: `backend/test/sync.e2e-spec.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `CapturedTab` gains `groupTitle?: string`; `SyncTabInput` gains `groupTitle?: string`; `TabInputDto` accepts `groupTitle`. Everything downstream may send the field; nothing reads it yet.

- [ ] **Step 1: Write the failing test**

Add to `backend/test/sync.e2e-spec.ts`, before the closing `});` of the outer `describe`:

```ts
  it('accepts groupTitle on the payload and still files ungrouped tabs into Synced', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Grouped sync' });
    const sid = sess.body.id;

    const res = await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        tabs: [
          { title: 'A', url: 'https://a.example.com', groupTitle: 'Research' },
          { title: 'B', url: 'https://b.example.com' },
        ],
      })
      .expect(200);

    // The field is accepted (200, not a 400 from whitelist stripping) but not yet honoured.
    expect(res.body).toEqual({ added: 2, duplicates: 0, total: 2 });
    const after = await request(app.getHttpServer())
      .get(`/sessions/${sid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(after.body.groups.map((g: { name: string }) => g.name)).toEqual(['Synced']);
  });

  it('rejects a non-string groupTitle', async () => {
    await request(app.getHttpServer())
      .post(`/sessions/${sessionId}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://a.example.com', groupTitle: 42 }] })
      .expect(400);
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && npm run test:e2e -- sync`
Expected: FAIL. `groupTitle: 42` is stripped by the `whitelist: true` ValidationPipe (no `@IsString`), so the request returns 200 where the test wants 400. The first test passes already — that is expected and correct, it pins that the field is harmless before it does anything.

- [ ] **Step 3: Add the field to the extension type**

`extension/src/shared/types.ts`, replace lines 1–5:

```ts
export interface CapturedTab {
  title: string;
  url: string;
  favIconUrl?: string;
  /** Title of the Chrome tab group this tab was in, absent when ungrouped. */
  groupTitle?: string;
}
```

- [ ] **Step 4: Add the field to the backend input type**

`backend/src/sync/sync.service.ts`, replace lines 7–11:

```ts
export interface SyncTabInput {
  title: string;
  url: string;
  favIconUrl?: string;
  /** Chrome tab group title. Absent for an ungrouped tab. */
  groupTitle?: string;
}
```

- [ ] **Step 5: Add the DTO field**

`backend/src/sync/sync.controller.ts`, add inside `class TabInputDto`, after the `favIconUrl` property (line 23):

```ts
  @ApiProperty({ example: 'Research', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  groupTitle?: string;
```

- [ ] **Step 6: Run test to verify it passes**

Run: `cd backend && npm run test:e2e -- sync`
Expected: PASS.

- [ ] **Step 7: Typecheck both packages**

Run: `cd extension && npx tsc --noEmit` → exit 0. Then `cd backend && npx tsc --noEmit` → exit 0.
Expected: both exit 0. A non-zero exit means the DTO and the service input drifted; fix before committing.

- [ ] **Step 8: Commit**

```bash
git add extension/src/shared/types.ts backend/src/sync/sync.service.ts backend/src/sync/sync.controller.ts backend/test/sync.e2e-spec.ts
git commit -m "feat(sync): accept optional groupTitle on the tab sync contract"
```

---

### Task 2: Read group titles out of Chrome

**Files:**
- Modify: `extension/src/shared/chromeAdapter.ts:1-16`
- Modify: `extension/src/shared/engine/capture.ts:4-17`
- Test: `extension/src/shared/engine/capture.test.ts`

**Interfaces:**
- Consumes: `CapturedTab` with `groupTitle?` (Task 1).
- Produces: `ChromeAdapter` gains `queryWindowGroups(windowId: number): Promise<{ id: number; title: string }[]>`, and `queryWindowTabs` returns tabs that also carry `groupId: number`. `captureWindow(adapter, windowId)` now returns `CapturedTab[]` with `groupTitle` set.

- [ ] **Step 1: Write the failing tests**

Append to `extension/src/shared/engine/capture.test.ts`:

```ts
const withGroups = (
  tabs: { title: string; url: string; groupId: number }[],
  groups: { id: number; title: string }[],
): ChromeAdapter =>
  ({
    queryWindowTabs: async () => tabs,
    queryWindowGroups: async () => groups,
  }) as unknown as ChromeAdapter;

test('maps each tab groupId to the group title', async () => {
  const tabs = await captureWindow(
    withGroups(
      [
        { title: 'A', url: 'https://a.com', groupId: 7 },
        { title: 'B', url: 'https://b.com', groupId: -1 },
      ],
      [{ id: 7, title: 'Research' }],
    ),
    1,
  );
  expect(tabs.map((t) => t.groupTitle)).toEqual(['Research', undefined]);
});

test('an untitled Chrome group is treated as ungrouped, not as a group named empty', async () => {
  const tabs = await captureWindow(
    withGroups([{ title: 'A', url: 'https://a.com', groupId: 3 }], [{ id: 3, title: '' }]),
    1,
  );
  expect(tabs[0].groupTitle).toBeUndefined();
});

test('a failing tabGroups.query degrades to ungrouped instead of failing the capture', async () => {
  const adapter = {
    queryWindowTabs: async () => [{ title: 'A', url: 'https://a.com', groupId: 7 }],
    queryWindowGroups: async () => {
      throw new Error('no tabGroups permission');
    },
  } as unknown as ChromeAdapter;
  const tabs = await captureWindow(adapter, 1);
  expect(tabs).toHaveLength(1);
  expect(tabs[0].groupTitle).toBeUndefined();
});

test('queryWindowGroups is called once per capture, not once per tab', async () => {
  let calls = 0;
  const adapter = {
    queryWindowTabs: async () => [
      { title: 'A', url: 'https://a.com', groupId: 7 },
      { title: 'B', url: 'https://b.com', groupId: 7 },
      { title: 'C', url: 'https://c.com', groupId: 9 },
    ],
    queryWindowGroups: async () => {
      calls += 1;
      return [
        { id: 7, title: 'Research' },
        { id: 9, title: 'Docs' },
      ];
    },
  } as unknown as ChromeAdapter;
  await captureWindow(adapter, 1);
  expect(calls).toBe(1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd extension && npx jest src/shared/engine/capture.test.ts`
Expected: FAIL — `groupTitle` is `undefined` on every tab, because nothing maps `groupId` to a title.

- [ ] **Step 3: Extend the adapter**

Replace `extension/src/shared/chromeAdapter.ts` entirely:

```ts
export interface CapturedGroup {
  id: number;
  title: string;
}

export interface CapturedChromeTab {
  title: string;
  url: string;
  favIconUrl?: string;
  /** chrome.tabGroups.TAB_GROUP_ID_NONE (-1) when the tab is not in a group. */
  groupId: number;
}

export interface ChromeAdapter {
  queryWindowTabs(windowId: number): Promise<CapturedChromeTab[]>;
  queryWindowGroups(windowId: number): Promise<CapturedGroup[]>;
}

export const chromeAdapter: ChromeAdapter = {
  queryWindowTabs: async (windowId) => {
    const tabs = await chrome.tabs.query({ windowId });
    return tabs.map((t) => ({
      title: t.title ?? t.url ?? '',
      url: t.url ?? '',
      favIconUrl: t.favIconUrl ?? undefined,
      groupId: t.groupId ?? chrome.tabGroups.TAB_GROUP_ID_NONE,
    }));
  },
  queryWindowGroups: async (windowId) => {
    const groups = await chrome.tabGroups.query({ windowId });
    return groups.map((g) => ({ id: g.id, title: g.title ?? '' }));
  },
};
```

- [ ] **Step 4: Build the title map once in captureWindow**

Replace `extension/src/shared/engine/capture.ts`:

```ts
import { CapturedTab } from '../types';
import { ChromeAdapter } from '../chromeAdapter';

export async function captureWindow(
  adapter: ChromeAdapter,
  windowId: number,
): Promise<CapturedTab[]> {
  const raw = await adapter.queryWindowTabs(windowId);
  const titlesByGroupId = await groupTitles(adapter, windowId);
  const seen = new Set<string>();
  const out: CapturedTab[] = [];
  for (const t of raw) {
    if (!/^https?:\/\//.test(t.url) || seen.has(t.url)) continue;
    seen.add(t.url);
    const groupTitle = titlesByGroupId.get(t.groupId);
    out.push({
      title: t.title || t.url,
      url: t.url,
      favIconUrl: t.favIconUrl ?? undefined,
      ...(groupTitle ? { groupTitle } : {}),
    });
  }
  return out;
}

/**
 * A failed read must not fail a capture that used to work: the tabs still get
 * synced, they just land in the ungrouped group.
 */
async function groupTitles(
  adapter: ChromeAdapter,
  windowId: number,
): Promise<Map<number, string>> {
  try {
    const groups = await adapter.queryWindowGroups(windowId);
    const map = new Map<number, string>();
    for (const g of groups) if (g.title) map.set(g.id, g.title);
    return map;
  } catch {
    return new Map();
  }
}
```

Note the `...(groupTitle ? { groupTitle } : {})` spread: it leaves the key **absent** rather than present-and-`undefined`, which is what the "untitled group" test asserts.

- [ ] **Step 5: Run test to verify it passes**

Run: `cd extension && npx jest src/shared/engine/capture.test.ts`
Expected: PASS, 7 tests (3 pre-existing + 4 new).

- [ ] **Step 6: Prove the "once per capture" test can fail**

Temporarily move the `await groupTitles(...)` call **inside** the `for` loop in `capture.ts`, re-run, confirm the test fails with `expected 3 to be 1`, then move it back out and re-run to confirm green.
Expected: the mutation fails the test. If it does not, the test pins nothing — fix the test before continuing.

- [ ] **Step 7: Run the whole extension suite and typecheck**

Run: `cd extension && npx jest && npx tsc --noEmit`
Expected: all suites PASS, tsc exit 0.

- [ ] **Step 8: Commit**

```bash
git add extension/src/shared/chromeAdapter.ts extension/src/shared/engine/capture.ts extension/src/shared/engine/capture.test.ts
git commit -m "feat(capture): read Chrome group titles into each captured tab"
```

---

### Task 3: Resolve and create a group by name on the backend

**Files:**
- Modify: `backend/src/sync/sync.service.ts:21-74`
- Test: `backend/test/sync.e2e-spec.ts`

**Interfaces:**
- Consumes: `SyncTabInput.groupTitle?` (Task 1).
- Produces: a `resolveGroup(name)` closure declared **inside** the existing `$transaction` callback. Note the shape: a local closure, not a private method — the codebase never imports the `Prisma` namespace, so typing a `tx` parameter would need a new import for no benefit, and `tx` is already inferred inside the callback. New tabs land in the group matching `groupTitle`, or in `Synced` when absent.

- [ ] **Step 1: Write the failing tests**

Append to `backend/test/sync.e2e-spec.ts`:

```ts
  it('files a tab with groupTitle into a group of that name and reuses it across syncs', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Group resolution' });
    const sid = sess.body.id;

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://ga.example.com', groupTitle: 'Research' }] })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'B', url: 'https://gb.example.com', groupTitle: 'Research' }] })
      .expect(200);

    const after = await request(app.getHttpServer())
      .get(`/sessions/${sid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    // One group, not two: the second sync reused the group the first one created.
    expect(after.body.groups.map((g: { name: string }) => g.name)).toEqual(['Research']);
    expect(after.body.groups[0].tabs).toHaveLength(2);
  });

  it('reuses a group that already exists in the session instead of creating a second one', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Reuse' });
    const sid = sess.body.id;
    const grp = await request(app.getHttpServer())
      .post(`/sessions/${sid}/groups`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Research' });

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://reuse.example.com', groupTitle: 'Research' }] })
      .expect(200);

    const after = await request(app.getHttpServer())
      .get(`/sessions/${sid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(after.body.groups).toHaveLength(1);
    expect(after.body.groups[0].id).toBe(grp.body.id);
  });

  it('ungrouped tabs still land in Synced when other tabs are grouped', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Mixed' });
    const sid = sess.body.id;

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        tabs: [
          { title: 'A', url: 'https://ma.example.com', groupTitle: 'Research' },
          { title: 'B', url: 'https://mb.example.com' },
        ],
      })
      .expect(200);

    const after = await request(app.getHttpServer())
      .get(`/sessions/${sid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const names = after.body.groups.map((g: { name: string }) => g.name).sort();
    expect(names).toEqual(['Research', 'Synced']);
    const ungrouped = after.body.groups.find((g: { name: string }) => g.name === 'Synced');
    expect(ungrouped.tabs.map((t: any) => t.url)).toEqual(['https://mb.example.com']);
  });

  it('treats an empty groupTitle as ungrouped rather than creating a group named empty', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Empty title' });
    const sid = sess.body.id;

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://empty.example.com', groupTitle: '' }] })
      .expect(200);

    const after = await request(app.getHttpServer())
      .get(`/sessions/${sid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(after.body.groups.map((g: { name: string }) => g.name)).toEqual(['Synced']);
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && npm run test:e2e -- sync`
Expected: FAIL. Every grouped tab currently lands in `Synced`, so the first test sees `['Research', 'Synced']` instead of `['Research']`.

- [ ] **Step 3: Resolve the group per tab**

In `backend/src/sync/sync.service.ts`, delete the `syncGroup` line (41) and replace the whole `$transaction` callback (lines 45–65) with:

```ts
    await this.prisma.$transaction(async (tx) => {
      // A group is identified by its name inside one session. Two sessions may
      // each have a "Research"; that is not a collision.
      const cache = new Map<string, { id: string }>(
        existingGroups.map((g) => [g.name, { id: g.id }]),
      );
      const resolveGroup = async (name: string): Promise<{ id: string }> => {
        const hit = cache.get(name);
        if (hit) return hit;
        const found = await tx.group.findFirst({ where: { sessionId, name } });
        const group = found ?? (await tx.group.create({ data: { sessionId, name } }));
        cache.set(name, group);
        return group;
      };

      // upsert-light: the URL already exists → update title/favIconUrl (do not create a new row)
      for (const t of refreshed) {
        const saved = existingByUrl.get(t.url)!;
        if (saved.title !== t.title || t.favIconUrl !== undefined) {
          await tx.tab.update({
            where: { id: saved.id },
            data: { title: t.title, favIconUrl: t.favIconUrl ?? null },
          });
        }
      }
      for (const t of toAdd) {
        const group = await resolveGroup(t.groupTitle || 'Synced');
        const tab = await tx.tab.create({
          // Explicit shape, not {...t}: groupTitle is not a column on Tab and
          // Prisma rejects the unknown field.
          data: { title: t.title, url: t.url, favIconUrl: t.favIconUrl ?? null, groupId: group.id },
        });
        created.push(tab);
      }
    });
```

- [ ] **Step 4: Verify the cache cannot serve a stale group**

`existingGroups` was fetched before the transaction, so the cache starts from what the session had. A group created by a **concurrent** sync would be invisible to it and `findFirst` would return null, creating a second group with the same name. That is the same race the pre-existing `Synced` lookup has, so it is not a regression — but confirm the behaviour rather than assuming it, and if it matters, note it in `docs/decisions.md` in Task 8. Do not add locking in this round.

- [ ] **Step 5: Run test to verify it passes**

Run: `cd backend && npm run test:e2e -- sync`
Expected: PASS. The pre-existing test at line 66 (`names` equals `['Old group', 'Synced']`) must still pass — it sends no `groupTitle`, so everything goes to `Synced` as before.

- [ ] **Step 6: Run the full backend suite**

Run: `cd backend && npm test && npm run test:e2e && npx tsc --noEmit`
Expected: all PASS, tsc exit 0.

- [ ] **Step 7: Commit**

```bash
git add backend/src/sync/sync.service.ts backend/test/sync.e2e-spec.ts
git commit -m "feat(sync): file new tabs into the group matching their Chrome group title"
```

---

### Task 4: Move a tab the user moved in Chrome

**Files:**
- Modify: `extension/src/shared/engine/merge.ts:1-32`
- Modify: `extension/src/background/handlers.ts:138-141`
- Test: `extension/src/shared/engine/merge.test.ts`

**Interfaces:**
- Consumes: `CapturedTab.groupTitle?` (Task 1).
- Produces: `mergeTabs(existing, incoming)` returns `{ toAdd, toRefresh, toMove, duplicates }` where `toMove: CapturedTab[]` holds existing tabs whose group changed. `ExistingTab` gains `groupName?: string` — the name of the group the tab sits in **in the backend**, read from the session.

This is the Review Focus #1 task. Without it the feature silently does nothing for the case the user asked for.

- [ ] **Step 1: Write the failing tests**

Append to `extension/src/shared/engine/merge.test.ts`:

```ts
test('a tab moved to another Chrome group is queued for a move even when nothing else changed', () => {
  const existing = [{ url: 'https://a.com', title: 'A', groupName: 'Old' }];
  const incoming = [{ title: 'A', url: 'https://a.com', groupTitle: 'New' }];
  const { toMove } = mergeTabs(existing, incoming);
  expect(toMove.map((t) => t.url)).toEqual(['https://a.com']);
});

test('a tab whose group did not change is not queued for a move', () => {
  const existing = [{ url: 'https://a.com', title: 'A', groupName: 'Research' }];
  const incoming = [{ title: 'A', url: 'https://a.com', groupTitle: 'Research' }];
  expect(mergeTabs(existing, incoming).toMove).toEqual([]);
});

test('a tab that became ungrouped in Chrome is not moved', () => {
  const existing = [{ url: 'https://a.com', title: 'A', groupName: 'Research' }];
  const incoming = [{ title: 'A', url: 'https://a.com' }];
  expect(mergeTabs(existing, incoming).toMove).toEqual([]);
});

test('toMove carries the new group title so the backend knows where to put it', () => {
  const existing = [{ url: 'https://a.com', title: 'A', groupName: 'Old' }];
  const incoming = [{ title: 'A', url: 'https://a.com', groupTitle: 'Docs' }];
  expect(mergeTabs(existing, incoming).toMove[0].groupTitle).toBe('Docs');
});

test('a new tab in a group is added, not moved', () => {
  const { toAdd, toMove } = mergeTabs([], [
    { title: 'A', url: 'https://a.com', groupTitle: 'Research' },
  ]);
  expect(toAdd.map((t) => t.url)).toEqual(['https://a.com']);
  expect(toMove).toEqual([]);
});

test('a tab that both moved and changed title is sent once, never in both buckets', () => {
  const existing = [{ url: 'https://a.com', title: 'Old title', groupName: 'Old' }];
  const incoming = [{ title: 'New title', url: 'https://a.com', groupTitle: 'Docs' }];
  const { toRefresh, toMove } = mergeTabs(existing, incoming);
  expect(toRefresh.map((t) => t.url)).toEqual(['https://a.com']);
  expect(toMove).toEqual([]);
});

test('a refreshed tab carries groupTitle so the backend moves it too', () => {
  const existing = [{ url: 'https://a.com', title: 'Old title', groupName: 'Old' }];
  const incoming = [{ title: 'New title', url: 'https://a.com', groupTitle: 'Docs' }];
  expect(mergeTabs(existing, incoming).toRefresh[0].groupTitle).toBe('Docs');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd extension && npx jest src/shared/engine/merge.test.ts`
Expected: FAIL — `mergeTabs` returns no `toMove`, so it is `undefined`.

- [ ] **Step 3: Add groupName to ExistingTab and compute toMove**

Replace `extension/src/shared/engine/merge.ts`:

```ts
import { CapturedTab } from '../types';

export interface ExistingTab {
  url: string;
  title: string;
  favIconUrl?: string;
  /** Name of the backend group this tab currently sits in. */
  groupName?: string;
  /** Chrome group title for this tab, when it is in one. */
  groupTitle?: string;
}

export function mergeTabs(
  existing: ExistingTab[],
  incoming: CapturedTab[],
): {
  toAdd: CapturedTab[];
  toRefresh: ExistingTab[];
  toMove: CapturedTab[];
  duplicates: number;
} {
  const byUrl = new Map(existing.map((t) => [t.url, t] as const));
  const toAdd: CapturedTab[] = [];
  const toRefresh: ExistingTab[] = [];
  const toMove: CapturedTab[] = [];
  let duplicates = 0;
  for (const t of incoming) {
    const saved = byUrl.get(t.url);
    if (!saved) {
      byUrl.set(t.url, { url: t.url, title: t.title, favIconUrl: t.favIconUrl, groupName: t.groupTitle });
      toAdd.push(t);
      continue;
    }
    // A move is a change the title/favicon diff cannot see: the user dragged the
    // tab to another group and left everything else alone.
    const groupChanged = !!t.groupTitle && saved.groupName !== t.groupTitle;
    const metaChanged =
      saved.title !== t.title || (saved.favIconUrl ?? null) !== (t.favIconUrl ?? null);
    if (!groupChanged && !metaChanged) {
      duplicates++;
      continue;
    }
    byUrl.set(t.url, { url: t.url, title: t.title, favIconUrl: t.favIconUrl, groupName: t.groupTitle });
    // Exactly one bucket per tab. A tab that both moved and changed title goes to
    // toRefresh carrying groupTitle, which the backend treats as a move too — so
    // no URL is ever sent twice and the `duplicates` count stays honest.
    if (metaChanged) {
      toRefresh.push({ url: t.url, title: t.title, favIconUrl: t.favIconUrl, groupTitle: t.groupTitle });
    } else {
      toMove.push(t);
    }
  }
  return { toAdd, toRefresh, toMove, duplicates };
}
```

- [ ] **Step 4: Send groupName from the session, and the toMove list to the backend**

`extension/src/background/handlers.ts`, at line 138–141 in the `CAPTURE_NOW` case, replace:

```ts
        const existing = session.groups.flatMap((g) =>
          g.tabs.map((t) => ({ url: t.url, title: t.title, favIconUrl: t.favIconUrl })),
        );
        const { toAdd, toRefresh } = mergeTabs(existing, tabs);
        try {
          const result = await client.syncMerge(token, sessionId, [...toAdd, ...toRefresh]);
```

with:

```ts
        const existing = session.groups.flatMap((g) =>
          g.tabs.map((t) => ({
            url: t.url,
            title: t.title,
            favIconUrl: t.favIconUrl,
            groupName: g.name,
          })),
        );
        const { toAdd, toRefresh, toMove } = mergeTabs(existing, tabs);
        try {
          const result = await client.syncMerge(token, sessionId, [...toAdd, ...toRefresh, ...toMove]);
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd extension && npx jest src/shared/engine/merge.test.ts src/background`
Expected: PASS. If a background test fails on an exact `syncMerge` argument list, update the expectation to include the moved tab — that is the assertion doing its job.

- [ ] **Step 6: Prove the headline test can fail**

Temporarily delete the `if (t.groupTitle && saved.groupName !== t.groupTitle)` block from `merge.ts`, re-run, confirm `a tab moved to another Chrome group is queued for a move even when nothing else changed` fails, then restore it and re-run.
Expected: the mutation fails the test. A pure move that is not detected is the exact bug this task exists to prevent.

- [ ] **Step 7: Run the whole extension suite and typecheck**

Run: `cd extension && npx jest && npx tsc --noEmit`
Expected: all PASS, tsc exit 0.

- [ ] **Step 8: Commit**

```bash
git add extension/src/shared/engine/merge.ts extension/src/shared/engine/merge.test.ts extension/src/background/handlers.ts
git commit -m "feat(capture): queue tabs the user moved between Chrome groups"
```

---

### Task 5: Apply the move on the backend

**Files:**
- Modify: `backend/src/sync/sync.service.ts:28-65`
- Modify: `backend/src/sync/sync.controller.ts:42`
- Test: `backend/test/sync.e2e-spec.ts`

**Interfaces:**
- Consumes: the `resolveGroup` closure (Task 3); the payload may now repeat a URL for a tab that both moved and was refreshed.
- Produces: `syncTabs` moves an existing tab when its `groupTitle` names a different group. Also fixes the now-inaccurate `@ApiOperation` summary.

- [ ] **Step 1: Write the failing tests**

Append to `backend/test/sync.e2e-spec.ts`:

```ts
  it('moves an existing tab into the group its Chrome group title names', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Move' });
    const sid = sess.body.id;

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://move.example.com', groupTitle: 'Old' }] })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://move.example.com', groupTitle: 'New' }] })
      .expect(200);

    const after = await request(app.getHttpServer())
      .get(`/sessions/${sid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const inNew = after.body.groups.find((g: { name: string }) => g.name === 'New');
    expect(inNew.tabs.map((t: any) => t.url)).toEqual(['https://move.example.com']);
    const inOld = after.body.groups.find((g: { name: string }) => g.name === 'Old');
    expect(inOld.tabs).toHaveLength(0);
  });

  it('does not move a tab when the group title is unchanged', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'No move' });
    const sid = sess.body.id;

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://nomove.example.com', groupTitle: 'Research' }] })
      .expect(200);

    const res = await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://nomove.example.com', groupTitle: 'Research' }] })
      .expect(200);

    // Still one tab, still one group: the second sync was a pure duplicate.
    expect(res.body).toEqual({ added: 0, duplicates: 1, total: 1 });
    const after = await request(app.getHttpServer())
      .get(`/sessions/${sid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(after.body.groups).toHaveLength(1);
  });

  it('two sessions may each hold a group with the same name', async () => {
    const one = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'One' });
    const two = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Two' });

    for (const s of [one, two]) {
      await request(app.getHttpServer())
        .post(`/sessions/${s.body.id}/sync`)
        .set('Authorization', `Bearer ${token}`)
        .send({ tabs: [{ title: 'A', url: 'https://shared.example.com', groupTitle: 'Research' }] })
        .expect(200);
    }

    const a = await request(app.getHttpServer())
      .get(`/sessions/${one.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const b = await request(app.getHttpServer())
      .get(`/sessions/${two.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(a.body.groups.map((g: { name: string }) => g.name)).toEqual(['Research']);
    expect(b.body.groups.map((g: { name: string }) => g.name)).toEqual(['Research']);
    expect(a.body.groups[0].tabs).toHaveLength(1);
  });

  it('never deletes or moves a tab that is not in the capture', async () => {
    const sess = await request(app.getHttpServer())
      .post('/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Closed tab' });
    const sid = sess.body.id;

    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        tabs: [
          { title: 'A', url: 'https://open.example.com', groupTitle: 'Research' },
          { title: 'B', url: 'https://closed.example.com', groupTitle: 'Research' },
        ],
      })
      .expect(200);

    // B is closed in Chrome, so it is absent from the next capture.
    await request(app.getHttpServer())
      .post(`/sessions/${sid}/sync`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tabs: [{ title: 'A', url: 'https://open.example.com', groupTitle: 'Docs' }] })
      .expect(200);

    const after = await request(app.getHttpServer())
      .get(`/sessions/${sid}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const research = after.body.groups.find((g: { name: string }) => g.name === 'Research');
    expect(research.tabs.map((t: any) => t.url)).toEqual(['https://closed.example.com']);
    expect(after.body.groups.flatMap((g: any) => g.tabs)).toHaveLength(2);
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && npm run test:e2e -- sync`
Expected: FAIL on the first test — the tab stays in `Old` because `refreshed` only updates title and favIconUrl.

- [ ] **Step 3: Track the current group of each existing tab**

In `backend/src/sync/sync.service.ts`, replace the `existingByUrl` construction (lines 28–31):

```ts
    const existingByUrl = new Map<
      string,
      { id: string; title: string; groupId: string; groupName: string }
    >();
    for (const g of existingGroups) {
      for (const t of g.tabs)
        existingByUrl.set(t.url, { id: t.id, title: t.title, groupId: t.groupId, groupName: g.name });
    }
```

- [ ] **Step 4: Move an existing tab when its group title names a different group**

Inside the same `$transaction` callback, insert a move pass **before** the `refreshed` loop that Task 3 wrote:

```ts
      for (const t of refreshed) {
        const saved = existingByUrl.get(t.url)!;
        const target = t.groupTitle;
        if (target && target !== saved.groupName) {
          await tx.tab.update({
            where: { id: saved.id },
            data: { groupId: (await resolveGroup(target)).id },
          });
        }
      }
```

Note the move is guarded on `target` being truthy, and that it compares against `saved.groupName` (the **backend** group the tab is actually in) rather than trusting the client's word. Two consequences, both intentional: a tab that **left** its Chrome group is not dragged back to `Synced`, and a tab buffered before this feature shipped (no `groupTitle`) is never moved.

- [ ] **Step 5: Fix the now-inaccurate API summary**

`backend/src/sync/sync.controller.ts:42`, replace the `@ApiOperation` line. The old text says the endpoint is append-only, which stopped being true in Task 3 when new tabs could land in a group other than `Synced`:

```ts
  @ApiOperation({
    summary:
      'Merge tabs into a session. Creates tabs that are new, refreshes title/favIconUrl on known ones, files each new or moved tab into the group named by its groupTitle (Synced when absent). Never deletes tabs.',
  })
```

- [ ] **Step 6: Run test to verify it passes**

Run: `cd backend && npm run test:e2e -- sync`
Expected: PASS. The pre-existing test at line 117 (`{ added: 0, duplicates: 3, total: 5 }`) must still pass — it sends no `groupTitle`, so nothing is moved.

- [ ] **Step 7: Prove the move test can fail**

Temporarily change the move guard to `if (false)`, re-run, confirm `moves an existing tab into the group its Chrome group title names` fails, then restore it and re-run.
Expected: the mutation fails the test.

- [ ] **Step 8: Run the full backend suite**

Run: `cd backend && npm test && npm run test:e2e && npx tsc --noEmit`
Expected: all PASS, tsc exit 0.

- [ ] **Step 9: Commit**

```bash
git add backend/src/sync/sync.service.ts backend/src/sync/sync.controller.ts backend/test/sync.e2e-spec.ts
git commit -m "feat(sync): move an existing tab when its Chrome group title changed"
```

---

### Task 6: Carry `groupTitle` through the offline buffer

**Files:**
- Modify: `extension/src/background/handlers.ts:155` and `:198-199`
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `toMove` from `mergeTabs` (Task 4).
- Produces: both the `pushBuffer` fallback and the flush-alarm path send `[...toAdd, ...toRefresh, ...toMove]`, so a tab queued while offline and synced minutes later still lands in its Chrome group.

- [ ] **Step 1: Write the failing test**

The file-level mock at `handlers.test.ts:4-12` stubs the adapter with three tabs and **no** `queryWindowGroups`, and the mocked `getSession` (line 19) returns a group `G` with no tabs. Add both a group-aware adapter mock and this test at the end of the file:

```ts
test('CAPTURE_NOW queues a moved tab with its groupTitle when the sync is offline', async () => {
  const { chromeAdapter } = jest.requireMock('../shared/chromeAdapter');
  (chromeAdapter.queryWindowTabs as jest.Mock).mockResolvedValue([
    { title: 'A', url: 'https://a.com', groupId: -1 },
    { title: 'B', url: 'https://b.com', groupId: 7 },
  ]);
  (chromeAdapter.queryWindowGroups as jest.Mock).mockResolvedValue([
    { id: 7, title: 'Docs' },
  ]);

  const { apiClientFor } = jest.requireMock('../shared/apiClient');
  const client = apiClientFor('http://localhost:3000');
  // The session already holds b.com inside a differently named group, so the
  // only thing to send for it is a move.
  (client.getSession as jest.Mock).mockResolvedValue({
    id: 's1',
    name: 'S1',
    updatedAt: 0,
    groups: [{ id: 'g', name: 'Old', tabs: [{ url: 'https://b.com', title: 'B' }] }],
  });
  (client.syncMerge as jest.Mock).mockRejectedValue({ kind: 'network' });

  const res = await handleMessage({ type: 'CAPTURE_NOW', sessionId: 's1' });
  expect(res).toEqual({ ok: false, error: 'queued-offline' });

  const { getBuffer } = jest.requireMock('../shared/storage');
  const buf = await getBuffer();
  const moved = buf[0].tabs.find((t: any) => t.url === 'https://b.com');
  expect(moved.groupTitle).toBe('Docs');
});
```

The test reaches `groupTitle` only if the move list survives all the way into `pushBuffer`, which is exactly what the buffer path drops today.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd extension && npx jest src/background/handlers.test.ts`
Expected: FAIL — the queued list omits the moved tab.

- [ ] **Step 3: Include toMove in both paths**

`extension/src/background/handlers.ts` line 155:

```ts
          if (e.kind === 'auth') await clearToken();
          return { ok: false, error: e.kind === 'auth' ? 'session-expired' : 'queued-offline' };
```

preceded by changing the `pushBuffer` line to:

```ts
          await pushBuffer({
            sessionId,
            tabs: [...toAdd, ...toRefresh, ...toMove],
            queuedAt: Date.now(),
          });
```

And at lines 198–199, the flush path:

```ts
        const { toAdd, toRefresh, toMove } = mergeTabs(existing, head.tabs);
        await client.syncMerge(token, head.sessionId, [...toAdd, ...toRefresh, ...toMove]);
```

The `existing` list in the flush path also needs `groupName: g.name`, exactly as in Task 4 Step 4.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd extension && npx jest src/background/handlers.test.ts`
Expected: PASS.

- [ ] **Step 5: Run the whole extension suite and typecheck**

Run: `cd extension && npx jest && npx tsc --noEmit`
Expected: all PASS, tsc exit 0.

- [ ] **Step 6: Commit**

```bash
git add extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "fix(capture): keep groupTitle when queueing a tab for an offline sync"
```

---

### Task 7: Prove it end to end in a real browser

**Files:**
- Modify: `extension/e2e/restore.spec.ts` (add a test)

**Interfaces:**
- Consumes: everything from Tasks 1–6.
- Produces: the only test that proves the whole chain — a real Chrome group, a real service worker, a real HTTP request, a real backend row.

- [ ] **Step 1: Write the test**

Append to `extension/e2e/restore.spec.ts`. The fixture URLs are already open in a real window by the time this test runs, and `api()` / the persistent-context block above are reused verbatim:

```ts
  test('a Chrome group survives capture into the backend session, and a move follows it', async () => {
    const uid = Date.now();
    const email = `e2e_group_${uid}@test.com`;
    const password = 'password123';

    const reg = await api('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    const token = (reg.body as { accessToken: string }).accessToken;
    const auth = { Authorization: `Bearer ${token}` };

    const sess = await api('/sessions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ name: 'E2E group session' }),
    });
    const sessionId = (sess.body as { id: string }).id;

    const dist = path.resolve(__dirname, '../dist');
    const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-e2e-grp-'));
    const context: BrowserContext = await chromium.launchPersistentContext(
      profileDir,
      {
        channel: 'chromium',
        headless: false,
        args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
        viewport: { width: 1280, height: 800 },
      },
    );
    try {
      const [sw] = context.serviceWorkers();
      const worker = sw ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }));
      const extId = new URL(worker.url()).host;

      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${extId}/src/popup/index.html`);
      const loginRes = await popup.evaluate(async ({ email, password }) => {
        return await new Promise((resolve) => {
          chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, (res: any) =>
            resolve(res),
          );
        });
      }, { email, password });
      expect(loginRes).toMatchObject({ ok: true });

      const tabs = [] as Awaited<ReturnType<typeof context.newPage>>[];
      for (const t of FIXTURE) tabs.push(await context.newPage());
      for (let i = 0; i < FIXTURE.length; i++) await tabs[i].goto(FIXTURE[i].url);

      // Real Chrome group ids, resolved from the window the pages live in.
      const { windowId, tabIds } = await popup.evaluate(async () => {
        const w = await chrome.windows.getCurrent();
        const t = await chrome.tabs.query({ windowId: w.id });
        return {
          windowId: w.id ?? -1,
          tabIds: t.filter((x) => x.url && x.url.includes('example.com')).map((x) => x.id!),
        };
      });
      expect(tabIds).toHaveLength(FIXTURE.length);

      // CORRECTED in Task 8: the block that was here called
      // `chrome.tabGroups.create({ windowId })` twice. That method does not exist -
      // `chrome.tabGroups` exposes only get, move, query and update - and Chrome
      // destroys a group whose last tab leaves, so a group cannot be made empty first
      // and filled later either. A group comes into existence through
      // `chrome.tabs.group({ tabIds })` and is titled with
      // `chrome.tabGroups.update(g, { title })`. Verified against the official docs by
      // two reviewers; this is how the shipped test in `extension/e2e/restore.spec.ts`
      // had to be written instead. (The separate "empty Docs group" and "put the tab
      // into Research" blocks were removed with it: Research is made by grouping the
      // tab, so both had become impossible/no-ops.)
      const researchId = await popup.evaluate(async ({ tabId }) => {
        const g = await chrome.tabs.group({ tabIds: [tabId] });
        await chrome.tabGroups.update(g, { title: 'Research' });
        return g;
      }, { tabId: tabIds[0] });

      const captured = await popup.evaluate(async ({ sessionId }) => {
        return await new Promise((resolve) => {
          chrome.runtime.sendMessage({ type: 'CAPTURE_NOW', sessionId } as any, (res: any) => resolve(res));
        });
      }, { sessionId });
      expect(captured).toMatchObject({ ok: true });

      const afterSync = (await api(`/sessions/${sessionId}`, { headers: auth })).body as {
        groups: { name: string; tabs: { url: string }[] }[];
      };
      const names = afterSync.groups.map((g) => g.name);
      expect(names, 'the Chrome group title must reach the backend').toContain('Research');
      expect(names, 'an ungrouped tab still lands in Synced').toContain('Synced');
      const research = afterSync.groups.find((g) => g.name === 'Research')!;
      expect(research.tabs.map((t) => t.url)).toEqual([FIXTURE[0].url]);
      const synced = afterSync.groups.find((g) => g.name === 'Synced')!;
      expect(synced.tabs.map((t) => t.url)).toEqual([FIXTURE[1].url, FIXTURE[2].url]);

      // Now drag the same tab to the other Chrome group and sync again. This is
      // the case the title/favicon diff cannot see: nothing about the tab changed.
      const docsId = await popup.evaluate(async ({ tabId }) => {
        const g = await chrome.tabs.group({ tabIds: [tabId] });
        await chrome.tabGroups.update(g, { title: 'Docs' });
        return g;
      }, { tabId: tabIds[0] });
      await popup.evaluate(async ({ sessionId }) => {
        return await new Promise((resolve) => {
          chrome.runtime.sendMessage({ type: 'CAPTURE_NOW', sessionId } as any, (res: any) => resolve(res));
        });
      }, { sessionId });

      const afterMove = (await api(`/sessions/${sessionId}`, { headers: auth })).body as {
        groups: { name: string; tabs: { url: string }[] }[];
      };
      const docs = afterMove.groups.find((g) => g.name === 'Docs')!;
      expect(docs, 'the move must create the Docs group').toBeDefined();
      expect(docs.tabs.map((t) => t.url)).toEqual([FIXTURE[0].url]);
      const oldResearch = afterMove.groups.find((g) => g.name === 'Research')!;
      expect(oldResearch.tabs).toHaveLength(0);
    } finally {
      await context.close();
      rmSync(profileDir, { recursive: true, force: true });
    }
  });
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd extension && npm run build && npx playwright test e2e/restore.spec.ts`
Expected: FAIL before the implementation tasks are in place; PASS with them. If it passes against no implementation, the test is not exercising the path — check that step 3 really reads the backend rather than a mock.

- [ ] **Step 3: Run the whole E2E suite**

Run: `cd extension && npx playwright test`
Expected: all specs PASS (the pre-existing 7 plus this one).

- [ ] **Step 4: Commit**

```bash
git add extension/e2e/restore.spec.ts
git commit -m "test(e2e): a Chrome group survives capture into the backend session"
```

---

### Task 8: Docs

**Files:**
- Modify: `docs/decisions.md` (add P2b rows)
- Modify: `docs/superpowers/plans/2026-10-01-feature-roadmap.md` (close the P2b line)
- Modify: `AGENTS.md` (History block + Owed item 5)
- Modify: `docs/superpowers/specs/2026-10-02-capture-grouping-design.md` (correct the `mergeTabs` claim)

**Interfaces:**
- Consumes: the final verified test counts from Tasks 1–7.
- Produces: the record. Nothing else reads these, which is why they are the last task.

- [ ] **Step 1: Correct the spec's wrong claim**

`docs/superpowers/specs/2026-10-02-capture-grouping-design.md` says "`mergeTabs` is unchanged in shape: dedupe is still by URL". That is false and it is the assumption that would have shipped the feature broken. Replace that bullet with:

```markdown
4. `mergeTabs` gains a `toMove` bucket. The spec originally claimed it was unchanged,
   which was wrong: it only queues a refresh when the title or favicon changed, so a
   tab the user dragged into another group with nothing else edited looked like a
   duplicate and was dropped before the request was even built.
```

- [ ] **Step 2: Add the decisions**

Add rows to `docs/decisions.md` recording: P2b-D1 (title only, no colour), P2b-D2 (identity is the title within a session), P2b-D3 (moves are scoped to tabs in the capture; sync is no longer append-only), P2b-D4 (ungrouped → `Synced`), P2b-D5 (no setting), and P2b-D6 (the `mergeTabs` change above — the one that made the feature work).

- [ ] **Step 3: Close the roadmap line**

In `docs/superpowers/plans/2026-10-01-feature-roadmap.md`, replace the P2b open item under the P2 section with a one-line note that it shipped, and keep the correction-history note — the wrong version is part of the record, same as the earlier rewrite.

- [ ] **Step 4: Write the AGENTS.md history**

Append a `History of the P2b capture-side grouping round` block to the root `AGENTS.md` with: the commits, the real test counts, the `mergeTabs` discovery (a pure move was invisible to the existing diff), the response-shape constraint that forbade a `moved` counter, and the `tabGroups.query` degradation rule. Then update Owed item 5 so P2b is no longer listed as open.

- [ ] **Step 5: Verify the English guard**

Run: `node scripts/check-english.mjs` then `node scripts/check-english.test.mjs`
Expected: guard reports 0 violations; the self-test passes. If the self-test reports broken rules, that is the knock-on effect of a dirty tree, not a broken guard.

- [ ] **Step 6: Final full verification**

Run, reading every output:

```bash
cd extension && npx jest && npx tsc --noEmit && npm run build && npx playwright test
cd ../backend && npm test && npm run test:e2e && npx tsc --noEmit
cd .. && node scripts/check-english.mjs
```

Expected: every suite PASS, both typechecks exit 0, build succeeds, guard clean. `ai-service` is untouched this round — do not run it and do not claim a count for it.

- [ ] **Step 7: Commit**

```bash
git add docs/decisions.md docs/superpowers/plans/2026-10-01-feature-roadmap.md docs/superpowers/specs/2026-10-02-capture-grouping-design.md AGENTS.md
git commit -m "docs: record the capture-side grouping round"
```
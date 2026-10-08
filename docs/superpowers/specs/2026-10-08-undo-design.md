# Backend Undo Subsystem (P5 Phase 1) — Design

**Date:** 2026-10-08 (revised 2026-10-08 after the whole-document review)  
**Status:** Approved by user (design sections and decisions) before writing  
**Plan:** `docs/superpowers/plans/2026-10-08-undo.md`  
**Roadmap:** `docs/superpowers/plans/2026-10-01-feature-roadmap.md` — P5

---

## Goal

"Nothing that mutates the tab list is irreversible."  
Provide a robust, transactionally consistent audit and undo mechanism for destructive database operations (`tab-delete` and `split`). Support querying recent operations (`GET /operations?limit=20`) and atomically inverting them (`POST /operations/:id/undo`), preventing duplicate undos with HTTP 409 Conflict, logging undos themselves to enable redo, and automatically pruning entries past 30 days.

---

## Context (What Exists Today)

- **Tabs deletion** (`backend/src/tabs/tabs.service.ts`):  
  `DELETE /tabs/:id` deletes the tab directly via `prisma.tab.delete({ where: { id } })`, answered with **204 No Content** (`@HttpCode(HttpStatus.NO_CONTENT)`), asserted by `test/tabs.e2e-spec.ts`. It is invoked both directly by user action (`TAB_DELETE` handler) and automatically by the extension's grace-period cleanup loop (`cleanupSession` → `planCleanup` in `engine/cleanup.ts`). Both call sites currently go through the same `apiClient.deleteTab(token, id)` with no discriminator.
- **Group split** (`backend/src/groups/groups.service.ts`):  
  `POST /groups/:id/split` clusters tabs via the external AI service (`POST /cluster`) or falls back to local keyword clustering. Today the group creations and tab reassignments are executed sequentially without an enclosing `$transaction`.
- **Database Schema** (`backend/prisma/schema.prisma`):  
  `Tab` carries `favIconUrl`, `lastAccessedAt`, `accessCount` (P3) and `embedding vector(384)`. Cascades exist from `Session` to `Group` to `Tab`. There is no history or audit log table.
- **Extension scope** (Roadmap P5):  
  The roadmap lists 6 kinds (`restore`, `close-to-save`, `split`, `dedupe-close`, `stale-close`, `tab-delete`). 4 of these (`dedupe-close`, `stale-close`, `close-to-save`, `restore`) are Chrome-only window mutations without corresponding backend database mutations. Phase 1 covers the two database-mutating kinds plus the one extension plumbing line that tells the backend whether a delete was user-initiated.

---

## Decisions

### P5-D1 — Backend subsystem plus one extension plumbing change in Phase 1
`OperationLog` model, transactional logging helper, `GET /operations?limit=20`, `POST /operations/:id/undo`, and retention pruning are implemented on the backend. The extension UI (toast notification and history panel) is a follow-up phase. The **only** extension code in Phase 1 is `source=cleanup` plumbing: `apiClient.deleteTab` gains an optional third argument and the grace-period cleanup loop passes `'cleanup'` (P5-D3 cannot work otherwise — see D3's reason).

**Reason:** Keeps the changes clean and verified at the database and API layer first, while still making the `source` parameter a real contract instead of dead API surface. Both sides change in the same round (B1).

### P5-D2 — Only database-mutating operations logged in Phase 1
Phase 1 logs **`tab-delete`** and **`split`**. The 4 Chrome-only actions (`dedupe-close`, `stale-close`, `close-to-save`, `restore`) do not touch the database and belong to client-side extension undo.

**Reason:** The backend cannot log or invert mutations that never hit its database.

### P5-D3 — Cleanup-driven tab deletions are excluded via `source=cleanup`, sent by the extension
`DELETE /tabs/:id` supports an optional query parameter `source` (`'user' | 'cleanup'`, defaulting to `'user'`). When `source === 'cleanup'`, the tab is deleted without creating an `OperationLog` row. The extension's `cleanupSession` (grace-period loop) is the only caller that sends `source=cleanup`; the `TAB_DELETE` handler keeps the default (no parameter).

**Reason:** Grace-period cleanup removes tabs the user closed in Chrome long ago. Undoing a cleanup deletion would resurrect a closed tab in the backend while closed in Chrome, leading to confusing phantom tabs. The parameter is only meaningful if the cleanup loop actually sends it, so the extension change ships in the same round (B1); an API parameter nobody sends is dead contract.

### P5-D4 — Atomic transaction requirement
Every mutating path writes its log row **in the same transaction** as the mutation via `prisma.$transaction`. For `split`, the external AI service HTTP request is made *outside* the transaction, and all group creations, tab updates, and the operation log creation are committed in a single transaction.

**Reason:** Guarantees that the database mutation and the log row never drift apart.

### P5-D5 — Second undo returns 409, enforced atomically inside the transaction
If an operation has already been undone, `POST /operations/:id/undo` returns **409 Conflict** with message `"Operation has already been undone"`. The guard is implemented as a conditional compare-and-set inside the same `$transaction` as the inverse — `updateMany({ where: { id, undone: false }, data: { undone: true, undoneAt } })` — and a `{ count: 0 }` result aborts the transaction with the 409.

**Reason:** A read-then-check (`findUnique` → `undone` flag) defeats under concurrency: two parallel undos both read `false` and both apply, which is precisely the "undo that half-applies" the roadmap names as the dangerous failure. The conditional update is atomic; the flag flip and the inverse commit or roll back together.

### P5-D6 — Undo is itself logged as kind `undo`; undo-of-undo (redo) is a direction toggle
When an operation is undone, the original operation row is marked `undone = true`, and a new `OperationLog` row of kind `undo` is created within the same transaction, carrying `{ targetOperationId, targetKind, redoPayload, direction }` where `redoPayload` is always the **forward** payload of the operation that owns the mutation (for an `undo` row, `op.payload.redoPayload`; for a forward row, `op.payload`) and `direction` records which of the two mutations that row itself performed.

The rule that keeps the chain consistent at any depth:

- Undoing a **forward** row (`tab-delete` / `split`) applies that row's payload as the **inverse** (re-create the tab / move tabs back and delete created groups).
- Undoing an **`undo`** row applies the **opposite of the direction that row recorded**: an `inverse` row re-applies forward, a `forward` row re-inverts.

Dispatch is exactly: forward-kind → inverse; `undo` with `direction === 'inverse'` → forward; `undo` with `direction === 'forward'` → inverse. Each undo row is written with the **opposite** direction of the operation it just performed, so the sequence of mutations alternates I, F, I, F at any depth.

Every row — including the `undo` rows — carries `undone` and is therefore itself protected by the 409 guard (D5).

**Reason:** Fulfills the roadmap requirement — *"undo is itself logged - so an undo can be undone"* — with a single rule instead of a second redo table. The `redoPayload` invariant (always the owner operation's forward payload) plus the recorded `direction` is what keeps arbitrary-depth chains invertible. A naive "undoing an undo always applies forward" toggle only works at depth 1: at depth ≥2 it re-runs the forward mutation again — for a split, recreating group ids that already exist → Prisma P2002 → 500, permanently sticking the chain. Found and fixed during the whole-branch review.

### P5-D7 — Split inverse never deletes a group that gained other tabs
Before deleting a created group, the inverse counts the tabs still in it (after the moved tabs have returned to the original group). If any created group still holds tabs, the whole undo aborts with **409 Conflict** (`"Cannot undo split: a created group now contains other tabs"`) and nothing is applied.

**Reason:** After a split, the sync or the user can file *new* tabs into a split-created group. Deleting that group cascades to those tabs — silent data loss performed by the "undo". The 409 keeps the undo truthful: it cannot restore the pre-split shape, so it says so instead of gambling.

### P5-D8 — Handling missing parent entities on inverse
When inverting `tab-delete`:

1. If the original group still exists, restore the tab into that group.
2. If the group was deleted but the session still exists, restore into the session's first available group (creating a `Restored` group if the session has none).
3. If the session itself was deleted, return **409 Conflict** (`"Cannot restore tab: parent session was deleted"`).

The `Restored` group is created **inside the transaction, after the 409 guard** (not on the pre-transaction resolve path), so a session-deleted 409 or any transaction failure can never leave an orphaned `Restored` group behind. Step 3 remains a pre-transaction read (it only decides 409).

When inverting `split`:

1. If the original group was deleted, return **409 Conflict** (`"Cannot undo split: original group was deleted"`).
2. Otherwise, move all tabs back and delete the created groups under the D7 rule.

The original-group existence check runs **inside the transaction, through the `tx` client**, so no window remains between the read and the foreign-key writes that follow it.

**Reason:** Gracefully handles cascading deletions that occurred between the original action and the undo, without letting the read-path checks write anything before the atomic guard has run.

### P5-D9 — Retention is pruned opportunistically, not by a scheduler
`OperationsService.pruneOldOperations(retentionDays = 30)` deletes logs older than the cutoff. It is wired into `GET /operations`: `findAll` calls it fire-and-forget (`void ... .catch(() => {})`) before listing, so reads are never blocked by a slow prune and a write op on a read path never fails the listing.

**Reason:** The same ruling as P3-D4/M1: a dedicated timer wakes the process for nothing when nothing changed. The history panel polls `GET /operations`, so the poll is the natural tick; the `createdAt` index keeps the delete cheap. The roadmap's "pruned by a job" is satisfied by this tick instead of a new scheduler dependency (`@nestjs/schedule` does not exist in this repo).

### P5-D10 — Redo of `split` recreates the created groups, names included
`SplitPayload.createdGroups` is `{ id, name }[]` (not just ids). The split inverse and the split redo both need it: the inverse deletes those ids, the redo re-creates them **with the same ids and names** via `group.create({ data: { id, name, sessionId } })`, then re-applies `tabMoves`.

**Reason:** A redo cannot reproduce a split it cannot name. The payload that is logged must be a complete revert spec for both directions (D6), so group names are part of the record from the start.

---

## Data Model & Migrations

### Prisma Schema Additions (`backend/prisma/schema.prisma`)

```prisma
model OperationLog {
  id        String    @id @default(cuid())
  userId    String
  user      User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  kind      String    // 'tab-delete' | 'split' | 'undo'
  payload   Json
  undone    Boolean   @default(false)
  undoneAt  DateTime?
  createdAt DateTime  @default(now())

  @@index([userId, createdAt(sort: Desc)])
  @@index([createdAt])
}
```

Add relation in `User` model:
```prisma
operations OperationLog[]
```

Migration naming: `20261008120000_add_operation_log` — the directory must sort **after** `20260922011806_init` (see the baking-order side finding in the plan, Task 1).

---

## Payload Definitions

```ts
export interface TabDeletePayload {
  tabId: string;
  groupId: string;
  sessionId: string;
  title: string;
  url: string;
  favIconUrl?: string | null;
  lastAccessedAt?: string | null;
  accessCount?: number;
}

export interface SplitPayload {
  originalGroupId: string;
  sessionId: string;
  createdGroups: Array<{ id: string; name: string }>;
  tabMoves: Array<{
    tabId: string;
    toGroupId: string;
  }>;
}

export interface UndoPayload {
  targetOperationId: string;
  targetKind: 'tab-delete' | 'split';
  redoPayload: TabDeletePayload | SplitPayload;
  direction: 'forward' | 'inverse';
}
```

`favIconUrl` and `accessCount` ride in the tab-delete record so a restore reproduces the tab as it was (P3 columns), not a blank one. `SplitPayload` carries names (P5-D10) so redo can rebuild the created groups exactly.

---

## API Contract

### 1. `GET /operations`
- **Query params:** `limit` (optional number, default 20, max 100)
- **Auth:** Bearer JWT (global `JwtAuthGuard`; no per-route guard)
- **Query:** Filter by `userId = user.id`, `ORDER BY createdAt DESC`, `LIMIT ${limit}`
- **Prune hook:** fires `pruneOldOperations()` fire-and-forget before the query (P5-D9)
- **Response (200):** Array of `OperationLog` objects

### 2. `POST /operations/:id/undo`
- **Path params:** `id` (OperationLog id)
- **Auth:** Bearer JWT required
- **Behavior:**
  1. Fetch operation by `id`. If not found → 404 `NotFoundException`.
  2. If `operation.userId !== user.id` → 403 `ForbiddenException`.
  3. Dispatch (P5-D6): a forward-kinded row applies the **inverse**; an `undo` row applies the **opposite** of its recorded `direction`.
  4. In `prisma.$transaction`:
     - **Guard:** `tx.operationLog.updateMany({ where: { id, undone: false }, data: { undone: true, undoneAt } })`; `{ count: 0 }` → 409 `ConflictException` (`'Operation has already been undone'`), whole transaction aborts.
     - **inverse of `tab-delete`:** re-create the tab with the full payload (`id`, `title`, `url`, `favIconUrl`, `lastAccessedAt`, `accessCount`) in the resolved group (P5-D8, `Restored` group created inside the tx). Re-enqueue the BullMQ embed job **after** the transaction commits (`embedQueue.add('embed', { tabId, title, url })`), exactly like `TabsService.create` does today.
     - **inverse of `split`:** per P5-D7/D8: move `tabMoves` back to `originalGroupId`, delete created groups that are empty, 409 when a created group still holds tabs or the original group is gone.
     - **forward of `tab-delete`:** `tx.tab.deleteMany({ where: { id: tabId } })`, best-effort.
     - **forward of `split`:** re-create `createdGroups` with their ids/names and re-apply `tabMoves`.
     - Insert a new `OperationLog` of kind `'undo'` carrying the opposite direction (P5-D6).
- **Response (201):** — house style: every `POST` in this API returns 201 (the split endpoint included), so the undo follows it; the initial spec draft said 200.
  ```json
  {
    "ok": true,
    "undoneOperationId": "op_...",
    "undoOperationId": "op_...",
    "kind": "tab-delete"
  }
  ```

### 3. `DELETE /tabs/:id`
- **Query param:** `source` (optional string, `'user' | 'cleanup'`, default `'user'`). The wrapper **keeps** `@HttpCode(HttpStatus.NO_CONTENT)` — the 204 is existing contract, asserted by `tabs.e2e-spec.ts`.
- If `source === 'cleanup'`, delete the tab without creating an `OperationLog`.
- If `source !== 'cleanup'`, delete the tab and create an `OperationLog` of kind `'tab-delete'` in **one** transaction (P5-D4).

---

## Testing Strategy

1. **Unit tests (`OperationsService.spec.ts`, Vitest — `vi`, not `jest`):**
   - `log()` persists entries in the provided transaction client.
   - `findAll()` respects limit and user isolation; clamps 1..100; triggers the opportunistic prune.
   - `pruneOldOperations()` deletes entries older than the threshold; `findAll` swallows a prune rejection.
   - `undo('tab-delete')` restores the tab with the full payload (incl. `favIconUrl`/`accessCount`), marks undone, creates the `undo` row (direction `inverse`), re-enqueues embed.
   - `undo` of an already-undone row throws 409 (the guard is the atomic `updateMany`, **not** a read flag — a `{ count: 0 }` reply throws 409).
   - Attempting undo on a missing session/group throws 409 (P5-D8); the `Restored` group is created via the **transaction** client, and the split original-group read goes through the `tx` client (review findings).
   - `undo('undo')` (redo, direction `inverse`) re-applies the forward mutation and logs the next row as `forward`; split redo recreates groups with names and ids.
   - Depth-3 toggle: an `undo` row with direction `forward` **inverts** again (tab restored; split visibly collapsed without re-creating the groups).
   - Split inverse aborts (409) when a created group gained other tabs (P5-D7).
2. **Extension unit tests (Jest/ts-jest, `extension/`):**
   - `apiClient.deleteTab('tok', id)` keeps the bare URL; `deleteTab('tok', id, 'cleanup')` appends `?source=cleanup`.
   - The grace-period cleanup paths (`CAPTURE_NOW` / `GET_SESSION` cleanup tests in `handlers.test.ts`) assert `deleteTab('tok', id, 'cleanup')`.
   - The `TAB_DELETE` handler pin keeps `deleteTab('tok', id)` (default user).
3. **Integration / E2E (`test/operations.e2e-spec.ts`, Vitest + supertest, in-process app):**
   - `DELETE /tabs/:id` (204) creates a `tab-delete` log entry; `GET /operations` lists it.
   - `DELETE /tabs/:id?source=cleanup` (204) creates no log entry.
   - `POST /operations/:id/undo` restores the tab into its session; called twice → 409.
   - User isolation: user 2 cannot list or undo user 1's operations (403 Undo / empty list).
   - `POST /groups/:id/split` (Hermetic `HttpService` mock, `mode='ai'` with no real model) creates a `split` log entry; undo restores the original group structure; second undo → 409.
   - Redo: delete → undo (tab back) → undo the undo (tab gone again) → a further undo of the redo row 409s.
   - Depth-3 toggle on `tab-delete` (delete → undo → undo → undo restores) and on `split` (the second undo recreates the groups, the third inverts again — 201, not a P2002 500).
   - Undo of a split whose created group gained a tab → 409 and the new tab survives.
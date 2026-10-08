# Backend Undo Subsystem (P5 Phase 1) — Design

**Date:** 2026-10-08  
**Status:** Approved by user (design sections and decisions) before writing  
**Plan:** `docs/superpowers/plans/2026-10-08-undo.md` (to be written)  
**Roadmap:** `docs/superpowers/plans/2026-10-01-feature-roadmap.md` — P5  

---

## Goal

"Nothing that mutates the tab list is irreversible."  
Provide a robust, transactionally consistent audit and undo mechanism for destructive database operations (`tab-delete` and `split`). Support querying recent operations (`GET /operations?limit=20`) and atomically inverting them (`POST /operations/:id/undo`), preventing duplicate undos with HTTP 409 Conflict, logging undos themselves to enable redo, and automatically pruning entries past 30 days.

---

## Context (What Exists Today)

- **Tabs deletion** (`backend/src/tabs/tabs.service.ts`):  
  `DELETE /tabs/:id` deletes the tab directly via `prisma.tab.delete({ where: { id } })`.  
  It is invoked both directly by user action (`TAB_DELETE`) and automatically by the extension's grace-period cleanup loop (`planCleanup` in `engine/cleanup.ts`).
- **Group split** (`backend/src/groups/groups.service.ts`):  
  `POST /groups/:id/split` clusters tabs via external AI-service (`POST /cluster`) or falls back to local keyword clustering. It creates new groups via `prisma.group.create` and reassigns tabs via `prisma.tab.update({ where: { id }, data: { groupId } })`. Today, these database writes are executed sequentially without an enclosing `$transaction`.
- **Database Schema** (`backend/prisma/schema.prisma`):  
  There is no history or audit log table. Cascades exist from `Session` to `Group` and `Tab`.
- **Extension scope** (Roadmap P5):  
  The roadmap lists 6 kinds (`restore`, `close-to-save`, `split`, `dedupe-close`, `stale-close`, `tab-delete`). However, 4 of these (`dedupe-close`, `stale-close`, `close-to-save`, `restore`) are Chrome-only window mutations without corresponding backend database mutations. By user decision, Phase 1 focuses strictly on the backend persistence layer for the 2 database-mutating kinds.

---

## Decisions

### P5-D1 — Backend-only scope for Phase 1
`OperationLog` model, transactional logging helper, `GET /operations?limit=20`, `POST /operations/:id/undo`, and retention pruning are implemented on the backend. The extension UI (toast notification and history panel) will be implemented in a follow-up phase.

**Reason:** Keeps the changes clean and verified at the database and API layer first.

### P5-D2 — Only database-mutating operations logged in Phase 1
Phase 1 logs **`tab-delete`** and **`split`**. The 4 Chrome-only actions (`dedupe-close`, `stale-close`, `close-to-save`, `restore`) do not touch the database and belong to client-side extension undo.

**Reason:** The backend cannot log or invert mutations that never hit its database.

### P5-D3 — Exclude cleanup-driven tab deletions from `OperationLog`
`DELETE /tabs/:id` supports an optional query parameter `source` (`'user' | 'cleanup'`, defaulting to `'user'`). When `source === 'cleanup'`, the tab is deleted without creating an `OperationLog` row.

**Reason:** Grace-period cleanup removes tabs that the user closed in Chrome long ago. Undoing a cleanup deletion would resurrect a closed tab in the backend while closed in Chrome, leading to confusing phantom tabs.

### P5-D4 — Atomic transaction requirement
Every mutating path writes its log row **in the same transaction** as the mutation via `prisma.$transaction`. For `split`, the external AI service HTTP request is made *outside* the transaction, and all group creations, tab updates, and the operation log creation are committed in a single transaction.

**Reason:** Guarantees that the database mutation and the log row never drift apart.

### P5-D5 — Second undo returns 409 Conflict
If an operation has already been undone (`undone === true`), `POST /operations/:id/undo` returns **409 Conflict** with message `"Operation has already been undone"`.

**Reason:** Prevents double-undo damage and idempotently signals the state to the client.

### P5-D6 — Undo is itself logged as kind `undo`
When an operation is undone, the original operation row is marked `undone = true`, and a new `OperationLog` row of kind `undo` is created within the same transaction. The `undo` log contains `{ targetOperationId, targetKind, redoPayload }`. Undoing an `undo` operation (redo) re-applies the forward mutation.

**Reason:** Fulfills roadmap requirement: *"undo is itself logged - so an undo can be undone"*.

### P5-D7 — 30-day retention with index on `createdAt`
Operation logs older than 30 days are pruned by `OperationsService.pruneOldOperations(retentionDays = 30)`. The `createdAt` column is indexed to support efficient pruning without full table scans.

**Reason:** Limits unbound table growth while preserving recent history.

### P5-D8 — Handling missing parent entities on inverse
When inverting `tab-delete`:
1. If the original group still exists, restore the tab into that group.
2. If the group was deleted but the session still exists, restore into the session's first available group.
3. If the session itself was deleted, return **409 Conflict** (`"Cannot restore tab: parent session was deleted"`).

When inverting `split`:
1. If the original group was deleted, return **409 Conflict** (`"Cannot undo split: original group was deleted"`).
2. Otherwise, move all tabs back to the original group and delete the split groups.

**Reason:** Gracefully handles cascading deletions that occurred between the original action and the undo.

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

---

## Payload Definitions

```ts
export interface TabDeletePayload {
  tabId: string;
  groupId: string;
  sessionId: string;
  title: string;
  url: string;
  lastAccessedAt?: string | null;
}

export interface SplitPayload {
  originalGroupId: string;
  sessionId: string;
  createdGroupIds: string[];
  tabMoves: Array<{
    tabId: string;
    toGroupId: string;
  }>;
}

export interface UndoPayload {
  targetOperationId: string;
  targetKind: 'tab-delete' | 'split';
  redoPayload: TabDeletePayload | SplitPayload;
}
```

---

## API Contract

### 1. `GET /operations`
- **Query params:** `limit` (optional number, default 20, max 100)
- **Auth:** Bearer JWT required (`@CurrentUser() user: { id: string }`)
- **Query:** Filter by `userId = user.id`, `ORDER BY createdAt DESC`, `LIMIT ${limit}`
- **Response (200):** Array of `OperationLog` objects

### 2. `POST /operations/:id/undo`
- **Path params:** `id` (OperationLog id)
- **Auth:** Bearer JWT required
- **Behavior:**
  1. Fetch operation by `id`. If not found, throw `NotFoundException` (404).
  2. If `operation.userId !== user.id`, throw `ForbiddenException` (403).
  3. If `operation.undone === true`, throw `ConflictException` (409) (`'Operation has already been undone'`).
  4. In `prisma.$transaction`:
     - If `kind === 'tab-delete'`: Re-create tab with original metadata. Re-enqueue BullMQ embed job (`embedQueue.add('embed', ...)`).
     - If `kind === 'split'`: Move tabs back to `originalGroupId`, delete `createdGroupIds`.
     - If `kind === 'undo'`: Invert the undo (redo).
     - Update original operation: `undone = true`, `undoneAt = new Date()`.
     - Insert new `OperationLog` of kind `'undo'`.
- **Response (200):**
  ```json
  {
    "ok": true,
    "undoneOperationId": "op_...",
    "undoOperationId": "op_...",
    "kind": "tab-delete"
  }
  ```

### 3. `DELETE /tabs/:id`
- **Query param:** `source` (optional string, `'user' | 'cleanup'`, default `'user'`)
- If `source === 'cleanup'`, delete tab without creating an `OperationLog`.
- If `source !== 'cleanup'`, delete tab and create `OperationLog` of kind `'tab-delete'` in one transaction.

---

## Testing Strategy

1. **Unit tests (`OperationsService.spec.ts`)**:
   - `log()` correctly persists entries in provided Prisma transaction client.
   - `findAll()` respects limit and user isolation.
   - `undo('tab-delete')` restores tab and creates `undo` log.
   - `undo('split')` reassigns tabs and deletes generated groups.
   - `undo('undo')` executes redo correctly.
   - Second undo throws 409 Conflict.
   - Attempting undo on missing session/group throws 409 Conflict.
   - `pruneOldOperations()` removes records older than specified threshold.
2. **Integration / E2E tests (`test/operations.e2e-spec.ts`)**:
   - `DELETE /tabs/:id` creates `tab-delete` log entry.
   - `DELETE /tabs/:id?source=cleanup` does not create `tab-delete` log entry.
   - `POST /operations/:id/undo` restores tab into session.
   - `POST /operations/:id/undo` called twice returns 409 Conflict.
   - `POST /groups/:id/split` creates `split` log entry.
   - `POST /operations/:id/undo` on split restores original group structure.

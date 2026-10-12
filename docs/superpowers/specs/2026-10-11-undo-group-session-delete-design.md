# Undo for group and session delete (P5 completion, item 3) — design

**Status:** approved by the user (redo re-deletes the whole entity by cascade; restored tabs are
re-enqueued for embedding)
**Roadmap:** `docs/superpowers/plans/2026-10-01-feature-roadmap.md` — P5, the last open non-goal
**Upstream:** `docs/decisions.md` P5-D1..P5-D10 (Phase 1 backend undo), P5b/P5c/P5d/P5e/P5f (Phase 2)
**Plan:** written after this spec

---

## Goal

Give the two remaining destructive actions a reversible history row, so `P5` has no open non-goal
left:

- **Group delete** (`GROUP_DELETE` → backend `DELETE /groups/:id`).
- **Session delete** (`SESSION_DELETE` → backend `DELETE /sessions/:id`).

Undo restores the deleted group (with its tabs) or the deleted session (with its groups and tabs)
**exactly as it was**, preserving the original database ids. Redo deletes it again. Both actions get
the same affordances the tab-delete already has: a toast with Undo in the manager, a row in the
History panel with Undo/Redo, and the existing server-side redo toggle.

## Why this is the last piece

The backend already exposes both delete endpoints and the extension already calls them
(`handlers.ts` `SESSION_DELETE` `:578`, `GROUP_DELETE` `:613`), but **neither path writes an
`OperationLog` row** — unlike `DELETE /tabs/:id` (`tabs.service.ts` `remove`). So nothing today can
restore a deleted group or session: this is a new backend-logged kind, not a sixth client-side kind.
The client-side history engine (`shared/engine/clientHistory.ts`) only knows Chrome tab ids and has
no concept of a backend session/group, so it cannot be reused here.

---

## Context

### The delete flows today (no logging)

- `GroupsService.remove(id, userId)` (`groups.service.ts:39`): reads the group with its session for
  the ownership check, then `prisma.group.delete({ where: { id } })`. `Tab.groupId → Group` is
  `onDelete: Cascade`, so the group's tabs are deleted with it.
- `SessionsService.remove(id, userId)` (`sessions.service.ts:46`): `findOne` for the ownership check,
  then `prisma.session.delete({ where: { id } })`. `Group.sessionId → Session` and `Tab.groupId →
  Group` are both `onDelete: Cascade`, so the whole subtree goes.
- Neither uses a transaction, neither injects `OperationsService`. `GroupsModule` already imports
  `OperationsModule` (used by `split`); `SessionsModule` does not.
- There is **no automatic** group/session delete anywhere (sync, sweep, cleanup only ever touch
  tabs), so — unlike tab-delete — there is no `source=cleanup` case to exclude.

### The undo subsystem (Phase 1, reused unchanged)

- `OperationsService` (`operations.service.ts`): `log(tx, data)` writes the row; `undo(id, userId)`
  routes a forward row to `applyInverse` and an `undo` row to the opposite of its recorded
  `direction` (P5-D6, the I,F,I,F toggle at any depth).
- Both `applyInverse` and `applyForward` open with the atomic guard
  `tx.operationLog.updateMany({ where: { id, undone: false }, data: { undone: true, undoneAt } })`;
  `count === 0` → **409** and the transaction aborts (P5-D5). This is the whole idempotency story —
  no per-kind changes needed for it.
- `UndoPayload = { targetOperationId, targetKind, redoPayload, direction }`; the owner kind set is
  the union `'tab-delete' | 'split'` in three places: `UndoPayload.targetKind`, the `undo()` forward
  check (`:76`), and the `applyInverse`/`applyForward` parameters.
- `tab-delete` restore already creates rows with **explicit ids** (`tx.tab.create({ id: p.tabId … })`,
  `:128`) and re-enqueues one embed job after commit (`:147`). This round follows both precedents.

### The extension plumbing (Phase 2, reused)

- `borrowOperationId(client, token, kind)` (`handlers.ts:262`) reads the newest log row after a 204
  delete and attaches it only if `rows[0].kind === kind`; a mismatch or a failed read degrades to **no
  Undo**, never to undoing an unrelated operation (P5b-D4).
- `showUndoToast(message, operationId, t)` (`manager/undoToast.ts`) renders a toast whose action sends
  `OPERATION_UNDO { id }`; with no id it is a plain 5-second toast.
- `HistoryPanel.tsx` renders every backend row with `kind !== 'undo'` as Undo, and an
  `undo`-row that is not itself undone as **Redo** (P5e-D1). Both go through `OPERATION_UNDO`; the
  backend toggle does the rest. The row label comes from `history.ts` `kindKey` /
  `describeOperation`.

---

## Design

### Data model — two new kinds and their payloads

Two new `OperationLog.kind` values, named after the existing kebab style: **`group-delete`** and
**`session-delete`**. Each row's `payload` is a complete snapshot of the subtree, taken from the same
transaction that deletes it, so an undo can rebuild it byte-for-byte.

```ts
type TabSnapshot = {
  id: string; title: string; url: string;
  favIconUrl: string | null;
  lastAccessedAt: string | null;   // ISO
  accessCount: number;
  createdAt: string;               // ISO
};
type GroupDeletePayload = {
  groupId: string; sessionId: string; groupName: string; groupCreatedAt: string;
  tabs: TabSnapshot[];
};
type SessionDeletePayload = {
  sessionId: string; sessionName: string; sessionCreatedAt: string;
  groups: { id: string; name: string; createdAt: string; tabs: TabSnapshot[] }[];
};
```

The `tabs` of a group-delete payload need no `groupId` (it is the payload's group); a session-delete
payload nests each group's tabs under it. There is no separate "skip" flag — a session/group delete
is always user-initiated, so it always logs.

### Backend — logging in the same transaction as the delete

- `GroupsService.remove`: wrap in `prisma.$transaction(async tx => { … })`. Read the group **and its
  tabs through `tx`** first (the ownership check stays via `group.session.userId`), build
  `GroupDeletePayload`, then `tx.group.delete({ where: { id } })` and
  `operations.log(tx, { userId, kind: 'group-delete', payload })`. Reading inside the tx is what makes
  the snapshot match exactly what is deleted.
- `SessionsService.remove`: the same shape, reading the session with
  `include: { groups: { include: { tabs: true } } }` through `tx`, then deleting and logging
  `session-delete`. `SessionsService` injects `OperationsService`, and `SessionsModule` adds
  `imports: [OperationsModule]`. (No module cycle: `OperationsModule` imports only Bull.)

### Backend — the inverse (undo)

Extend the owner-kind union to include the two kinds everywhere it appears (`UndoPayload.targetKind`,
the `undo()` forward check, both `apply*` signatures, `CreateOperationDto.kind`).

- **`group-delete` inverse:** read-only pre-check — the parent session must still exist, else **409**
  `Cannot restore group: parent session was deleted` (mirrors the tab-delete "parent session" 409).
  Inside the guarded tx: `tx.group.create({ data: { id, name, sessionId, createdAt } })`, then one
  `tx.tab.create` per snapshot tab with its original id/fields, then the `undo` row
  `direction: 'inverse'`.
- **`session-delete` inverse:** inside the guarded tx: `tx.session.create` with the original id/name,
  then each group, then each tab (session → groups → tabs, so the FKs exist when needed), then the
  `undo` row `direction: 'inverse'`. No parent check — a session's parent is the `User`, and the log
  row itself cascades away with a deleted user, so the owner always exists here.
- **After commit** (both kinds): re-enqueue embedding for every restored tab with
  `embedQueue.addBulk(jobs)` — the vectors were lost with the cascade. This is the one place the
  round differs from the single `add` of tab-delete, because a restored group/session can carry many
  tabs.

### Backend — the forward (redo)

- **`group-delete` forward:** `tx.group.deleteMany({ where: { id } })` (best-effort: the group may
  already be gone), then the `undo` row `direction: 'forward'`. The cascade deletes whatever the group
  holds *now*, including content added after an undo — this is the approved "redo re-deletes the
  whole entity" ruling.
- **`session-delete` forward:** `tx.session.deleteMany({ where: { id } })`, same cascade reasoning,
  then the `undo` row `direction: 'forward'`.

`deleteMany` (rather than `delete`) keeps the redo a no-op instead of throwing when the entity is
already gone, matching the tab-delete forward's best-effort `deleteMany`.

### Extension — protocol, handlers, UI

- `types.ts`: `OperationRecord['kind']` becomes
  `'tab-delete' | 'split' | 'group-delete' | 'session-delete' | 'undo'`. `types.test.ts` keeps its
  `@ts-expect-error 'nope'` pin unchanged (still a non-member); no test change is forced.
- `history.ts`: `kindKey` gains the two cases → `history.kind.groupDelete` / `history.kind.sessionDelete`;
  `describeOperation` returns `payload.groupName` / `payload.sessionName` for the two kinds (falling
  back to the kind label).
- `handlers.ts`: `borrowOperationId`'s `kind` parameter widens by the two kinds. `GROUP_DELETE` and
  `SESSION_DELETE` call `borrowOperationId(client, token, 'group-delete' | 'session-delete')` after
  the delete and return `data: operationId ? { operationId } : {}`. Both write
  `sessionTouchedAt` (SESSION_DELETE gains it — today it does not; the manager then refetches through
  the same `storage.onChanged` listener as every other mutation).
- `GroupRow.tsx` (delete confirm): `.then(res => …)` shows `showUndoToast(t('undo.toast.groupDeleted',
  { name: group.name }), data?.operationId, t)` on `ok`, and an error toast on failure (round-A rule:
  a destructive action never fails silently).
- `App.tsx` (session delete confirm): read `res.data.operationId` before the existing `refreshState`
  + active-session switch, and show `showUndoToast(t('undo.toast.sessionDeleted', { name }), …)`.
- `HistoryPanel.tsx`: **no structural change.** A backend row of either kind is `kind !== 'undo'`, so
  it already renders Undo; its `undo` row already renders Redo via the server-side toggle.

### i18n

Four new keys in **both** catalogs (`messages.ts`, guard `catalogParity.test.ts` requires parity):
`history.kind.groupDelete`, `history.kind.sessionDelete`, `undo.toast.groupDeleted`,
`undo.toast.sessionDeleted`. Vietnamese locale values follow the existing `undo.toast.*` wording.

---

## Decisions

- **P5g-D1** — kind names are `group-delete` and `session-delete` (kebab, matching `tab-delete`).
- **P5g-D2** — the delete and its `log` happen in **one transaction**, and the subtree is read through
  the tx client, so the payload is exactly what the delete removes.
- **P5g-D3:** restore preserves the original **ids** (session/group/tab). Window bindings, the
  in-flight client history and any already-open references therefore stay valid.
- **P5g-D4:** `group-delete` inverse returns **409** when the parent session is gone;
  `session-delete` inverse needs no such check (its parent is the user, who owns the log row).
- **P5g-D5:** restored tabs are re-enqueued with `embedQueue.addBulk` after commit.
- **P5g-D6:** redo re-deletes the **live** entity by cascade (`deleteMany`), including content added
  after an undo. Approved by the user as the intended meaning of "delete it again".
- **P5g-D7:** restore preserves `createdAt` for the session/group/tab; `updatedAt` is Prisma's
  `@updatedAt` and is therefore "now" (a restored session therefore floats to the top of the list,
  as a recreated session should).
- `P5g-D8` (proposed, to confirm in review): `SESSION_DELETE` starts writing `sessionTouchedAt`, so
  every manager surface refreshes through the one storage listener instead of only the deleting tab.
- Insertion order on restore is enforced by construction: session → groups → tabs.

---

## Error handling

- The atomic `undone:false` guard gives the 409 for a double undo, unchanged (P5-D5).
- `group-delete` inverse with a deleted parent session → 409 (no restore into a dead session).
- A redo whose entity is already gone is a silent no-op that still writes the `undo` row, so the
  toggle keeps alternating.
- An id collision on restore is not expected (ids are unique and the entity was deleted); if Prisma
  ever raised one it would surface as a 500 — accepted, not specially handled.
- Extension: a mismatched/failed `borrowOperationId` still yields `{ ok: true }` with no
  `operationId`, i.e. a plain toast; a rejected send or `{ ok: false }` shows an error toast.

---

## Testing

**Backend unit** —
- `operations.service.spec.ts`: `group-delete` inverse rebuilds group + tabs with the original ids;
  `session-delete` inverse rebuilds session + groups + tabs; the depth-3 I,F,I,F toggle for each new
  kind; `group-delete` inverse 409 when the session is gone; forward best-effort `deleteMany` for
  both; `embedQueue.addBulk` called with the restored tabs.
- `groups.service.spec.ts`: `remove` logs `group-delete` inside the same transaction (mocked
  `OperationsService`), and still 404s/403s as before.
- `sessions.service.spec.ts` (new or extended): `remove` logs `session-delete` inside the tx, with the
  nested groups/tabs snapshot.

**Backend e2e** —
- `operations.e2e-spec.ts`: delete a group → undo restores the group and its tabs (same ids) → redo
  removes them again; delete a session → undo restores session + groups + tabs; cross-user 403; the
  `group-delete`-with-deleted-session 409.
- `groups.e2e-spec.ts` / `sessions.e2e-spec.ts`: the existing 204/403/404 assertions still hold (and
  now leave a log row).

**Extension unit** —
- `handlers.test.ts`: `GROUP_DELETE` / `SESSION_DELETE` borrow the matching `operationId` and return
  it; a mismatched newest row degrades to no id; both write `sessionTouchedAt`.
- `history.test.ts`: `kindKey` / `describeOperation` for the two kinds.
- `GroupRow.test.tsx` / `App.test.tsx`: the confirm shows the Undo toast and the toast's action sends
  `OPERATION_UNDO { id }`.

**Extension e2e** — `undo.spec.ts`: delete a group through the manager → the toast Undo → the group
reappears; delete a session → the toast Undo → the session reappears (real backend, real storage).

---

## Non-goals

- No undo for rename or for the other group/session mutations — only the two deletes.
- No client-side history entry for these kinds (they are backend-logged; the client engine is
  tab-id based and not involved).
- No Chrome-side effect: deleting/restoring a group or session never closes or opens Chrome tabs, the
  same as tab-delete today.
- No change to `ai-service/`; the embedding is re-requested through the existing queue.

---

## Files touched

**Backend** — `src/operations/operations.service.ts`,
`src/operations/dto/create-operation.dto.ts`, `src/groups/groups.service.ts`,
`src/sessions/sessions.service.ts`, `src/sessions/sessions.module.ts`, plus the specs listed above.

**Extension** — `src/shared/types.ts`, `src/shared/history.ts`, `src/shared/i18n/messages.ts`,
`src/background/handlers.ts`, `src/manager/GroupRow.tsx`, `src/manager/App.tsx`, plus the tests and
`e2e/undo.spec.ts`.

**Docs** — `docs/decisions.md` (P5g-D1..Dn), `AGENTS.md` (owed item 0e + a History block).

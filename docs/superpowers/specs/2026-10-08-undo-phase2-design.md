# Extension Undo UI (P5 Phase 2, round A) — Design

**Date:** 2026-10-08  
**Status:** Design approved by user (round split, processed-actions list, undo rows shown, aggregated bulk undo) before writing  
**Plan:** `docs/superpowers/plans/2026-10-08-undo-phase2.md` (written after this spec)  
**Roadmap:** `docs/superpowers/plans/2026-10-01-feature-roadmap.md` — P5  
**Phase 1:** `docs/superpowers/specs/2026-10-08-undo-design.md` (backend subsystem, already shipped)

---

## Goal

Surface the Phase 1 undo subsystem in the manager. Every backend-logged destructive action
(`tab-delete`, `split`) shows a toast with an **Undo** button, and a new **History** panel lists
recent operations with a per-row Undo. This round is **extension-only** — the backend contract is
already complete and unchanged.

Phase 2 is deliberately split in two: **round A** (this spec) is the manager UI over the existing
backend log; **round B** (separate) is client-side undo for the four Chrome-only actions
(`close-to-save`, `dedupe-close`, `stale-close`, `restore`), which never touch the backend and
therefore cannot appear in `GET /operations`.

---

## Context (What Exists Today)

- **Backend (Phase 1, shipped).**
  - `GET /operations?limit=20` → array of `OperationLog` rows
    `{ id, userId, kind, payload, undone, undoneAt, createdAt }`, ordered `createdAt DESC`, limit
    clamped `1..100` (default 20); also fires retention pruning fire-and-forget.
  - `POST /operations/:id/undo` → `{ ok: true, undoneOperationId, undoOperationId, kind }`;
    **409** when already undone, **403** when not the owner, **404** unknown id.
  - Kinds: `tab-delete`, `split` (forward), `undo` (the redo/undo row).
  - `TabDeletePayload = { tabId, groupId, sessionId, title, url, favIconUrl, lastAccessedAt, accessCount }`.
  - `SplitPayload = { originalGroupId, sessionId, createdGroups: {id,name}[], tabMoves: {tabId,toGroupId}[] }`.
  - `UndoPayload = { targetOperationId, targetKind, redoPayload, direction }`.
- **Extension destructive paths.**
  - `manager/TabRow.tsx` → `TAB_DELETE` (single), currently `void send(...)` with no feedback.
  - `manager/GroupRow.tsx` → `GROUP_SPLIT`, on success `toast(t('group.splitDone', {count}), 'success')`.
  - `manager/MaintenancePanel.tsx` → `removeIds(ids)` sends N parallel `TAB_DELETE`; also
    `TAB_CLOSE_DUPES` (Chrome-only, round B).
  - All go through `background/handlers.ts`; the manager never calls `fetch` directly. UI → SW via
    the 2-arg `send` in `manager/service.ts`.
- **`shared/toast.ts`** — imperative DOM toast: `toast(message, kind: ToastKind = 'success')`,
  fixed 2500ms, no action.
- **Manager panels** — Settings / Help / Maintenance are each a `Modal` opened from a topbar icon
  button; `App.tsx` owns the `open` booleans.
- **Refresh chain** — the SW writes `storage.local.sessionTouchedAt`, the `App` `storage.onChanged`
  listener bumps `sessionTick` and calls `refreshState()`, which re-runs `GET_SESSION`.

---

## Decisions

### P5b-D1 — Round A scope: toast Undo + History for the two logged kinds; no backend change
Round A covers `tab-delete` and `split` only. It adds no backend code and does not change the
existing `GET /operations` / `POST /operations/:id/undo` contract. Client-side undo of the four
Chrome-only actions is round B. `GROUP_DELETE` and `SESSION_DELETE` are **not** logged by the
backend, so they cannot be undone here; that stays recorded as a backlog item, not silently
implied.

**Reason:** The user chose to split Phase 2 into two small, separately-reviewable rounds and to
limit this one to the actions the backend already records. Logging/undoing group and session
deletes (cascading restores) is a different, much larger backend change and is out of scope.

### P5b-D2 — The History panel is a `Modal`, opened from a new topbar History button
A new icon button (history/clock) in the manager topbar toggles `historyOpen`, which mounts
`<Modal title={t('history.title')}><HistoryPanel .../></Modal>` — the exact pattern Settings, Help
and Maintenance already use. The panel body is a new `manager/HistoryPanel.tsx`; the panel's title
and close come from `Modal`.

**Reason:** One overlay primitive, no new layout surface, and the topbar already hosts three
panel triggers — a fourth is the least surprising place.

### P5b-D3 — The panel lists every kind, including `undo` rows (user's choice)
Rows are shown for `tab-delete`, `split` **and** `undo`. Only a forward row with `undone === false`
gets an Undo button; `undone === true` rows and all `undo` rows are read-only. Each row shows a
kind label, a short description and a relative timestamp.

**Reason:** The user chose to show undo rows for transparency (they are the audit trail). An `undo`
row is itself invertible at the backend (redo), but exposing redo in the UI is not in scope this
round — the row is read-only so the panel stays honest about what the button will do.

### P5b-D4 — `operationId` is read back after the mutation, with no backend change
The `DELETE /tabs/:id` response is **204 No Content** (no body) and `POST /groups/:id/split`
returns `{ session, mode }` with no operation id. Rather than change either pinned contract, the
SW handlers read the log immediately after the mutation:

- after `client.deleteTab(...)`, call `client.getOperations(token, 1)` and take row `[0]` if its
  `kind === 'tab-delete'`; return `{ ok: true, data: { operationId? } }`.
- after `client.splitGroup(...)`, do the same for `kind === 'split'` and return
  `{ ok: true, data: { ...split, operationId? } }`.

`operationId` is `undefined` when the newest row is missing or of another kind, and the caller then
shows a plain toast (no Undo).

**Reason:** Borrowing the id keeps both pinned contracts intact. The extension is a single-user,
sequential UI, so "the newest operation is the one just performed" holds in practice; the
graceful `undefined` path is the honest fallback if it ever does not (e.g. a race).

### P5b-D5 — `OPERATIONS_LIST` and `OPERATION_UNDO` messages; apiClient + `OperationRecord`
Two new `UiToSw` variants:
- `{ type: 'OPERATIONS_LIST'; limit?: number }` → `data: OperationRecord[]`
- `{ type: 'OPERATION_UNDO'; id: string }` → `data: { ok: boolean; kind?: string }`

`apiClient` gains `getOperations(token, limit?)` (`GET /operations`) and
`undoOperation(token, id)` (`POST /operations/:id/undo`). `shared/types.ts` gains:

```ts
export interface OperationRecord {
  id: string;
  kind: 'tab-delete' | 'split' | 'undo';
  payload: unknown;
  undone: boolean;
  undoneAt: string | null;
  createdAt: string;
}
```

Payloads are parsed at the display edge (P5b-D10), not typed strictly, because an older/newer row may
carry a shape this client does not know.

**Reason:** Every existing flow goes UI → background → apiClient; the UI must not fetch the
backend itself (extension AGENTS rule). The message types keep that invariant and stay type-safe.

### P5b-D6 — `toast` gains an optional action, backward-compatibly
`toast(message, kindOrOptions?)` where the second argument is either a `ToastKind` (existing calls
unchanged) or `{ kind?, action?: { label: string; onClick: () => void }, duration? }`. When an
action is present the toast renders a `<button>` that runs `onClick` and then removes the toast.
Undo toasts pass `duration: 5000` so the button is reachable; every other toast keeps 2500ms.

**Reason:** One toast system, zero changes to existing call sites, and the action is a plain
callback — no new React state machine. Building a second React toast host would duplicate the
system for no gain.

### P5b-D7 — Bulk delete shows one aggregated Undo (user's choice)
`MaintenancePanel.removeIds` deletes **sequentially** (one `TAB_DELETE` at a time) and collects the
returned `operationId`s; when at least one came back it shows a single toast
`Removed {count} tabs — Undo` whose action fires `OPERATION_UNDO` for **each** collected id in
parallel. Single `TabRow` removal and `GroupRow` split show their own single-action toasts.

**Reason:** Deleting a duplicate/stale cluster is one user gesture; one toast and one click to
undo the whole gesture matches it. Undoing each id independently also reuses the exact same
handler as the single case. The deletes are serialised because `operationId` is borrowed from the
newest log row (D4): concurrent deletes can each observe the other's row and hand back the same or
a wrong id, so the aggregated Undo would restore fewer tabs than it claims (found in the
whole-branch review, see P5b-D11).

### P5b-D8 — Undo reuses the refresh chain; failures are surfaced, not swallowed
`OPERATION_UNDO` (success) writes `storage.local.sessionTouchedAt`, so the existing `App` listener
refetches the session and the deleted tab reappears. The History panel re-fetches
`OPERATIONS_LIST` after any undo attempt (success or failure), so an `undone` row flips to
read-only. A failed undo (`409 already undone`, `403`, network) shows an error toast via
`errorMessage(res.error, t)` — the same rule Settings/TabRow already follow (`{ ok: false }` must
never be silently ignored).

**Reason:** The whole point of Phase 1's atomic 409 guard is that a second undo is a real,
reportable outcome. Swallowing it would recreate the "dead feature behind a green test" bug the UX
round already recorded.

### P5b-D9 — Only the two logged kinds get a toast; the rest are unchanged
`TabRow` remove, `GroupRow` split, and `MaintenancePanel` bulk/stale `TAB_DELETE` gain the toast.
`CLOSE_TO_SAVE`, `TAB_CLOSE_DUPES`, `GROUP_DELETE`, `SESSION_DELETE` and `RESTORE*` keep their
current feedback (or none). The pure-`TAB_DELETE` maintenance actions are included because each is
individually logged.

**Reason:** Promise only what the backend can invert. A toast offering Undo for an unlogged action
would lie.

### P5b-D10 — Display copy stays in the catalog; relative time is a pure extension function
`shared/relativeTime.ts` exposes `relativeTime(fromMs: number, nowMs: number)` returning a catalog
key (`history.time.justNow` | `minutesAgo` | `hoursAgo` | `daysAgo`) and a count; the panel renders
it through `t()`. A `shared/history.ts` pure helper `describeOperation(op, t)` returns the row
description (tab-delete → the tab `title`; split → `history.splitDesc` with `createdGroups.length`;
undo → `history.undoDesc` with the target kind label). Kind labels are catalog keys
(`history.kind.tabDelete` / `history.kind.split` / `history.kind.undo`). No
`Intl.RelativeTimeFormat`.

**Reason:** The catalog is the single source of user-facing copy (H9/H12); formatting time in a
locale the catalog does not control would put copy outside it and outside the English guard.

---

## Contract

### Extension protocol (no backend change)

```ts
// shared/protocol.ts — additions to UiToSw
| { type: 'OPERATIONS_LIST'; limit?: number }
| { type: 'OPERATION_UNDO'; id: string }
```

Response payloads:
- `OPERATIONS_LIST` → `data: OperationRecord[]` (raw rows from `GET /operations`).
- `OPERATION_UNDO` → `data: { ok: boolean; kind?: string }`; `error` on failure (409/403/network).
- `TAB_DELETE` → `data: { operationId?: string }` (new field on the existing success response).
- `GROUP_SPLIT` → `data: { ...SplitResult, operationId?: string }`.

### apiClient

```ts
getOperations(token: string, limit?: number): Promise<OperationRecord[]>;
undoOperation(token: string, id: string): Promise<{ ok: boolean; kind?: string }>;
```

### Backend / ai-service

Unchanged for the whole round. `git diff` over `backend/` and `ai-service/` must be empty.

---

## UI

- **Toast (action):** `.toast` gains an optional action button; existing single-line toasts
  unaffected. Undo toast example (vi default catalog): `Đã xoá — Hoàn tác`.
- **History panel** (`manager/HistoryPanel.tsx`): a scrollable list of rows. Each row:
  kind label · description (title / "Split into N groups" / "Undo of …") · relative time ·
  **Undo** button when `kind` is forward and `!undone`. Empty state `history.empty` when the list
  is empty; a small loading state while `OPERATIONS_LIST` is in flight.
- New topbar button before (or after) the Maintenance wrench, `aria-label={t('history.title')}`.
- New catalog keys (both `en` and `vi`): `history.title`, `history.openAria`, `history.empty`,
  `history.undo`, `history.undone`, `history.kind.*`, `history.splitDesc`, `history.undoDesc`,
  `history.time.*`, `undo.toast.tabDeleted`, `undo.toast.bulkDeleted`, `undo.toast.bulkPartial`,
  plus `error.undoFailed` for a rejected undo.
  (The split success toast keeps showing the `AI`/`keyword` mode suffix and reuses the existing
  `group.splitDone` message — the action is added to the existing message, not a replacement.)

---

## Error handling

| Case | Behaviour |
|---|---|
| `TAB_DELETE` / split returns no `operationId` | Plain toast, no Undo button |
| `OPERATION_UNDO` 409 (already undone) | Error toast via `errorMessage`; panel refreshes, row now `undone` |
| `OPERATION_UNDO` 403 / 404 / network | Error toast via `errorMessage`; panel refreshes |
| `OPERATIONS_LIST` fails | Panel shows the error via its own small error text (not the whole manager `ErrorState`) |
| Undo of a bulk delete, some ids fail | Each undo is independent (the undos still fire in parallel); the toast dismisses on click as usual (best-effort) |
| A delete's `send` rejects (dead SW / `lastError`) | Counted as a failed delete: the bulk error toast shows, the panel still refreshes, and a single remove surfaces the rejection via `errorMessage` |

---

## Testing (TDD, RED → GREEN per item)

- `shared/toast.test.ts` — action button renders with its label; click runs `onClick` then removes
  the toast; a plain `toast(msg, kind)` is unchanged; `duration` honoured.
- `shared/relativeTime.test.ts` — each bucket boundary (`<60s`, minutes, hours, days).
- `shared/history.test.ts` — `describeOperation` for each kind + unknown payload.
- `shared/apiClient.test.ts` — `getOperations` (URL + `limit`), `undoOperation` (POST URL).
- `background/handlers.test.ts` — `TAB_DELETE`/`GROUP_SPLIT` return `operationId` from a mocked
  `getOperations`; `OPERATION_UNDO` writes `sessionTouchedAt` on success and
  returns `{ok:false}` on a thrown error; `OPERATIONS_LIST` returns the rows.
- `manager/HistoryPanel.test.tsx` — rows render kind + description; Undo button only on
  forward-and-not-undone rows; clicking sends `OPERATION_UNDO` and refetches; empty state.
- `manager/TabRow.test.tsx` — Remove shows an action toast; clicking it sends `OPERATION_UNDO`
  with the returned id; missing id → plain toast.
- `manager/GroupRow.test.tsx` — split success toast carries Undo; clicking sends `OPERATION_UNDO`.
- `manager/MaintenancePanel.test.tsx` — `removeIds` shows one aggregated toast; its Undo fires one
  `OPERATION_UNDO` per collected id.
- `manager/App.test.tsx` — the new History button opens the panel modal.
- `e2e/undo.spec.ts` (real backend, real service worker): create a session + tab through the sync
  API, open the manager, Remove the tab, click Undo on the toast, assert the tab reappears (poll
  `GET_SESSION`); then do a second Remove and undo it from the History panel instead of the toast.
- `node scripts/check-english.mjs` clean; `npx tsc --noEmit` 0; `npx jest`; `npm run build`;
  `npx playwright test`.

---

## Defer (YAGNI)

- **Round B:** client-side undo for `close-to-save`, `dedupe-close`, `stale-close`, `restore`
  (P5-D2) — needs a client-side store because the backend logs nothing.
- **`GROUP_DELETE` / `SESSION_DELETE` undo** — not logged; would need cascading-restore backend
  work (recorded in `docs/decisions.md`).
- **Redo affordance in the UI** — the backend's undo-of-undo exists (P5-D6) and `undo` rows are
  shown read-only, but no UI toggles them this round.
- **Push-style live history** — the panel refetches on demand; it does not subscribe to a
  `storage` marker to auto-update while open. Revisit only if the panel is left open in practice.
# Extension Undo UI (P5 Phase 2, round B) — Design

**Date:** 2026-10-08  
**Status:** Design approved by user (single slot, per-trigger-surface toast, auto-archive toast) before writing  
**Plan:** `docs/superpowers/plans/2026-10-08-undo-phase2-round-b.md` (written after this spec)  
**Roadmap:** `docs/superpowers/plans/2026-10-01-feature-roadmap.md` — P5  
**Round A:** `docs/superpowers/specs/2026-10-08-undo-phase2-design.md` (toast + History panel for the two
backend-logged kinds, already shipped)  
**Phase 1:** `docs/superpowers/specs/2026-10-08-undo-design.md` (backend subsystem, already shipped)

---

## Goal

Make the **last** Chrome-only window mutation reversible from a toast with an **Undo** button. The four
actions never touch the backend database (P5-D2), so they cannot appear in `GET /operations` and need a
client-side inverse store. This round is **extension-only** — the backend contract is unchanged and the
ai-service is untouched.

Round A covered the two database-mutating kinds (`tab-delete`, `split`) via the backend log. Round B is the
remaining half of Phase 2: the four **Chrome-only** kinds.

---

## Context (What Exists Today)

- **The four Chrome-only mutations** (all mutate real tabs/windows, none writes a database row):
  - `restore` — `background/handlers.ts` case `RESTORE` (session restore, creates tabs through
    `executeRestore`) and case `RESTORE_TABS` (the manager's per-row "restore a closed tab" button,
    `manager/TabRow.tsx`). Inverses: close the tabs that were created.
  - `close-to-save` — case `CLOSE_TO_SAVE` (closes the live tabs whose urls are in the session).
    Inverse: reopen them.
  - `dedupe-close` — case `TAB_CLOSE_DUPES` (the maintenance live-duplicate block closes every extra
    copy of one exact url, keeping the M3 keeper). Inverse: reopen the closed extras.
  - `stale-archive` — `executeArchivePlan` (the sweep groups stale open tabs into the per-window
    `Archived` group). Inverse: ungroup the tab ids it just grouped. This is valid because the sweep only
    ever archives a row that has an **ungrouped** live copy (`planStaleArchive`), so ungroup returns the
    tabs to exactly their prior state.
- **Storage.** `shared/storage.ts` stores extension state in `chrome.storage.local` (token, bindings,
  buffer, keep set, `closedSince`) and `chrome.storage.session` (the restore cursor). Only the
  background calls `chrome.*` directly (extension AGENTS rule).
- **Toast with action.** `shared/toast.ts` already supports `{ action: { label, onClick }, duration }`
  (P5b-D6); `manager/undoToast.ts` is the manager's single Undo-toast builder, and the popup imports the
  same `toast` (`popup/QuickActions.tsx`). The popup has a DOM body, so it can host the toast too.
- **Refresh chain.** Mutating handlers write `storage.local.sessionTouchedAt`; the manager `App`
  `storage.onChanged` listener (App.tsx:101-111) bumps `sessionTick` and refetches `GET_SESSION`, and it
  already watches `maintenanceReport`.
- **Restore already returns created ids** at the adapter level (`RestoreAdapter.createTab` returns the new
  tab id); the tab ids are discarded today. `executeArchivePlan` already knows exactly which ids it grouped
  (the ones it did not skip as failed).

---

## Decisions

### P5c-D1 — One client-side undo slot, last action wins
`chrome.storage.local.clientUndo` holds the inverse of the **most recent** Chrome-only mutation, or is
absent. A new successful mutation replaces it; an undo clears it; nothing else touches it. There is no
stack and no per-row history for client actions.

**Reason:** The user chose the smallest shape that still delivers undo — one slot, one toast, matching
round A's toast. A bounded stack plus merging these records into the History panel is a much larger round
and was explicitly declined.

### P5c-D2 — `restore` covers both `RESTORE` and `RESTORE_TABS`
Both create tabs and share one inverse (remove the created ids), so they share the `restore` kind. The
session restore records every id actually created (a cancelled or partial restore records only what it
made); the single-tab restore records its one id.

**Reason:** They are the same product action at two scopes; splitting them into two kinds would duplicate
the record, the inverse and the toast for no behavioural difference.

### P5c-D3 — The Undo toast appears on the surface that triggered the action
- Manager inline: `MaintenancePanel.closeExtras` (`dedupe-close`) and `TabRow`'s restore-tab button
  (`restore`).
- Popup inline: `QuickActions.handleRestore` and `handleCloseToSave`.
- Background auto-archive (`stale-archive`): the **manager** shows the toast, driven by the
  `clientUndo` storage change. The SW has no DOM and shows nothing itself.

**Reason:** Each surface already owns a toast host and knows when its own action finished. The
auto-archive has no user surface, so the only place its toast can live is the manager reacting to the
storage slot. Restricting the manager's slot listener to `kind === 'stale-archive'` keeps
manager-triggered actions from double-toasting.

### P5c-D4 — The auto-archive writes the slot only when it actually archived something
`executeArchivePlan` writes `clientUndo` (kind `stale-archive`, the grouped ids) only when it grouped at
least one tab; an archive that grouped nothing leaves any existing slot alone. After the first run the
same rows are grouped, so `planStaleArchive` returns them as handled and the toast does not repeat.

**Reason:** A toast for a no-op sweep would be noise, and overwriting an unrelated pending undo with an
empty one would make it unreachable. An automatic action still deserves an undo affordance because it
moves the user's tabs, which is exactly why the user asked for it.

### P5c-D5 — The auto-archive inverse is `tabs.ungroup`
The recorded payload is the list of tab ids the archive actually grouped; the inverse calls
`chrome.tabs.ungroup(ids)`. Because only ungrouped copies are eligible (`planStaleArchive`), ungroup
restores the exact prior membership, and Chrome drops the `Archived` group when its last tab leaves.

**Reason:** The archive is a pure group-move, so its inverse is the one Chrome call that reverses it.
Reopening/recreating tabs would be wrong here — the tabs were never closed.

### P5c-D6 — No redo, no history stack, no group/session deletes
A client-side action is undoable exactly once (the slot is cleared after use); there is no redo and no
list of past client actions. `GROUP_DELETE` and `SESSION_DELETE` remain unlogged and out of scope.

**Reason:** Same scope discipline as round A and the user's chosen shape. Undo-of-undo for the backend
log exists (P5-D6) but is a backend concept; there is no client-side equivalent worth building now.

---

## Contract

### Types (`shared/types.ts`)

```ts
export interface ClientUndoRecord {
  kind: 'restore' | 'close-to-save' | 'dedupe-close' | 'stale-archive';
  /** For 'restore' / 'stale-archive': the Chrome tab ids to close / ungroup. */
  tabIds: number[];
  /** For 'close-to-save' / 'dedupe-close': the tabs to reopen, in that window. */
  tabs: { url: string; windowId: number }[];
  createdAt: number;
}
```
(`tabIds` and `tabs` are both present for a uniform shape; the unused one is `[]`. A discriminated union
is also acceptable if it reads better in the engine — the plan picks one and pins it.)

### Storage (`shared/storage.ts`)

```ts
getClientUndo(): Promise<ClientUndoRecord | null>;
setClientUndo(r: ClientUndoRecord | null): void;
```

### Protocol (`shared/protocol.ts`)

```ts
| { type: 'CLIENT_UNDO' }
```
`CLIENT_UNDO` → `data: { kind: ClientUndoRecord['kind'] }`; `ok:false` (with an `error`) when the slot is
absent or the inverse throws.

### Engine (`shared/engine/clientUndo.ts`, new)

```ts
export interface ChromeUndoAdapter {
  remove(ids: number[]): Promise<void>;
  create(opts: { windowId: number; url: string }): Promise<void>;
  ungroup(ids: number[]): Promise<void>;
}
export async function applyClientUndo(
  adapter: ChromeUndoAdapter,
  record: ClientUndoRecord,
): Promise<void>;
```
Pure over the adapter, so it unit-tests with a fake. `restore`/`stale-archive` → `remove` / `ungroup` with
`tabIds`; `close-to-save`/`dedupe-close` → `create` for each `tabs` entry.

### Catalog keys (both `en` and `vi`)

`undo.toast.restored`, `undo.toast.closedToSave`, `undo.toast.dupesClosed`, `undo.toast.archived`,
`error.undoFailed` (an `undo` failure already exists as `error.undoFailed` from round A — reuse it, do not
add a second key). The Undo button reuses `history.undo`.

---

## UI

- **Manager (`manager/clientUndoToast.ts`, new)** — mirrors `undoToast.ts`: `showClientUndoToast(message, t)`
  renders the toast with the `history.undo` action firing `CLIENT_UNDO`, `duration: 5000`, and surfaces a
  rejected/thrown send through `errorMessage`.
- **`MaintenancePanel.closeExtras`** — after `send({ TAB_CLOSE_DUPES })` succeeds with `closed > 0`, show
  `undo.toast.dupesClosed`.
- **`TabRow` restore button** — after `RESTORE_TABS` succeeds with `opened > 0`, show `undo.toast.restored`.
- **`App` slot listener** — when `changes.clientUndo` arrives with `kind === 'stale-archive'` and a
  non-empty `tabIds`, show `undo.toast.archived`.
- **`QuickActions.handleRestore` / `handleCloseToSave`** — switch from fire-and-forget to awaiting the
  response, then show the matching toast; keep their existing no-op guards.

---

## Error handling

| Case | Behaviour |
|---|---|
| `CLIENT_UNDO` with no slot | `{ ok:false, error }`; the toast caller surfaces `errorMessage` (the button is only shown right after a write, so this is a rare race) |
| `CLIENT_UNDO` inverse throws (tab already closed/gone) | `{ ok:false }`; `error.undoFailed` toast |
| A mutation wrote no slot (e.g. `close-to-save` closed 0 tabs) | Plain outcome, no Undo toast |
| Auto-archive grouped 0 tabs | No slot write, no toast; a pending slot from a prior action survives |
| Popup closes before the toast is clicked | Undo simply unavailable (accepted, toast-only) |
| `CLIENT_UNDO` on the popup path | The popup sends the message the same way it sends everything else; no new transport |

---

## Testing (TDD, RED → GREEN per item)

- `shared/engine/clientUndo.test.ts` — each kind calls the right adapter methods with the right args; an
  empty record is a no-op; a throwing adapter rejects.
- `shared/storage.test.ts` — `getClientUndo`/`setClientUndo` round-trip and default absent.
- `background/handlers.test.ts` — each of the four handlers writes the expected slot on success (and not
  when it did nothing); `CLIENT_UNDO` runs the inverse, clears the slot and writes `sessionTouchedAt`;
  `CLIENT_UNDO` with no slot returns `{ ok:false }`.
- `manager/MaintenancePanel.test.tsx` — a dedupe close shows the Undo toast; clicking it sends `CLIENT_UNDO`.
- `manager/TabRow.test.tsx` — restore shows the Undo toast; clicking sends `CLIENT_UNDO`.
- `manager/App.test.tsx` — a `clientUndo` change with kind `stale-archive` shows the toast; another kind
  does not.
- `popup/QuickActions.test.tsx` — restore and close-to-save await the response and toast.
- `e2e/undo.spec.ts` (extend, real backend + real service worker + real tabs): a real `TAB_CLOSE_DUPES`
  then Undo reopens the copies; a real sweep auto-archive then Undo ungroups the tabs.
- `node scripts/check-english.mjs` clean; `npx tsc --noEmit` 0; `npx jest`; `npm run build`;
  `npx playwright test`.

---

## Defer (YAGNI)

- **Stack / History-panel integration for client actions** — declined for round B (P5c-D1).
- **Redo (undo-of-undo) for client actions** — the backend has it (P5-D6); the client slot has no redo.
- **Reopen fidelity** — reopened tabs land ungrouped at the window end; no position/group restore.
- **`GROUP_DELETE` / `SESSION_DELETE` undo** — not logged, needs cascading-restore backend work
  (recorded in `docs/decisions.md`).

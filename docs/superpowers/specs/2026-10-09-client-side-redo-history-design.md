# Extension Redo + History for client-only actions (P5 Phase 2, round C) — Design

**Date:** 2026-10-09  
**Status:** Design approved by user (one list + one cursor, merged into the existing History panel, session-scoped) before writing  
**Plan:** `docs/superpowers/plans/2026-10-09-client-side-redo-history.md` (written after this spec)  
**Roadmap:** `docs/superpowers/plans/2026-10-01-feature-roadmap.md` — P5  
**Round A:** `docs/superpowers/specs/2026-10-08-undo-phase2-design.md` (toast + History panel for the two backend-logged kinds, shipped)  
**Round B:** `docs/superpowers/specs/2026-10-08-undo-phase2-round-b-design.md` (one undo slot + toasts for the four Chrome-only kinds, shipped)  
**Phase 1:** `docs/superpowers/specs/2026-10-08-undo-design.md` (backend subsystem, shipped)

---

## Goal

Give the four **Chrome-only** actions (`restore`, `close-to-save`, `dedupe-close`, `stale-archive`) a
**redo** and a visible **history**, replacing round B's single-use undo slot. The user undoes and redoes
these actions many times over the list, and sees them in the same History panel as the backend-logged
kinds. This round is **extension-only** — the backend contract is unchanged and the ai-service is
untouched.

## Why a new round

Round B deliberately limited the client side to one slot with no redo and no history (P5c-D1, P5c-D6); its
own spec listed "Stack / History-panel integration" and "Redo for client actions" as declined. This round
is exactly those two deferrals. It supersedes **P5c-D1** (one slot) and **P5c-D6** (no redo, no history)
for the client actions; every other round-B decision stands.

---

## Context

- The round-B store is `chrome.storage.local.clientUndo`: a single `ClientUndoRecord`
  (`{ kind, tabIds, tabs, createdAt }`). `applyClientUndo(adapter, record)` (`shared/engine/clientUndo.ts`)
  runs only the **inverse**; the `CLIENT_UNDO` handler (`handlers.ts:728`) applies it, clears the slot, and
  writes `sessionTouchedAt` for every kind except `stale-archive` (correction P5c-C2).
- Five write sites create the record today: `RESTORE` / `RESTORE_TABS` (`restore`), `CLOSE_TO_SAVE`,
  `TAB_CLOSE_DUPES`, and the sweep's auto-archive (`stale-archive`, only when it grouped ≥1 tab).
- `manager/HistoryPanel.tsx` already renders the backend log (`OPERATIONS_LIST`, a `Modal` opened from the
  topbar History button) with one-way Undo per actionable row (round A). It is the agreed home for the
  client rows.
- The manager is an extension page but follows the AGENTS rule "the UI never calls `chrome.*`"; it reaches
  the service worker through `manager/service.ts` (`send`). So the client list must be served by the SW.
- `chrome.storage.session` is already used (the restore cursor) and dies with the browser — the natural
  store for entries whose `tabId`s are only valid in the current browser session.

### The redo problem this round must solve

A round-B record has enough data to run the **inverse**, not the **forward** action again:
- `close-to-save` / `dedupe-close` store the closed tabs' `{ url, windowId }`; re-applying the forward
  close needs the **new** ids the undo created.
- `restore` stores the created `tabIds` but not the URLs; re-applying the forward open needs the URLs.

So an entry must carry **both** the URLs and a set of live tab ids, and whichever direction **creates
tabs** must hand its new ids back so the opposite direction can address them next time.

---

## Decisions

### P5d-D1 — One list with one cursor, session-scoped, max 20
`chrome.storage.session.clientHistory` holds `{ entries: ClientHistoryEntry[]; cursor: number }`.
`entries[0..cursor)` are **applied** (forward state); `entries[cursor..]` are **undone**. A new action
**truncates the redo tail** at `cursor`, appends its entry, and advances the cursor; the list is trimmed to
the newest 20 entries and the cursor is clamped after a trim. The store is `storage.session`, so it dies
with the browser.

**Reason:** One array plus one integer is the smallest structure that gives multi-level undo and redo, with
no separate undo/redo stacks to keep consistent. `storage.session` is required for correctness: entries
reference live tab ids, which are meaningless after a restart, so persisting them would create entries that
can only fail. Backend rows still persist and carry the cross-session audit value.

### P5d-D2 — An entry carries both `tabs` and `tabIds`; the engine takes a direction and returns created ids
Every entry is the round-B record plus a stable `id` and an optional `windowId`; `tabs`
(`{ url, windowId }`, always populated) is the URL side of the action, and `tabIds` is the **current** live
id side. The engine exposes `applyClientAction(adapter, entry, direction: 'undo' | 'redo')` returning
`{ createdIds: number[] }`; after any step that created tabs, the reducer sets `entry.tabIds = createdIds`.
Per kind:

| kind | forward (`redo`) | inverse (`undo`) |
|---|---|---|
| `restore` | open `tabs` | close `tabIds` |
| `close-to-save` / `dedupe-close` | close `tabIds` | open `tabs` |
| `stale-archive` | group `tabIds` (title `Archived`) | ungroup `tabIds` |

`stale-archive` never changes ids, so its two directions use the same `tabIds`.

**Reason:** One serializable shape (no closures — they cannot go in `storage`) and one function that both
directions share. Capturing the created ids at the moment a direction opens tabs is the only honest way to
keep the opposite direction pointing at the live tabs; forgetting it would make a redo close a stale id.

### P5d-D3 — `restore` still covers both `RESTORE` and `RESTORE_TABS`
Unchanged from P5c-D2; both open tabs and share the same two directions.

### P5d-D4 — `CLIENT_UNDO` becomes "step the cursor back one"; new `CLIENT_HISTORY_LIST` and `CLIENT_HISTORY_STEP`
`{ type: 'CLIENT_UNDO' }` keeps its name and result shape (`{ ok, kind? }`) but now undoes the entry at
`cursor - 1` and decrements the cursor, so every round-B toast keeps working with no change. The panel
drives the list through `{ type: 'CLIENT_HISTORY_LIST' }` (→ `{ entries, cursor }`) and
`{ type: 'CLIENT_HISTORY_STEP'; direction: 'undo' | 'redo' }` (→ the new `{ entries, cursor }`).

**Reason:** The toast is a one-tap "undo the last thing"; the panel is the timeline. Keeping the toast's
message makes this round backward compatible with round B's UI, and the step message keeps the cursor the
SW's single source of truth instead of letting the UI compute it.

### P5d-D5 — The client rows merge into the existing History panel, sorted by time
`HistoryPanel` loads `OPERATIONS_LIST` and `CLIENT_HISTORY_LIST` and renders one timeline sorted by
`createdAt` descending (client and backend rows interleaved; ties broken by client-first so a just-performed
client action reads at the top). Client rows show Undo only on `entries[cursor - 1]` and Redo only on
`entries[cursor]`; all other client rows are read-only. Backend rows keep their round-A one-way Undo.

**Reason:** The user asked for one history, not a second place to look. The "one Undo target + one Redo
target" rule is the cursor model made visible, and it is honest: the cursor can only move one step at a
time, so only those two rows can act.

### P5d-D6 — A new action after an undo discards the redo tail
Per P5d-D1's truncation. This is the standard editor behaviour and avoids a branch in the cursor model.

### P5d-D7 — `sessionTouchedAt` is written on every step except `stale-archive`
Carries correction **P5c-C2** forward to both directions: any step that changed the session's tabs (all
kinds but `stale-archive`) writes `storage.local.sessionTouchedAt` so the manager refetches; a
`stale-archive` step does not, or the refetch sweep would immediately re-archive the tabs the step just
released.

**Reason:** Identical to round B — the marker exists to refresh the session view, and the sweep must not
undo the undo.

### P5d-D8 — A failed step leaves the list and cursor untouched
If a direction throws (a referenced tab was closed by the user, a group call fails), the handler returns
`{ ok: false, error: 'undo-failed' }`, keeps `entries`/`cursor` as they were, and the UI surfaces
`error.undoFailed` (the round-A key — do not add a second). The entry stays retryable.

**Reason:** A half-applied step that also advanced the cursor would desynchronise the timeline from reality;
leaving it retryable is the round-B failure rule (keep the slot on throw).

### P5d-D9 — The list is session-scoped and is not merged into the backend log's persistence
After a restart the panel shows only backend rows. This is a consequence of P5d-D1, recorded so it is not
read as a bug.

---

## Contract

### Types (`shared/types.ts`)

```ts
export type ClientUndoKind = 'restore' | 'close-to-save' | 'dedupe-close' | 'stale-archive';

export interface ClientHistoryEntry {
  /** Stable key for the UI list. */
  id: string;
  kind: ClientUndoKind;
  /** The URL side; always populated so the forward open can run. */
  tabs: { url: string; windowId: number }[];
  /** The current live-id side; replaced with the ids a step just created. */
  tabIds: number[];
  /** For 'stale-archive': the window whose group is (re)created. */
  windowId?: number;
  createdAt: number;
}

export interface ClientHistory {
  entries: ClientHistoryEntry[];
  cursor: number;
}
```

`ClientUndoRecord` is replaced by `ClientHistoryEntry` (the extra fields are additive; `id`/`windowId` are
new). `MAX_CLIENT_HISTORY = 20`.

### Engine (`shared/engine/clientUndo.ts`)

```ts
export interface ChromeUndoAdapter {
  remove(ids: number[]): Promise<void>;
  create(opts: { windowId: number; url: string }): Promise<{ id?: number }>;
  ungroup(ids: number[]): Promise<void>;
  group(ids: number[], windowId: number): Promise<void>;
}

export async function applyClientAction(
  adapter: ChromeUndoAdapter,
  entry: ClientHistoryEntry,
  direction: 'undo' | 'redo',
): Promise<{ createdIds: number[] }>;
```

Pure and injectable. `createdIds` is non-empty only when the step used `create`.

### Storage (`shared/storage.ts`)

```ts
export const getClientHistory = async (): Promise<ClientHistory> =>
  ((await chrome.storage.session.get('clientHistory')).clientHistory as ClientHistory | undefined)
    ?? { entries: [], cursor: 0 };
export const setClientHistory = async (history: ClientHistory) => {
  await chrome.storage.session.set({ clientHistory: history });
};
```

The round-B `getClientUndo`/`setClientUndo` and the `storage.local.clientUndo` key are removed (no
back-compat migration: `storage.session` plus a source change ship together, and a leftover local key is
inert).

### Protocol (`shared/protocol.ts`)

```ts
| { type: 'CLIENT_UNDO' }                                        // step cursor back one (round-B toasts)
| { type: 'CLIENT_HISTORY_LIST' }                                // -> ClientHistory
| { type: 'CLIENT_HISTORY_STEP'; direction: 'undo' | 'redo' }    // -> ClientHistory
```

### Pure history helpers (`shared/engine/clientHistory.ts`, new)

`pushClientEntry(history, entry): ClientHistory`, `stepClientHistory(history, direction)`, and
`applyStepToEntry(entry, direction, createdIds)` keep the cursor/truncation/patch math out of the handler
and unit-testable without `chrome`.

### Catalog (`shared/i18n/messages.ts`)

New keys, both locales: `history.kind.restore`, `history.kind.closeToSave`, `history.kind.dedupeClose`,
`history.kind.staleArchive`, `history.redo`. Reuse `history.undo`, `history.undone`, `error.undoFailed`.
`kindKey` in `shared/history.ts` is extended to map the four kinds (and `describeOperation` is not used for
client rows — the client row description is the kind label + the time).

---

## UI

- `HistoryPanel` gains a second load (`CLIENT_HISTORY_LIST`), merges it with `OPERATIONS_LIST` into one
  sorted list, and renders client rows with the shared row markup. The round-A load-failure/empty handling
  applies to the merged list; a client-list failure degrades to backend rows only (do not fail the whole
  panel).
- Client row: kind label, time, and an Undo button on `cursor - 1` or a Redo button on `cursor`; a client
  row that is undone shows the existing `history.undone` badge.
- After a step the panel replaces its `clientHistory` state from the response (no refetch of the backend
  list).
- Backend Undo unchanged; the client step and the backend undo coexist in the same list.

## Error handling

| Case | Behaviour |
|---|---|
| `CLIENT_HISTORY_STEP` with an empty list, or undo at `cursor = 0`, or redo at `cursor = length` | `{ ok:false, error:'undo-failed' }`; no state change (the UI only offers the valid direction, so this is a race) |
| A step throws (tab gone) | `{ ok:false }`; list + cursor unchanged; `error.undoFailed` toast |
| `CLIENT_HISTORY_LIST` on a fresh profile | `{ ok:true, data:{ entries:[], cursor:0 } }` |
| Client list load fails while backend rows load | Render backend rows; client section absent |
| Toast `CLIENT_UNDO` with no history | `{ ok:false }`; round-B toast callers already surface `errorMessage` |

## Testing (TDD, RED → GREEN per item)

- `shared/engine/clientHistory.test.ts` — push truncates the redo tail, trims to 20 and clamps the cursor;
  step math; the id patch after a created-tabs step.
- `shared/engine/clientUndo.test.ts` — each kind + direction calls the right adapter methods with the right
  args and returns `createdIds`; a throwing adapter rejects.
- `shared/storage.test.ts` — `getClientHistory` default and round-trip.
- `background/handlers.test.ts` — the five write sites append to the history (and not when they did
  nothing); `CLIENT_UNDO` and `CLIENT_HISTORY_STEP` move the cursor, patch ids, and write
  `sessionTouchedAt` except for `stale-archive` (carrying P5c-C2); a throw leaves the history unchanged.
- `manager/HistoryPanel.test.tsx` — merged sort; Undo on `cursor-1`, Redo on `cursor`, no button elsewhere;
  a step updates the list.
- `manager/*` toast tests — unchanged round-B behaviour (the toast still sends `CLIENT_UNDO`).
- `e2e/undo.spec.ts` (extend) — a real dedupe-close, then panel Undo, then panel Redo, then Undo: the live
  tab count goes 1 → 2 → 1 → 2 and the client row shows the right affordance.
- `node scripts/check-english.mjs` clean; `npx tsc --noEmit` 0; `npx jest`; `npm run build`;
  `npx playwright test`.

## Defer (YAGNI)

- **Server-side redo exposure** — the backend toggle exists (P5-D6); the panel keeps one-way backend Undo
  (P5b-D3).
- **`GROUP_DELETE` / `SESSION_DELETE`** — still unlogged; needs cascading-restore backend work.
- **Reopen fidelity** — reopened tabs land ungrouped at the window end; no position/group restore.
- **Cross-restart client history** — deliberate (P5d-D1/D9): the ids would be dead.

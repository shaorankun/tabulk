# Durable client-side history across a browser restart (P5 Phase 2, round D) — Design

**Date:** 2026-10-11
**Status:** Design approved by user (keep undo/redo working when the tabs can be re-found by URL; unresolved rows read-only)
**Plan:** `docs/superpowers/plans/2026-10-11-durable-client-history.md` (written after this spec)
**Roadmap:** `docs/superpowers/plans/2026-10-01-feature-roadmap.md` — P5
**Round C:** `docs/superpowers/specs/2026-10-09-client-side-redo-history-design.md` (undo + redo + history, `storage.session`, shipped)
**Round B:** `docs/superpowers/specs/2026-10-08-undo-phase2-round-b-design.md` (one undo slot + toasts, shipped)
**Item 1 (same effort):** `docs/decisions.md` P5e-D1 (server-side redo in the panel, shipped)

---

## Goal

Make the four **Chrome-only** history entries (`restore`, `close-to-save`, `dedupe-close`,
`stale-archive`) survive a browser restart. After a restart the History panel still lists them, and a
row stays actionable **when the tabs it refers to can be re-found by URL**; a row whose tabs are gone
renders read-only. The undo/redo *direction* that opens tabs by URL (undo of a close, redo of an open)
stays available even when the recorded ids are dead. This round is **extension-only** — the backend
contract is unchanged and `ai-service/` is untouched.

## Why a new round

Round C stored the client history in `chrome.storage.session` (P5d-D1) precisely because a stored
`tabId` is only valid in the live browser, and recorded "the client history is session-scoped and dies
with the browser" as P5d-D9. This round reverses that storage choice and the "dies with the browser"
consequence, and adds the id-repair that makes a durable store safe. It supersedes the `storage.session`
clause of **P5d-D1** and the whole of **P5d-D9**; every other round-C decision stands.

---

## Context

- `ClientHistoryEntry` (`shared/types.ts`) is `{ id, kind, tabIds: number[], tabs: { url, windowId }[], createdAt }`.
  `tabs` is always populated (round C, P5d-D2); `tabIds` are the **current live ids** and are rewritten
  after any direction that creates tabs (Review Focus 1).
- `ClientHistory` is `{ entries, cursor }`, capped at 20 (`CLIENT_HISTORY_MAX`). `entries[0..cursor)` are
  applied, `entries[cursor..)` are undone.
- The store helpers are `getClientHistory` / `setClientHistory` over `chrome.storage.session.clientHistory`
  (`shared/storage.ts:80`).
- `applyClientAction(adapter, entry, direction)` (`shared/engine/clientUndo.ts`) opens tabs by URL
  (`adapter.create({ windowId, url })`) or acts on ids (`remove`, `ungroup`, `group`), and returns
  `{ createdIds }`.
- The `CLIENT_UNDO` / `CLIENT_HISTORY_STEP` / `CLIENT_HISTORY_LIST` handlers live in `background/handlers.ts`
  (`:751`, `:774`). `CLIENT_HISTORY_LIST` returns `history ?? { entries: [], cursor: 0 }`.
- `manager/HistoryPanel.tsx` merges backend rows and client entries into one timeline; a client row is
  Undo only at `cursor - 1`, Redo only at `cursor` (P5d-D5). The UI never calls `chrome.*` (AGENTS rule).
- The manager already uses a durable `chrome.storage.local` for the token and settings, so an extension
  update or restart keeps the session.

### The danger a durable store introduces

A `tabId` is only meaningful in the browser session that handed it out. Chrome **reuses** numeric ids
across sessions. If a durable entry is acted on with a stale id, `remove(ids)` / `ungroup(ids)` can hit a
**different tab** the user has open — silent data loss. Every id that reaches the engine after a restart
must therefore be re-validated against the live tabs, never trusted blindly.

### The direction asymmetry (why "actionable" is not one boolean)

- `restore` forward **opens** tabs; its **undo** closes them (needs ids), its **redo** reopens them (URL).
- `close-to-save` / `dedupe-close` forward **close** tabs; their **undo** reopens them (URL), their **redo**
  closes them (needs ids).
- `stale-archive` forward **groups** tabs, its undo **ungroups** (both need ids).

So the id-free ("URL") directions are exactly `restore`-redo and `close-kind`-undo. Those keep working
after a restart **even when the recorded ids are dead**; every other direction needs the ids re-found.
This asymmetry is what keeps "undo a close-to-save after restart" (the headline use case) working.

---

## Decisions

### P5f-D1 — The client history moves to `chrome.storage.local`

`getClientHistory` / `setClientHistory` read and write `chrome.storage.local.clientHistory`; the shape
`{ entries, cursor }` and the cap of 20 are unchanged. **Supersedes the `storage.session` clause of
P5d-D1 and all of P5d-D9.**

**Reason:** the user asked for the history to survive a restart, and `storage.session` is cleared when the
browser closes. `storage.local` is the store the manager already trusts for the token and settings. The
cap stays 20 so the durable store cannot grow without bound; no age-based pruning is added (YAGNI).

### P5f-D2 — Reconciliation is verify-then-repair by `(id, url)`, then `url`; no boot marker

A pure `resolveEntryTabs(entry, liveTabs)` (`LiveTab = { id: number; url: string; windowId: number }`)
returns a repaired copy of the entry plus a `found` count:

1. For each recorded tab `i`, use `entry.tabIds[i]` **only if** some (unused) live tab has that exact `id`
   **and** the same `url` (the pair check defeats id reuse).
2. Otherwise match a live tab by `url === entry.tabs[i].url` (first unused match wins).
3. A matched tab takes the matched live `id` and the matched live `windowId`; an unmatched tab keeps the
   stored `id` (harmless — an id direction never acts when `found < tabs.length`) and the stored
   `windowId` (a URL reopen of it is covered by D6). The repaired `tabIds` keeps index alignment with
   `tabs` (length always equals `tabs.length`). `found` is how many of the entry's tabs were matched.

There is **no** session/boot marker. Within a session the stored ids pass step 1 and are used as-is, so
behaviour is identical to round C (no URL matching, no duplicate-URL risk). After a restart the ids fail
step 1 and URL matching takes over.

**Reason:** a boot marker is an extra persisted field that can drift; the `(id, url)` check detects a
restart by the *effect* (the stored ids no longer name the recorded URLs) and is the same check that makes
reuse safe. The pair check is what makes URL matching a *fallback* rather than the normal path.

### P5f-D3 — Actionability is direction-aware

A pure `needsLiveIds(kind, direction)` is `true` for `restore`-undo, `close-kind`-redo, `stale-archive`-undo
and `stale-archive`-redo, and `false` for `restore`-redo and `close-kind`-undo (the URL directions). A row
is actionable in a direction **iff** `!needsLiveIds(kind, direction) || found === entry.tabs.length`.

**Reason:** the asymmetry above. A URL direction never reads ids, so it is safe even with `found === 0`; an
id direction must see every recorded tab or it would act on a partial (possibly wrong) set.

### P5f-D4 — `CLIENT_HISTORY_LIST` returns a view, and the panel gates its buttons on it

The handler returns `{ entries, cursor, found }` where `entries` carry the **repaired** `tabIds` and
`found` is `Record<entryId, number>`. `HistoryPanel` keeps its cursor-edge rule and adds the
`P5f-D3` condition to `canUndo` / `canRedo`; a non-actionable edge row renders with **no** button
(read-only). Backend rows are unchanged.

**Reason:** the user chose "unresolved → read-only", so the panel must know which rows resolved. Returning
the repaired ids and the `found` count (rather than a precomputed boolean) keeps the direction logic in the
pure helper both the panel and the SW already share.

### P5f-D5 — The action path resolves the edge entry first

`CLIENT_UNDO` / `CLIENT_HISTORY_STEP` call `resolveEntryTabs` on the edge entry before
`applyClientAction`. If the direction `needsLiveIds` and `found < entry.tabs.length`, the handler returns
`{ ok:false, error:'undo-failed' }` **with no state change** (the cursor does not move, matching P5d-D8).
Otherwise it applies, and rewrites `tabIds` from `createdIds` exactly as round C does.

**Reason:** the resolve at action time is what makes the posted view honest even if the panel was stale, and
it is the single place the invariant "no stale id reaches the engine" is enforced.

### P5f-D6 — A dead `windowId` falls back to the current window

A tab matched during resolution carries its matched live `windowId`, so an id direction (e.g.
`stale-archive` redo, which groups by window) and a URL reopen both use a live window for a tab that still
exists. A tab that no longer exists keeps its recorded `windowId`; when a reopen tries to create it and
Chrome rejects the (dead) `windowId`, `ChromeUndoAdapter.create` retries **without** `windowId` so the tab
opens in the current window. `ChromeUndoAdapter.create` keeps its `{ windowId: number; url: string }` shape.

**Reason:** window ids are session-scoped exactly like tab ids; `chrome.tabs.create({ windowId })` rejects a
dead id. Omitting it on retry is the documented way to let Chrome pick the current window and avoids a
whole-browser startup edge case failing the headline undo. The retry lives in the one concrete adapter, so
the pure engine is untouched and an in-session reopen still lands in the window it was closed from.

### P5f-D7 — Repairs are never persisted

`resolveEntryTabs` output lives only in the `CLIENT_HISTORY_LIST` view and in the action that consumes it.
The only `tabIds` write is the round-C `createdIds` rewrite after a real, applied step.

**Reason:** a URL match made from a transient live-tab snapshot must not overwrite the recorded state, or a
later read inside the same session could disagree with the stored ids. The stored ids are only ever the ids
the engine actually created.

### P5f-D8 — Non-goals (recorded, not forgotten)

Undo/redo of a row whose tabs are **permanently** gone (no URL match) — it is read-only. Toasts surviving a
restart (they are ephemeral by design). The two backend-logged kinds (already durable server-side). A
durable window binding or a durable restore cursor. Any backend or `ai-service/` change.

### P5f-S1 — Supersede rows

Supersedes the `storage.session` clause of **P5d-D1** and all of **P5d-D9**. Every other round-C decision
(P5d-D2..D8) stands unchanged.

---

## Data model

- `ClientHistory` (`shared/types.ts`): unchanged `{ entries: ClientHistoryEntry[]; cursor: number }`.
- `ClientHistoryEntry`: unchanged.
- `LiveTab` (new, `shared/types.ts`): `{ id: number; url: string; windowId: number }`.
- `ClientHistoryListResult` (new, `shared/types.ts`): `{ entries: ClientHistoryEntry[]; cursor: number; found: Record<string, number> }`.

## Engine (`shared/engine/clientHistory.ts`)

```ts
export function needsLiveIds(kind: ClientActionKind, direction: Direction): boolean
export function resolveEntryTabs(
  entry: ClientHistoryEntry,
  liveTabs: LiveTab[],
): { entry: ClientHistoryEntry; found: number }
export function canStep(entry: ClientHistoryEntry, direction: Direction, found: number): boolean
```

`canStep` is `!needsLiveIds(kind, direction) || found === entry.tabs.length`.

## Data flow

- **Read:** `CLIENT_HISTORY_LIST` → `getClientHistory()` → `chrome.tabs.query({})` → for each entry
  `resolveEntryTabs` → return `{ entries (repaired), cursor, found }`.
- **Step:** `CLIENT_UNDO` / `CLIENT_HISTORY_STEP` → `stepClientHistory` picks the edge entry →
  `resolveEntryTabs` → gate on `canStep` → `applyClientAction` (with the repaired entry) →
  `replaceClientEntry(tabIds = createdIds)` → `setClientHistory` → `sessionTouchedAt` for all kinds except
  `stale-archive` (P5c-C2 / P5d-D7).
- **Write sites:** unchanged; `appendClientAction` now writes to `storage.local` via the moved helpers.

## Error handling

- Id direction under-resolved → `{ ok:false, error:'undo-failed' }`, cursor unchanged (P5d-D8). The panel
  already maps `error.undoFailed`; a rejected `send` is already caught (P5b-T7-R1).
- `chrome.tabs.query` failure in `CLIENT_HISTORY_LIST` → return the history with `found` omitted/zero, so
  the list still renders and id directions render read-only rather than crashing.
- A malformed entry (missing `tabs`) is treated as `found === 0`, i.e. URL directions survive, id
  directions do not.

## Testing

- **Engine (`clientHistory.test.ts`):** `resolveEntryTabs` keeps a stored id when `(id, url)` match;
  repairs by URL when the id is missing; refuses an id reused for a different URL; `found` counts matches;
  `needsLiveIds` truth table; `canStep` for both a URL direction (`found === 0` → true) and an id direction
  (`found < tabs.length` → false).
- **Handlers (`handlers.test.ts`):** a restart is simulated by writing a history whose `tabIds` do not
  match `chrome.tabs.query`'s result, then `CLIENT_HISTORY_LIST` returns repaired ids + `found`;
  `CLIENT_UNDO` of a `close-to-save` with no matching ids still reopens by URL (the headline case);
  `CLIENT_HISTORY_STEP` redo of a `restore` with unresolved ids returns `{ ok:false }` and leaves the
  cursor unchanged; the adapter retries without `windowId` when `chrome.tabs.create` rejects a dead id.
- **Storage (`storage.test.ts`):** the helpers now round-trip through `chrome.storage.local` (the mock
  asserts the namespace).
- **E2E (`undo.spec.ts`):** a `persistentContext` with a **reused** profile dir — perform a close-to-save,
  close the context, relaunch with the same dir, open the History panel, assert the entry is still listed
  and Undo reopens the tabs. This is the only place a real restart is exercised.

## Files touched

- `extension/src/shared/types.ts` — `LiveTab`, `ClientHistoryListResult`.
- `extension/src/shared/storage.ts` — `session` → `local` for `clientHistory`.
- `extension/src/shared/engine/clientHistory.ts` — `needsLiveIds`, `resolveEntryTabs`, `canStep`.
- `extension/src/background/handlers.ts` — resolve in the three client handlers; the adapter's dead-window
  retry.
- `extension/src/manager/HistoryPanel.tsx` — consume the view's `found`, gate the buttons.
- Tests for each, plus the restart E2E.
- `docs/decisions.md` (P5f-D* + P5f-S1) and the root `AGENTS.md` history block.

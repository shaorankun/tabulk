# Session workspace: loaded/dormant bindings (2026-10-19) — Design

**Date:** 2026-10-19
**Status:** Design approved in chat on 2026-10-19. Two consequential additions (W11, W12) were not in
the chat summary and are flagged for review because the approved model makes them necessary.
**Plan:** not written yet (this spec is reviewed first).
**Scope:** `extension/` only. `backend/` and `ai-service/` are untouched; no API contract changes.

---

## Goal

Make a window binding mean **"this window is currently loaded with this session"**, instead of the
current meaning ("this window's tabs are merged into this session on the next capture"). A session is
therefore either **loaded** (owned by exactly one window) or **dormant** (saved, not open).

Loading a session must:

- swap the window's content: close the tabs that do not belong to the target session, reuse tabs
  whose URL is in both sessions, and open the target's missing tabs;
- never let one session's tabs leak into another (the current additive capture does exactly that);
- never let the 120-second cleanup delete a session that was merely switched away from;
- keep two windows bound to two sessions fully independent (capture, cleanup, open state, keep,
  restore, maintenance, close-to-save, and client history);
- preserve tabs that the user is about to lose: a final capture of the outgoing session, and a save
  path for tabs in an unbound window.

## Why this round

The current model was built around one loaded session and one window. With two windows and a
session switch it produces data corruption, not just a cosmetic mismatch:

1. **Capture pollution.** `CAPTURE_NOW` captures the whole current window and `mergeTabs` is
   additive (`shared/engine/merge.ts`), so after switching a window from session A to session B the
   next capture adds every A-only URL to B. Switching back adds B's URLs to A. The two sessions
   converge and stop being independent.
2. **The window becomes a union.** `BIND_SESSION` only rewrites the mapping
   (`handlers.ts:365`). Restoring B with `mode: 'missing'` opens only the URLs not already open, so
   A-only tabs stay open. The shared URLs in the reported scenario are "borrowed" from A; closing
   one affects both views.
3. **A naive close-on-switch destroys the old session.** The cleanup deletes any row that is not
   open in any window and is not kept (`shared/engine/cleanup.ts:17`), after 120 seconds. Closing A's
   tabs during a switch would therefore delete A's rows on the next `GET_SESSION`.
4. **Auto capture uses the last focused window.** `flushIfDirty` dispatches one `CAPTURE_NOW`
   (`background/alarms.ts:24`) and the handler uses `chrome.windows.getCurrent()`
   (`handlers.ts:325`). With two bindings, the other window is never captured, and its dirty flag is
   never cleared.
5. **Open state is global by URL.** `GET_STATE.openUrls` is built from `chrome.tabs.query({})`
   (`handlers.ts:296`), so a URL open in window B makes the same row in session A look open.
6. **Keep and cleanup state are global by URL.** `keepTabUrls` and `closedSince` are single maps
   (`shared/storage.ts:60-78`), so keeping a URL in A also protects it in B.
7. **Restore targets the focused window.** `RESTORE` ends with `chrome.windows.getCurrent()`
   (`handlers.ts:468`), and `RESTORE_TABS` opens into `open[0].windowId` (`handlers.ts:535`), which is
   whatever window owns the first queried tab.
8. **Close-to-save closes across all windows.** It queries every window and removes every tab whose
   URL is in the session (`handlers.ts:507`), so it can close the same URL in another session's
   window.
9. **Maintenance reads every window and stores one global report.** The sweep uses
   `chrome.tabs.query({})` (`handlers.ts:207`), and `maintenanceReport` is a single key, so a capture
   in one session can overwrite the report of another and archive tabs in the wrong window.
10. **No unload action exists.** "Close to save" closes tabs without unbinding, so the same cleanup
    hazard as (3) applies.
11. **Bindings outlive the browser.** Window ids are session-scoped and can be reused after a
    restart; `windows.onRemoved` may not fire on a hard exit. A stale binding can point at an
    unrelated new window.

## Context (verified on 2026-10-19)

- `WindowBinding` is `{ windowId, sessionId, dirty, lastSyncAt }` (`shared/types.ts:58`); bindings
  live in `chrome.storage.local.windowBindings` (`shared/storage.ts:36`).
- `captureWindow(adapter, windowId)` already queries one window and dedupes by URL inside it
  (`shared/engine/capture.ts:4`); the bug is which window the handler passes and what happens to the
  result.
- `planRestore(session, openUrls, mode)` dedupes against the URL set it is given
  (`shared/engine/restore.ts:4`); it is already the right function for a window-scoped swap if the
  caller passes only that window's URLs.
- `executeRestore` chunks 10 tabs per pass and persists a cursor in `chrome.storage.session`
  (`shared/engine/restore.ts:46`, `shared/storage.ts:54`), so a long open is already resumable.
- The service worker receives the sender as the second `onMessage` argument but drops it today
  (`background/index.ts:8`). The manager is a tab, so `sender.tab.windowId` is its window; the popup
  has no tab, and `windows.getCurrent()` there is the popup's window.
- The client history is global and durable (`storage.local.clientHistory`,
  `ClientHistoryEntry` in `shared/types.ts:103`). Reopening tabs from it uses the recorded
  `windowId` and, on failure, the current window (`handlers.ts:71`). With loaded/dormant sessions
  that can reopen one session's tabs inside another session's window.
- `CLOSE_TO_SAVE`, `TAB_CLOSE_DUPES`, `RESTORE`/`RESTORE_TABS` and the stale sweep append client
  history entries (`handlers.ts:240,511,542,688`).
- The maintenance report is stored under the single key `maintenanceReport`
  (`handlers.ts:249`) and read by `manager/MaintenancePanel.tsx`.
- `TAB_KEEP`/`TAB_CLOSE_KEEP`/`TAB_CLOSE_DUPES`/`ACTIVATE_TAB`/`RESTORE_TABS` all use
  `chrome.tabs.query({})` (`handlers.ts:532,554,657,672`).

---

## Decisions

### W1 — A binding means "loaded"; a session is loaded or dormant

`WindowBinding` gains `observedUrls: string[]` (absent on legacy bindings). A session is **loaded**
iff some binding names it, and **dormant** otherwise. Invariants:

- one binding per window (unchanged);
- **at most one binding per session** (new): the same session can never be loaded in two windows;
- a dormant session is never auto-cleaned (W5);
- a legacy `sessionId: null` binding names no session and is dropped when bindings are normalized
  (it can only have come from a hand-edited or pre-release profile).

**Reason:** every failure above comes from a binding that only tagged a window while the window's
content was allowed to differ from the session. Making the binding describe the content is the one
change that lets the existing additive `mergeTabs` stay correct: a tab opened in the loaded window
genuinely belongs to that session.

### W2 — Load makes the window an exclusive workspace

Loading a session into a window sets the window's `http(s)` tab set to the target session's URL set:

- **close**: every `http(s)` tab whose URL is not in the target;
- **keep**: target URLs already open (reuse them, do not close and reopen);
- **open**: target URLs not open, through the existing `planRestore`/`executeRestore` path.

Non-`http(s)` tabs (`chrome-extension://`, `chrome://`, `about:`, devtools, the manager tab) are
never closed and are never part of a session. Extra copies of the same URL in the window are left
untouched; the session can only represent one row per URL, and closing a second account tab would be
silent data loss. Duplicates are a recorded limitation, not a close target.

**Reason:** any tab left open that is not in the target would be captured into the target by the
next sync, which is exactly the reported pollution. The exclusive set is the invariant that makes
additive capture safe. Reusing shared URLs is what the user asked for: overlapping URLs must not be
closed and reopened.

### W3 — A final capture precedes every close; the load is confirmed

Before closing anything, the handler captures the outgoing binding's window into its session
(regardless of `captureMode`), and persists it either to the backend or to the existing
`syncBuffer`. If that capture cannot be persisted (auth failure or a non-network error), the load
aborts with no tab changes. A network failure that successfully queued the payload in the buffer is
safe, and the load may proceed once the target session has been fetched.

The UI always previews the load (`LOAD_PREVIEW`, W11) and confirms when anything changes:
`close > 0 || open > 0 || strays > 0`. If nothing changes (the window already matches the target),
the load binds silently. Loading the session that is already bound is a no-op; the Sync button is
the way to flush unsynced tabs.

**Reason:** the close is the destructive half. The final capture is the save step for tabs opened
since the last sync; without it, a switch can lose tabs that exist only in the window. The confirm
is required by the user and is also the only place the close set can be inspected.

### W4 — Strays are defined against the target; the user can save them

For an **unbound** window, a stray is an open `http(s)` URL that is not in the target session. The
load dialog offers:

- **Save as a new session** (default when the target has tabs): create a session, sync the stray
  tabs into it (buffer on network failure), then load the target. The strays are closed by the
  load; they are safe in the new dormant session.
- **Add to the target** (default when the target is empty): sync the strays into the target first;
  they then count as target URLs and stay open. This is the onboarding path for a new empty
  session.
- **Discard**: close them without saving.

A **bound** window has no strays: the final capture in W3 saves every open tab into the outgoing
session, which owns the window.

**Reason:** the user required a save path for tabs that belong to no session, and the default must
not pollute the target. Auto-created sessions get a timestamp name and can be renamed later; no
name prompt is added to the popup.

### W5 — Cleanup is observed-set based, window-scoped, and dormant-safe

`observedUrls` is the set of URLs seen open in the bound window during the current load. It starts
at the URLs present after the load (the reused target tabs), grows on every capture/`GET_SESSION`,
and is never shrunk. A session tab is eligible for cleanup only if its URL is in `observedUrls`;
the 120-second grace and the per-session keep set still apply. Cleanup runs only for a loaded
session, against that session's window, and only after the observed set and the closed timestamps
have been updated from the live window. It never runs for a dormant session.

On load, the session's `closedSince` is cleared (the stored inventory is what is opened). On
upgrade, a legacy binding without `observedUrls` is initialized from the current window on the first
pass and deletes nothing on that pass.

**Reason:** the old rule deleted any row not open anywhere. Combined with a switch-close it would
delete the entire outgoing session; combined with another window it would delete a shared URL from
the wrong session. "This URL was observed open in this window and then disappeared" is the minimal
evidence of a user close that is safe to act on. Remote additions and tabs that were never opened
locally are never deleted.

### W6 — Keep and closed timestamps are per session

New stores:

- `keepBySession: Record<sessionId, string[]>`; and
- `closedSinceBySession: Record<sessionId, Record<url, timestamp>>`.

`TAB_KEEP` / `TAB_CLOSE_KEEP` write the session's set; cleanup reads only the session's sets. The
legacy global `keepTabUrls` seeds a session's set the first time that session is fetched for cleanup
or `GET_SESSION` (intersection with the session's URLs), so no previously kept tab becomes
deletable. The legacy global `closedSince` is ignored (at worst a closed tab waits one extra grace
period). The old `keepUrls` read in `GET_STATE` becomes `keepBySession` (W8).

**Reason:** keep and cleanup are decisions about one row in one session. A URL kept in A must not
protect B's copy, and a URL open in B must not prevent A from cleaning up a tab the user closed.

### W7 — Capture is per window; the alarm visits every dirty binding

- `CAPTURE_NOW` accepts an explicit `windowId` (and no `sessionId`: the binding decides the
  session). The manager passes its `sender.tab.windowId`, the popup passes its own window, and the
  alarm passes each binding's `windowId`. An unbound window cannot be captured by this message; the
  popup's "Save this window" (`SESSION_SAVE_WINDOW`) is the explicit path for that case.
- `flushIfDirty` reads the bindings and dispatches one `CAPTURE_NOW { windowId }` per dirty binding,
  then `SYNC_FLUSH`. No `GET_STATE` round trip and no single current-window capture.
- A successful capture clears `dirty` on that binding only and writes `lastSyncAt`.
- If a binding's window no longer exists, the alarm/handler removes the binding; the session becomes
  dormant and is not cleaned.

**Reason:** `windows.getCurrent()` is the last focused window, not the window that changed. With two
windows, the current code captures one window at most and can leave the other dirty forever.

### W8 — Open state is per session; every live operation is window-scoped

`StatePayload` replaces `openUrls: string[]` / `keepUrls: string[]` with:

- `openUrlsBySession: Record<string, string[]>`: for each loaded session, the `http(s)` URLs open in
  its bound window; dormant sessions are absent (the UI treats them as empty);
- `keepBySession: Record<string, string[]>`;
- `currentWindowId` is the **calling** window (sender tab for the manager, `windows.getCurrent()`
  for the popup).

The manager uses `openUrlsBySession[activeId] ?? []` and `keepBySession[activeId] ?? []`. The rail's
live marker still comes from `bindings` plus `currentWindowId`.

All of these resolve the session's bound window and never use `tabs.query({})`:

- `ACTIVATE_TAB`, `RESTORE`, `RESTORE_TABS`, `TAB_KEEP`, `TAB_CLOSE_KEEP`, `TAB_CLOSE_DUPES`,
  `CLOSE_TO_SAVE`, the maintenance sweep, and cleanup.
- `ACTIVATE_TAB`, `RESTORE_TABS`, `TAB_KEEP`, `TAB_CLOSE_KEEP`, `TAB_CLOSE_DUPES` gain an explicit
  `sessionId` so the background can resolve the window and the per-session keep set.
- A dormant session returns `session-not-loaded` for restore/activate/close operations. The manager
  disables those buttons while a dormant session is being viewed; the keep toggle still works
  (it is a stored flag), and the popup's restore becomes a load. `CLOSE_TO_SAVE` on a dormant
  session is a no-op error, never a silent auto-bind.

**Reason:** each `tabs.query({})` above is a cross-session operation today. Independence requires
one window per operation, and the UI must not silently bind a window to make a quick action work
(the current `ensureBinding` does exactly that).

### W9 — Restore and reveal always target the loaded window

`RESTORE`, `RESTORE_TABS` and the restore cursor resolve the session's binding and operate on that
`windowId`. A cursor that names a different window is discarded and the restore starts again in the
bound window (the same policy as a missing cursor today). `FOCUS_WINDOW { windowId }` is added so the
UI can bring a session's window forward; the background verifies the window still exists and returns
`window-gone` otherwise. A reveal whose hit belongs to a dormant session loads that session first
(W17).

**Reason:** restore and activate are per-session actions; the focused window is a UI accident, and
with two windows it is the wrong target half the time. Focusing is what makes the 1:1 invariant
usable instead of an error.

### W10 — Bindings never survive the browser session; no auto-load

- `chrome.runtime.onStartup` removes every binding. Every session is dormant after a restart.
- `chrome.windows.onRemoved` removes the binding for that window (existing listener, now also cleans
  the session's transient state).
- A service-worker wake validates each binding with `chrome.windows.get`: a missing window removes
  the binding. A window id reused by a new window cannot be told apart from the old one (Chrome
  exposes no stable window identity), which is why `onStartup` clears everything as well. No
  auto-rebind and no auto-load of the last session are attempted.

**Reason:** the user chose manual load after a restart. Window ids are session-scoped, and a stale
binding can point at an unrelated window; deleting stale bindings is the only safe reading.

### W11 — Protocol and client-history changes

New messages:

- `LOAD_PREVIEW { sessionId }` → `{ targetName, close, open, strays, targetEmpty, loadedInWindowId? }`
  where the counts are `http(s)` tabs in the **calling** window (`sender.tab.windowId` in the
  manager, the popup's window in the popup). `close` counts every non-target tab, including extra
  copies of a URL; `keep`/`open` are per distinct target URL. `loadedInWindowId` is set when another
  window already holds the session.
- `LOAD_SESSION { sessionId, strays: 'new' | 'merge' | 'discard' }` → `{ closed, opened, reused,
  savedSessionId?, focused?: true }`. When the session is loaded elsewhere the handler only focuses
  that window (`focused: true`) and changes no tabs.
- `FOCUS_WINDOW { windowId }` → `{ ok: true }` or `window-gone`.
- `SESSION_SAVE_WINDOW { name }` (popup, unbound window): capture the calling window, sync it into a
  new session, bind the window to it, and return the session. This is the popup's "save this window
  before I load something" path.

Changed messages:

- `CAPTURE_NOW { windowId? }`;
- `RESTORE_TABS`, `ACTIVATE_TAB`, `TAB_KEEP`, `TAB_CLOSE_KEEP`, `TAB_CLOSE_DUPES` gain
  `sessionId: string`;
- `BIND_SESSION` is **removed** (no silent binding).

Client history (consequential addition): `ClientHistoryEntry` gains `sessionId?: string`, written by
the five append sites. `CLIENT_HISTORY_LIST` returns `{ entries, cursor, found, needsLoad }` per
entry (or an equivalent flag on each row). `HistoryPanel` offers Undo/Redo only when the entry's
session is loaded; otherwise the row renders read-only with `history.needsLoad`. `CLIENT_UNDO` and
`CLIENT_HISTORY_STEP` refuse with `session-not-loaded` when the entry names a dormant session, and
when a tab-id direction is requested for a legacy entry with no `sessionId` (those rows are read-only
for tab directions). Reopening a tab uses the session's bound window; the existing "retry without
`windowId`" fallback remains for a window that died in the meantime.

**Reason:** a client undo that reopens or closes tabs is a live-window operation. Allowing it on a
dormant session would either reopen its tabs inside another session's window (pollution) or silently
bind that window (the behaviour this round removes). The `SESSION_SAVE_WINDOW` path exists because
the popup previously bound `sessions[0]` on demand; removing that without a save path would leave a
fresh window unable to save its tabs.

### W12 — Maintenance is per session and scoped to the loaded window

`maintenanceBySession: Record<sessionId, MaintenanceReport>` replaces the single key (bounded to the
10 most recent by `generatedAt`). The sweep runs only for a loaded session, over its window, during
capture and `GET_SESSION`, and stores the report under that session. `TAB_CLOSE_DUPES` takes a
`sessionId` and closes only in that session's window.

For a dormant session the panel shows the stale list derived from the session rows (no archive is
possible), `liveDuplicates` is empty, and the action buttons are disabled with `session-not-loaded`.

**Reason:** one global report means a capture in window B overwrites window A's stale list, and
auto-archive could group B's tabs based on A's rows. A dormant session has no live window, so
"live duplicates" and archiving are undefined for it; the stored stale list is still useful.

### W13 — Close-to-save keeps the session loaded and empty

`CLOSE_TO_SAVE` on a loaded session: capture the window, close only the session's URLs in the bound
window, remove those URLs from `observedUrls`, keep the binding with `dirty: false`, and append a
`close-to-save` client-history entry carrying the `sessionId`. The session is now loaded and empty;
it is exempt from cleanup because its observed set is empty (W5). A dormant session returns
`session-not-loaded`.

**Reason:** the user chose "keep the window" for close-to-save and does not want really-dormant
sessions cleaned. Keeping the binding is what makes the empty session safe: no other window can take
it, and the empty state is explicit. Removing the URLs from observed is what stops cleanup from
deleting anything later.

### W14 — Migration

- Existing bindings become loaded bindings. `observedUrls` is absent; it is initialized from the
  window on the first observe pass and that pass deletes nothing. If two bindings name the same
  session (the legacy code allowed it), keep the **most recently focused/updated** one and drop the
  rest; the dropped windows load that session normally later.
- `keepTabUrls` seeds each session on first touch (W6). `closedSince` is ignored, and
  `maintenanceReport` is ignored (the next sweep writes the per-session map).
- Existing client-history entries have no `sessionId`; their tab directions are read-only until new
  entries replace them (the visible history is capped at 20).
- No backend migration is needed.

**Reason:** the upgrade must not delete tabs or close windows on its own, and a duplicate-session
binding is the one state the new invariant forbids. The migration is lazy (on first use) so a worker
wake cannot touch storage during startup.

### W15 — UI

- **Manager rail**: the bind icon becomes a **Load** action. It sends `LOAD_PREVIEW`; on the result,
  a `LoadDialog` built on the existing `Modal` shows the target name and the `close / open / strays`
  counts. Strays are offered as three radios (default per W4) only when the caller window is unbound.
  Confirm sends `LOAD_SESSION` and closes. Loading the already-bound session sends it directly (no
  dialog). When `loadedInWindowId` is set, the dialog's primary action is **Show window** and sends
  `FOCUS_WINDOW`.
- **Manager session selection**: after a load, the manager selects that session. The existing
  `storage.onChanged` listener picks up `windowBindings`; if the calling window now has a binding,
  `activeId` becomes that session. No new message.
- **Dormant view**: TabRow/GroupRow restore and activate are disabled, with the reason in the
  tooltip. Keep still works. Delete session still works. The rail marks loaded sessions live (as
  today) and dormant ones plainly.
- **Popup**: the session select only selects a session to view. If it differs from the window's live
  session, changing it reveals an inline confirm (counts + stray radios, reusing the same labels) and
  a **Load** button instead of auto-binding. The popup resolves its writes against
  `sender.tab.windowId` (it gets the popup's window). When unbound, Sync/Close-to-save are disabled
  with `popup.loadFirst`, and a **Save this window as a session** action sends `SESSION_SAVE_WINDOW`
  with a timestamp name (no prompt).
- **`ensureBinding` is removed** from `QuickActions` and `App`; every action that needs a window now
  either receives one from the sender or is disabled.
- **HistoryPanel**: rows whose session is dormant show `history.needsLoad` and no Undo/Redo.
- **Catalog**: new `load.*` keys (title, confirm, counts, the three stray options, loaded-elsewhere,
  show-window),   `popup.loadFirst`, `popup.saveWindow`, `history.needsLoad`, and error keys
  `session-not-loaded`, `load-capture-failed`, `window-gone`, `group-not-found`, `no-tabs`.
  Count-bearing strings use the catalog's plural form; `vi` values are authored in the catalog (the
  only place Vietnamese is allowed).

**Reason:** a destructive close must be visible before it happens, and the two UIs must not differ
in semantics. The dialog is a thin renderer over the preview, so the counts cannot drift from what
the background will do.

### W16 — Non-goals

- Restoring pinned state, tab order or the active tab (same as the current restore).
- Re-grouping tabs that were reused from the previous session; they keep Chrome's group.
- More than one session per window or more than one window per session.
- Auto-load/auto-rebind after a browser restart.
- Per-tab stray selection (all or the three bulk choices).
- Undo for a load. Switching back to the previous session is the undo.
- Backend or ai-service changes (none are needed; all filters remain client-side).

### W17 - Revealing a hit in a dormant session loads it first

Search results can belong to sessions that are not loaded in any window. Clicking such a hit runs
the ordinary load flow (the same `LOAD_PREVIEW` + `LoadDialog`/popup confirm as the rail's Load
button) for that session, and only after a successful load does the existing reveal/activate run
(P4-D6's switch-then-reveal, now also a load). If the user cancels the dialog, the active session
still switches but no tab is activated. A hit in the already-loaded session reveals directly, with
no dialog. Reveal never loads silently, and it never falls back to `chrome.windows.getCurrent()`:
a dormant session has no window to reveal into until the load binds one.

**Reason:** the search feature's whole point is jumping to a page in another session, and under
"load = workspace" that jump requires the session's window to exist first. Reusing the load dialog
keeps the same preview/consent and the same stray handling as every other load.

---

## Data model

```ts
interface WindowBinding {
  windowId: number;
  sessionId: string;
  dirty: boolean;
  lastSyncAt: number | null;
  observedUrls?: string[];      // W1/W5, absent on legacy bindings
}

// chrome.storage.local
windowBindings: WindowBinding[];
keepBySession: Record<string, string[]>;                 // W6
closedSinceBySession: Record<string, Record<string, number>>; // url -> ms
maintenanceBySession: Record<string, MaintenanceReport>; // W12, cap 10

interface ClientHistoryEntry {
  // existing fields...
  sessionId?: string;           // W11
}
```

Storage helpers added to `shared/storage.ts`: `getBindingForWindow`, `getBindingForSession`,
`removeBindingsForWindow`, `removeBindingForSession`, `getSessionKeep`/`setSessionKeep`,
`getSessionClosedSince`/`setSessionClosedSince`, `getSessionReport`/`setSessionReport`,
`clearAllBindings`. The legacy `keepTabUrls`/`closedSince`/`maintenanceReport` readers stay only for
the W6 seeding and are deleted once no branch reads them.

## Engine

New pure module `shared/engine/load.ts`:

```ts
interface LoadPlan {
  close: number[];      // tab ids to close (non-target http(s) tabs)
  keep: number[];       // tab ids to reuse (target URLs already open)
  open: string[];       // target URLs to open
  strays: number[];     // tab ids not in the target (fromBound === false only)
}

function planLoad(input: {
  targetUrls: string[];
  windowTabs: Array<{ id: number; url?: string }>;
  fromBound: boolean;
}): LoadPlan;

function observeWindow(input: {
  previous: string[];
  windowUrls: string[];
  closedSince: Record<string, number>;
}): { observed: string[]; closedSince: Record<string, number> };
```

`planLoad` normalizes to `http(s)` only, compares exact URL strings (the current restore and capture
do the same), and never closes non-http tabs. For `fromBound: true`, `strays` is empty and `close` is
every non-target tab, because the outgoing session owns them and W3 has captured them. For
`fromBound: false` the caller saves/merges/discards `strays` first; after a merge the caller passes
the enlarged target list (or lets the strays stay open and excludes them from `close`).

`observeWindow` returns the union of the previous set and the live URLs, and removes any
`closedSince` entry whose URL is open again. It never removes an observed URL.

`planCleanup` gains `observed: Set<string>`; a row is a candidate only when its URL is in observed,
not open in the session's window, not in the session's keep set, and closed for at least
`GRACE_MS`. Its call sites and unit tests are updated in the same change.

## Data flows

### Load (manager or popup)

1. The UI resolves its own window (`sender.tab.windowId`, or the popup's window) and sends
   `LOAD_PREVIEW { sessionId }`.
2. The background fetches the session, computes `planLoad` against the caller's window, and returns
   the counts plus `loadedInWindowId` when another binding already owns the session.
3. The UI confirms (W3); confirm sends `LOAD_SESSION { sessionId, strays }`.
4. The handler resolves the caller's window again. If the session is bound to another **live**
   window, it focuses that window and returns `{ focused: true }`; if that binding's window is gone,
   the binding is removed and the load continues.
5. The target session is fetched before anything is closed. A failure here changes nothing.
6. If the caller is bound, the handler captures its window into the outgoing session (forced
   capture, W3) and persists it to the backend or the buffer. A non-network persistence failure
   aborts with `load.captureFailed`; nothing has been closed yet.
7. If the caller is unbound, the chosen stray option runs before the close: `new` creates a session
   and syncs the stray tabs (buffer on network failure); `merge` syncs them into the target and adds
   their URLs to the target set; `discard` does nothing. A non-network failure aborts with nothing
   closed.
8. `planLoad` runs against the (possibly enlarged) target set. Tabs in `close` are closed
   best-effort; a tab that fails to close stays open and is a recorded limitation (it will be
   captured into the target on the next sync).
9. The target binding is written immediately after the close, with `dirty: false`,
   `lastSyncAt: now`, the target's `closedSince` cleared, and `observedUrls` set to the reused target
   URLs only. Writing it before the open is what keeps the outgoing session safe if the service
   worker dies mid-load: the window is no longer bound to it, and its rows are never observed again.
10. `executeRestore` opens the missing target tabs in that window, using the existing chunked cursor;
    after each pass the handler re-observes the window and unions the live URLs into `observedUrls`.
    A partial failure leaves the opened tabs observed and the rest unobserved, so cleanup can never
    delete a row that never made it into the window. A load does **not** append a client-history
    entry: switching back is its undo (W16).
11. The handler writes `sessionTouchedAt` (the manager refetches) and returns the counts.

### Capture

`CAPTURE_NOW { windowId? }` resolves the window explicitly (sender for the manager, own window for
the popup, binding for the alarm), then the binding. No binding means no capture and no auto-bind.
Capture is `captureWindow(windowId)` → `mergeTabs` → persist to backend or buffer → update
`observed`/`closedSince` for that session → clear `dirty` for that binding → run the session's
maintenance sweep (W12). The alarm repeats this per dirty binding (W7); a gone window removes the
binding.

### GET_SESSION and cleanup

`GET_SESSION` resolves the active session's binding from the caller's window, re-observes the
window, and runs cleanup only if that session is loaded: candidates are rows whose URL is in
`observedUrls`, absent from the window, not in `keepBySession[sessionId]`, and closed for at least
`GRACE_MS`. It then fetches the session, runs the maintenance sweep over the same window, stores the
report for that session, and returns. A dormant session is fetched with no cleanup, no sweep and no
live state.

### Restore / reveal

Restore and reveal resolve the session's binding (W9). The cursor stores the target `windowId`; a
different window discards the cursor and restarts. `FOCUS_WINDOW` verifies the window and focuses
it; a dead window removes the binding and returns `window-gone`.

### Close-to-save

Capture the bound window, close the session's URLs only in that window, remove those URLs from
`observedUrls`, keep the binding (empty, clean), append the history entry with the `sessionId`, and
bump `sessionTouchedAt`. A dormant session is an error.

### Startup, wake, window removal

`onStartup` clears bindings (W10). A worker wake validates every binding with `windows.get`.
`onRemoved` removes the binding for the closed window and its transient cursor.

## Error handling

| Situation | Result |
|---|---|
| Live action on a dormant session | `session-not-loaded`; UI disables the action |
| Final capture cannot be persisted (auth / non-network) | `load.captureFailed`; no tab changed |
| Backend down while fetching the target | normal network error; no tab changed |
| Stray save fails at the network level | payload buffered, load proceeds |
| Stray save fails for a non-network reason | abort before the close |
| Tab id disappears during the close | best-effort; that tab stays open (recorded) |
| Service worker dies mid-load | window already rebound to the target; outgoing rows unobserved |
| Session loaded in a dead window | binding removed, load continues |
| `FOCUS_WINDOW` on a dead window | `window-gone`; the caller falls back to `LOAD_SESSION` |
| Client-history undo on a dormant/legacy entry | `session-not-loaded` / read-only row |

The load is not a database transaction. Its safety comes from the ordering: save the outgoing
session → save strays → close → rebind → open. Every abort before the close is side-effect free; the
one failure after the close (a tab that will not close) is visible in the window and is captured
into the target later.

## Migration (summary of W14)

Lazy, on first use; no backend migration. Bindings become loaded; duplicate-session bindings keep
the most recently updated window. `observedUrls` initializes from the window and the first cleanup
pass deletes nothing. Legacy keep seeds per session; legacy `closedSince` and `maintenanceReport` are
ignored. Legacy history rows are read-only for tab directions.

## Testing

### Unit (Jest)

- `load.test.ts`: `planLoad` for bound/unbound, shared URLs, duplicate copies, non-http tabs, empty
  target, all-target-open, all-target-missing; `observeWindow` union-only growth, reopened URL
  prunes `closedSince`, still-absent URL keeps its timestamp.
- `cleanup.test.ts`: observed-set guard (unobserved row never deleted regardless of age), per-session
  keep, dormant not called, legacy binding first pass deletes nothing.
- `storage.test.ts`: per-session keep/closed/report stores, legacy keep seeding, cap 10, clear-all.
- `handlers.test.ts`: capture uses the sender/explicit window (not `getCurrent`), alarm visits every
  dirty binding and clears only that one, load capture-before-close, abort on capture failure, focus
  when loaded elsewhere, three stray options, target binding written before the open, close-to-save
  window-scoped and still bound, dormant errors for restore/activate/keep-close/dupes, maintenance
  stored per session, `onStartup` clears, dead-window cleanup, legacy history gating.
- `restore.test.ts`: window resolution and dead cursor.
- `history.test.ts` / adapter: `sessionId` gating and reopen into the bound window.

### Component

- `LoadDialog` (Modal, counts, three radios, default by target emptiness, Show window when loaded
  elsewhere).
- `SessionRail`: Load action replaces Bind; no bind message exists.
- `TabRow`/`GroupRow`: dormant disables restore/activate, keep stays enabled.
- Popup: confirm panel on selection change, disabled Sync/Close-to-save when unbound, save-window
  action.
- `HistoryPanel`: `needsLoad` rows have no buttons.
- Catalog parity for the new keys in both languages.

### E2E (`e2e/workspace.spec.ts`, real two-window flow)

Open a second real window through the service worker (`chrome.windows.create`), then prove
independence end to end:

1. Sync window A into SA and window B into SB (real backend rows).
2. Load SA into A and SB into B; both are live, each with its own window.
3. Add a tab in A, force capture: SA gains it, SB does not.
4. Close a tab in A, wait past the grace period, `GET_SESSION`: SA deletes it, SB is untouched.
5. Load SB while it is loaded in B: the focus path runs, no tab changes.
6. Close-to-save SA: A's tabs close, SA is still loaded and empty, SB is untouched.
7. Strays: load SA into an unbound window with a new tab; choose save-as-new, confirm the tab is in
   the new dormant session and the window now matches SA.
8. Restart the browser context: no session is loaded; nothing is auto-opened.
9. Loading the already-bound session is a silent no-op.

### Mutation proofs to run

- Delete the observed-set guard → the switch-away cleanup test deletes the outgoing session.
- Capture the focused window instead of the sender's → the two-window pollution test fails.
- Skip the final capture → the opened-only tab is missing from the outgoing session.
- Clear `closedSince` before the capture instead of on load → the switched-back load loses rows.
- Leave keep global → the cross-session keep test fails.
- Keep `windows.getCurrent()` in restore → the reveal/restore test targets the wrong window.
- Drop `sessionId` from the history gate → the dormant undo test reopens tabs in the wrong window.

### Verification gate

`npx jest`, `npx tsc --noEmit`, `npm run build`, `npx playwright test`,
`node scripts/check-english.mjs`, `node scripts/check-english.test.mjs`. Backend and ai-service are
not touched and are not re-run. The count expectations are read from output, never assumed.

## Files touched (expected)

- `shared/types.ts` (`WindowBinding.observedUrls`, `ClientHistoryEntry.sessionId`, `StatePayload`).
- `shared/storage.ts` (per-session stores, binding lookups, startup clear).
- `shared/protocol.ts` (W11 messages).
- `shared/engine/load.ts` (new), `cleanup.ts`, `maintenance.ts` (per-session report shape).
- `background/handlers.ts` (load, capture, state, window-scoped operations, close-to-save,
  maintenance, history gates, `onStartup`/`onRemoved`).
- `background/alarms.ts`, `background/index.ts` (sender/window plumbing).
- `shared/i18n/messages.ts`, `shared/i18n/errors.ts`.
- `manager/App.tsx`, `SessionRail.tsx`, `LoadDialog.tsx` (new), `TabRow.tsx`, `GroupRow.tsx`,
  `HistoryPanel.tsx`, `MaintenancePanel.tsx`, `styles.css`.
- `popup/App.tsx`, `popup/SessionList.tsx`, `popup/QuickActions.tsx`.
- Tests: the unit suites above, component tests, `e2e/workspace.spec.ts`.
- Docs: `docs/decisions.md` (W1-W16), `AGENTS.md` history block.

## Acceptance criteria

1. Two windows bound to two sessions stay independent for open state, capture, cleanup, keep,
   restore, maintenance, close-to-save and client history.
2. Loading a session closes only non-target `http(s)` tabs, reuses shared URLs, opens the rest, and
   never touches extension pages.
3. No load closes a tab before the outgoing session and any saved strays are persisted.
4. Switching away and back does not delete the previous session's rows.
5. An unbound window's tabs can be saved as a new session, merged into the target, or discarded.
6. Loading a session loaded elsewhere focuses its window; a dead binding is dropped.
7. Close-to-save leaves the session loaded and empty and closes nothing in other windows.
8. After a restart no session is loaded and no tab is opened automatically.
9. Every new string exists in both catalogs and the English guard is clean.

## Flags for review (not in the chat summary)

- **W11, client history**: the durable history is global and can reopen/close tabs. Without a session
  gate it would either pollute another window or silently bind one. This spec makes `sessionId` part
  of every entry and gates the buttons; legacy rows stay visible but read-only for tab directions.
- **W12, maintenance**: the single global report cannot survive two loaded sessions. It becomes a
  per-session map (cap 10) and the sweep/actions are window-scoped. A dormant session keeps its stale
  list but has no live block or archive action.

Both follow directly from "load = workspace"; neither changes the backend.

## Recorded limitations

- A URL open in two sessions is one row per session (unchanged), so the same page in two windows is
  represented twice and cleanup is per session.
- Duplicate copies of the same URL inside one window are not closed by a load.
- A tab that refuses to close stays open and is captured into the target.
- Loads are not undoable as one action; switching back is the undo, and the client history records
  the tab-level changes (capped at 20 globally).
- Auto-created stray sessions use a timestamp name and are not renamed automatically.


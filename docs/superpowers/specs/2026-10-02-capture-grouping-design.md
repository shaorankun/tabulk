# P2b - Capture-side grouping (2026-10-02)

Closing P2b: grouping tabs *as they are captured*, so the manager mirrors the Chrome tab strip
rather than flattening every tab into one `Synced` group.

## Why this was deferred out of P2

D1 in `docs/decisions.md` deferred it for one reason: capture is flat by construction.
`captureWindow()` returns `CapturedTab[]` with no group id, and `POST /sessions/:id/sync` posts that
flat list, which `SyncService` files into a single group named `Synced`. So this is a contract change
across two packages, not a UI change. P2 itself shipped with an empty `git diff` over `backend/` and
that was the point.

## The shape today

Extension, reading Chrome (`extension/src/shared/chromeAdapter.ts`):
```
chrome.tabs.query({ windowId })
  -> { title, url, favIconUrl }      // groupId is available on the Tab, and is thrown away
```
Extension, reducing it (`extension/src/shared/engine/capture.ts`):
```
captureWindow() -> CapturedTab[]     // { title, url, favIconUrl? }
```
Backend (`backend/src/sync/sync.service.ts`):
```
syncTabs(sessionId, userId, tabs: SyncTabInput[])
  -> every new tab into group 'Synced' (created on demand)
```

What already exists and is reused as-is: `chrome.tabGroups.query({ windowId })` gives each group's
`title`; `TAB_GROUP_ID_NONE` is `-1`; `tabGroups` is already in the manifest permissions; the
restore engine already writes real Chrome groups with colours, and the shared colour rule
(`src/shared/tabGroupColor.ts`) is already the single source of truth for both directions.

## Decisions

**D1 - The contract carries a group *title* per captured tab, nothing else.**
`CapturedTab` gains `groupTitle?: string`. No colour is sent: the backend colour stays a pure function
of the group id (P2's D2), so a new tab's colour is derived exactly as before and nothing about the
palette changes. Chrome's own group colour is discarded on capture - it is the one value we know for
certain, and deliberately not persisting it is what keeps D2 intact.

**D2 - Group identity within a session is the title; across sessions, titles are unrelated.**
`syncTabs` resolves a captured tab's group by looking for a group with that name **in this session**
and reusing it. Two sessions may each have a `Research`; that is not a collision and must not be
treated as one.

**D3 - Reusing a group only affects where new tabs land. An open tab that the user moved in Chrome
is moved in the backend too.**
The user answered this explicitly: moving a tab in Chrome and syncing should move it, or the manager
gradually disagrees with the window the user is actually looking at. Scope is bounded: **only tabs
present in the capture are moved.** A tab that has been closed is not in the capture, is not moved,
and is not deleted. `sync` therefore stops being purely append-only and its OpenAPI summary has to
say so.

**D4 - Ungrouped tabs keep landing in `Synced`.**
No Chrome group means the existing behaviour, unchanged. This is what makes the feature safe to ship
without a setting: a window with no groups behaves exactly as it does today.

**D5 - No new setting.**
`captureMode` already distinguishes an automatic background capture from a deliberate manual sync.
No `groupOnCapture` toggle is added, so there is no new catalog key, no new SettingsPanel row and no
new thing to keep in sync. YAGNI: nothing asked for the switch.

## Data flow

1. `chrome.tabs.query({ windowId })` - keep `groupId` on the raw tab (adapter change).
2. `chrome.tabGroups.query({ windowId })` - one call, build `Map<groupId, title>`.
3. `captureWindow()` maps each tab to `groupTitle: titlesByGroupId.get(t.groupId)`, dropping
   `undefined` (ungrouped). One `tabGroups.query` per capture, not one per tab.
4. `mergeTabs` gains a `toMove` bucket. The spec originally claimed it was unchanged,
   which was wrong: it only queues a refresh when the title or favicon changed, so a
   tab the user dragged into another group with nothing else edited looked like a
   duplicate and was dropped before the request was even built.
5. `syncTabs`:
   - tab already in this session **and** has a `groupTitle` **and** its group differs -> move it.
   - tab new -> resolve its group by name in the session (find, else create), then create.
   - tab with no `groupTitle` -> `Synced`, as today. That is a **new** tab only: a known row
     with no `groupTitle` keeps the group it already has, because absent means "no
     information", never "move to `Synced`".
   - `refreshed` (title/favicon changed) does not move **on its own**. Only a `groupTitle`
     that is present and different moves a row, whichever bucket it lands in - a tab that
     both changed and moved goes to `refreshed` exactly once, carrying `groupTitle`, so it
     is sent as one row and moved once.

**`duplicates` is two different numbers under one name.** In the sync response it is the backend's
`tabs.length - toAdd.length` - every known row that was sent for update, moved or not. The
extension's local `mergeTabs` return counts unchanged tabs instead. Same name, two numbers;
nothing renders or branches on either today, so unifying them would be a contract change nobody
asked for. Recorded here because the plan's one-bucket rule exists to keep the first number honest.

## Failure behaviour

- `tabGroups.query` throws or returns groups we cannot map -> fall back to **no grouping** for this
  capture, every tab goes to `Synced`. A failed read must never fail a sync that used to work.
- A captured title that is an empty string is treated as ungrouped. Chrome allows an untitled group,
  and `''` is not a usable group name.
- Backend group creation stays inside the existing `$transaction`, so a half-created set of groups
  cannot be left behind.

## Testing

- `capture.test.ts` - the title map is built once and applied per tab; an untitled/absent group id
  yields `undefined`, not `''`; the fallback path.
- `sync.service` unit + e2e - same title reuses one group; two sessions may share a title; an open tab
  moved in Chrome is moved in the backend; a closed tab is untouched; ungrouped tabs still reach
  `Synced`.
- Contract tests on both sides so the optional field cannot drift.
- `e2e/restore.spec.ts` is the only place real Chrome grouping is visible end to end.

## Out of scope

- Two-way sync. The extension still never imports a rename or a move made outside a capture.
- Persisting Chrome's group colour (D1).
- Group **position** in the window.
- Any setting to switch the behaviour off (D5).

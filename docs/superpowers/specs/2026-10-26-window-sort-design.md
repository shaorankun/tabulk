# Window sort: make the Chrome tab strip match the manager (2026-10-26)

## Intent

Loading a session must not cost the user the order they curated. Since the load-suspend
round, re-opening a big session is cheap, but `LOAD_SESSION` still keeps a tab that is already
open exactly where Chrome had it and appends the missing tabs. So after a long-lived window
(a restart with session restore, a few manual tab moves, a split) the strip no longer matches
the manager even though every URL is there.

The user asked for one of two things, and chose the non-destructive one: **reorder the open
tabs in place to the stored order, including group membership and group order, without closing,
opening or reloading a tab**. A "reload the session" button (close everything, load again) was
explicitly not chosen.

## What "match the manager" means

- **Pinned tabs are untouched**: Chrome forces them to the front and cannot group them. The
  sort starts after them.
- **Session tabs that are open** are placed in the stored order: stored group order, then the
  stored tab order inside each group. Matching is by URL, by occurrence: if the session holds a
  URL twice and the window has it three times, the first two copies (in current strip order)
  take the two session positions and the third is a stray.
- **Session tabs that are not open** are skipped (they are not opened - that is a load, not a
  sort).
- **Strays** (open tabs whose URL is not in the session, including `chrome://`, the manager
  page and duplicate copies beyond the stored count) go **after** the session blocks, keeping
  their current Chrome group, that group's title and colour, and their current relative order.
  Ungrouped strays keep their relative order after the stray groups.
- **Group title and colour**: a session group gets the session group's name and the colour the
  restore engine already uses (`CHROME_GROUP_COLORS[groupColorIndex(id)]`), so the manager
  swatch cannot disagree with Chrome. A stray group keeps the title and colour it had.

Consequence worth stating: the manager's own tab is a stray and ends up at the end of the
strip. Nothing is closed; only the tab position changes.

## Measured behaviour (Edge 156, throwaway probe, no e2e can pin this)

The design rests on six facts, all measured directly rather than inferred from the docs (the
docs do not describe group behaviour on `tabs.move` at all):

1. `chrome.tabs.move(ids, { windowId, index })` places the batch **exactly** in the given array
   order, starting at `index`. Moving `[t5, t2]` to 0 produced `t5, t2, t0, t1, t3, t4`.
2. `index` must be at or after the pinned prefix. Moving an unpinned tab to 0 with a pinned tab
   present resolves with an **empty array and changes nothing** (silent, no throw).
3. `chrome.tabs.group({ tabIds })` makes scattered tabs contiguous **at the position of the
   leftmost member**, ordered by their current tab position (not by the array argument).
4. **A grouped tab leaves its group when a move separates it from the rest of the group.** A
   single-member group travels with its tab. After a batch move the surviving membership is
   therefore **unpredictable** (in one run the first member of a two-tab group lost it and the
   second kept it, in another only the second lost it). Regrouping after the move is mandatory.
5. `chrome.tabGroups.move(group, { index })` takes a **tab** index, and throws `Cannot move the
   group to an index that is in the middle of pinned tabs` for 0 with a pinned tab; index 1
   worked. The design does not call it - group order follows tab order - but this is recorded
   so it is not added back as an "obvious" step.
6. Calling `tabs.group` with `createProperties` on tabs that are already exactly one group's
   membership creates a **new** group (new id, `collapsed` reset to false). So a block whose
   membership is intact is reused instead (a title/colour update only), which also preserves
   the collapsed state. A recreated group is expanded.
7. Tab ids are stable across move, group and ungroup.

## Algorithm

New background message `SORT_SESSION { sessionId }`.

1. Resolve the session's binding. No binding for that session in any window ->
   `{ ok: false, error: 'session-not-loaded' }`. A recorded window that no longer exists, or a
   window whose type is not `normal`, -> `{ ok: false, error: 'window-gone' }`.
2. `client.getSession(token, sessionId)` (the same read `LOAD_SESSION` does).
3. Snapshot `chrome.tabs.query({ windowId })` and `chrome.tabGroups.query({ windowId })`
   (group id -> title, colour).
4. Build the flat target:
   - `pinned` prefix: tab ids with `pinned === true`, in current order (not matched against the
     session at all).
   - for each stored group, in stored order: its stored tabs in stored order, each matched to
     the first still-unused open **unpinned** tab with the same URL; unmatched stored tabs are
     skipped.
   - stray blocks: each snapshot group that still has unassigned members, in order of its
     first current tab, with those members in current order; then the unassigned ungrouped tabs
     in current order.
5. `chrome.tabs.move(targetIds, { windowId, index: pinned.length })` (one batch). If
   `targetIds` is empty, return `{ ok: true, data: { moved: 0, grouped: 0, strays: 0 } }`.
6. Re-query tabs. For every block that has a group target, in target order:
   - reuse when every member reports the same `groupId >= 0` and that group's member list is
     exactly the block; then only `chrome.tabGroups.update(groupId, { title, color })`.
   - otherwise `chrome.tabs.group({ tabIds: block, createProperties: { windowId } })`, then
     update its title and colour.
   Session blocks use the stored group name and `groupColorIndex(storedGroupId)`; stray blocks
   use the snapshot title/colour. Ungrouped strays stay ungrouped.
7. Re-query and return `{ moved, grouped, strays }` counts. A Chrome rejection anywhere maps to
   `{ ok: false, error: 'sort-failed' }`; the strip may be left partially sorted (there is no
   safe rollback) and the toast says so by asking the user to retry.
8. Nothing is written to the backend. The next capture sees group titles that already match the
   session, so `syncMerge` produces no moves (P2b-D6).

The pure part is `planWindowSort({ session, tabs, groups })` (target ids, pinned count, blocks
with their title/colour, stray count) and `applyWindowSort(adapter, plan)` (move, reuse/group,
update, using a `WindowSortAdapter`). The handler only owns binding resolution and error
mapping.

## UI

- A topbar icon button in the manager, next to Import: `sort.title` / `sort.aria`, a
  three-bar sort glyph, disabled while the call is in flight. Same size and class as the other
  `icon-btn`s (the 400px responsive pin already guards the topbar's width).
- A command-palette entry (`action:sort-session`, `palette.sortSession`). Both surfaces send
  the same `SORT_SESSION` for the **selected** session (`activeSessionId`), not the live one,
  so a dormant selection gets the explicit refusal instead of silently sorting another window.
- Success toast `sort.done` with `{ tabs, groups }`; errors through `errorMessage` (new codes:
  `sort-failed`; `session-not-loaded` and `window-gone` already exist).
- No undo: the operation is not destructive and running it again is a no-op (the reuse path).

## Testing

- Unit (`shared/engine/windowSort.test.ts`): stored order + group blocks; duplicate URLs by
  occurrence; a third copy becomes a stray; a stored tab that is not open is skipped; pinned
  tabs excluded from matching and from the moved list; non-http strays last; stray group keeps
  title/colour and relative order; empty target; group colour from `groupColorIndex`.
- Adapter (`applyWindowSort`, fake adapter recording calls): one `move` first, with
  `index = pinned.length`; a block whose membership is intact gets only `update`; a broken
  block gets `group` then `update`; a rejected `move`/`group` maps to `sort-failed`.
- Handler: dormant session -> `session-not-loaded`; dead window -> `window-gone`; happy path
  calls the adapter with the session's groups; a second call reuses (no `tabs.group`).
- E2E (`e2e/sort.spec.ts`), real backend + real extension: seed a session with two groups and
  open them scrambled in one window (plus a pinned tab, a stray tab, and one tab sitting in the
  wrong Chrome group); dispatch `SORT_SESSION` from the popup page (the repo's e2e pattern, so
  the manager tab cannot itself become part of the strip under test); read
  `chrome.tabs.query` and `chrome.tabGroups.query` from the service worker and assert the flat
  order, membership, titles, colours, the pinned prefix and the stray at the end; assert a page
  variable written before the call is still there (no reload); call it again and assert the
  group ids do not change (reuse path). The topbar button and the palette command are pinned by
  RTL tests, which assert the `SORT_SESSION` send for the selected session.

## Decisions

- WS1: In-place sort, not a reload. The user chose it; nothing is closed, opened or reloaded.
- WS2: Scope is one window: the one bound to the selected session. Refuse with
  `session-not-loaded` when it is dormant; never auto-load.
- WS3: Pinned tabs are untouched and form the prefix; the sort starts after them.
- WS4: Match by exact URL, by occurrence; extra copies are strays.
- WS5: Strays go last, keeping their current Chrome group, title and colour; ungrouped strays
  last.
- WS6: The move is one batch, then groups are rebuilt or reused per block. Reuse is preferred so
  an intact group keeps its id and collapsed state; a rebuilt group is expanded (accepted).
- WS7: Group order is not set with `tabGroups.move`; it follows tab order, and calling it with a
  pinned prefix can throw.
- WS8: No backend or contract change; the sorted state is the new Chrome state, and the manager
  already shows the stored order it was sorted to.
- WS9: No undo; re-running is safe because the reuse path makes it a no-op.
- WS10: The manager tab is a stray and moves to the end - recorded, not special-cased.

## Non-goals

Opening missing tabs, closing strays, changing pinned state, cross-window sorting, auto-sort on
capture or on a timer, sorting by domain, pushing the Chrome order back to the backend, undo,
and restoring a group's collapsed state when the group has to be recreated.

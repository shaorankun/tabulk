# Window grouping design (group / ungroup the loaded window)

Date: 2026-11-01
Status: approved in chat, pending spec review

## Goal

One topbar control ("Window layout") opens a small menu with three items - **Sort**,
**Ungroup**, **Group** - and the command palette gains the two new commands. A user can flatten
the bound window (no Chrome groups at all) or rebuild the session's groups on demand, while the
manager continues to show the session's groups as stored in the backend.

## Context

- `SORT_SESSION` already resolves the bound window, fetches the session, plans the target order
  (`planWindowSort`) and applies it (`applyWindowSort`, styles `native` / `flat`). Its reply is
  `{ moved, grouped, strays, style }`.
- Chrome creates a group only through `chrome.tabs.group`; a group disappears when it loses its
  last tab. `chrome.tabs.ungroup(tabIds)` removes tabs from their groups, so ungrouping every
  grouped tab of the window leaves zero groups - no explicit group deletion API is needed (and
  none exists).
- The manager's group list is backend data; it is not derived from Chrome groups, so flattening
  the window does not change the UI. This is exactly what the user asked for.
- A batch `chrome.tabs.move` can silently ungroup tabs, and grouping must finish before a discard
  (measured in earlier rounds); `applyWindowSort` already repairs membership for `native`.

## Decisions

- **WG1 - one message, two modes**: `SET_WINDOW_GROUPING { sessionId, mode: 'group' | 'ungroup' }`.
  Not two message types: both resolve the same binding and window, and the reply carries `mode`.
- **WG2 - whole window**: both modes act on every tab of the bound window, session tabs and
  strays alike. Ungroup therefore empties every group in that window and Chrome removes them,
  which also prevents piles of same-named groups. Group re-creates groups for session tabs only
  (the manager's groups); strays stay flat.
- **WG3 - sort stays setting-driven**: the menu's Sort item is the existing `SORT_SESSION`, so
  `Settings > Restore style` still decides native (grouped) versus flat. No sort submenu.
- **WG4 - grouping reuses the sort plan**: `group` = `planWindowSort` + `applyWindowSort(...,
  'native')`, so the window ends in session order with the session's group names and colours.
  No new ordering rule.
- **WG5 - ungroup is pure and trivial**: a new pure helper `planUngroup(tabs)` returns the ids of
  every tab with `groupId !== TAB_GROUP_ID_NONE`; the handler calls `chrome.tabs.ungroup(ids)`.
  Nothing is moved, nothing is closed, nothing reloads.
- **WG6 - guards match sort**: no token -> `not-authenticated`; no binding -> `session-not-loaded`
  (never auto-load); closed or non-normal window -> `window-gone`; a rejected Chrome call ->
  `grouping-failed`. An empty window / zero groups is a success with a zero count (idempotent).
- **WG7 - per-group Sort stays**: the group header keeps its domain-sort button; it needs group
  context and does not belong on the topbar.
- **WG8 - menu is a popover**: the topbar button has `aria-haspopup="menu"` +
  `aria-expanded`, the panel is `role="menu"` with `role="menuitem"` buttons, closes on Escape,
  outside click and after choosing an item. No dependency; plain React state like the existing
  panels.
- **WG9 - palette parity**: `action:ungroup-window` and `action:group-window` sit next to
  `action:sort-session`, and run the same handlers.
- **WG10 - no persistence**: flat/grouped is ephemeral window state. No setting, no storage key,
  no backend field; a load or sort may group again, as today.

## Contract

`SET_WINDOW_GROUPING` (UI -> service worker):

```
{ type: 'SET_WINDOW_GROUPING', sessionId: string, mode: 'group' | 'ungroup' }
```

Reply:

```
ungroup: { ok: true, data: { mode: 'ungroup', ungrouped: number } }
group:   { ok: true, data: { mode: 'group', moved: number, grouped: number, strays: number } }
failure: { ok: false, error: 'not-authenticated' | 'session-not-loaded' | 'window-gone' | 'grouping-failed' }
```

The backend is untouched; the extension keeps its own copy of the session for the plan.

## UI

- Topbar: the existing sort icon becomes the menu button, labelled `layout.aria`
  ("Window layout"). Items: `layout.sort`, `layout.ungroup`, `layout.group`.
- Toasts: `group.ungrouped` ("Ungrouped {tabs} tabs") and `group.grouped` ("Grouped {tabs} tabs
  into {groups} groups"). Failures go through `reportFailure`, so the background sentence wins and
  the caller's copy is the fallback (ER1).
- Palette: two commands, same wording, same guards.
- The panel is small (three buttons), anchored under the icon; keyboard: Escape closes, the
  trigger keeps focus after close.

## Tests

- `windowSort.test.ts`: `planUngroup` returns only grouped ids (empty window -> `[]`).
- `handlers.test.ts`: ungroup calls `chrome.tabs.ungroup` with the grouped ids and returns the
  count; group re-creates groups and returns the plan's counts; both refuse a dormant session and
  a dead window; a rejected `ungroup` maps to `grouping-failed`.
- `App.test.tsx`: the menu opens, lists three items, dispatches `SET_WINDOW_GROUPING` with the
  right `mode`, toasts the matching sentence, closes on Escape and after a choice.
- `commands.test.ts`: the two palette commands exist and call their actions.
- `e2e/order.spec.ts`: load a session with two groups, Ungroup from the menu -> the real window
  reports zero `chrome.tabGroups` and the same tab order; Group -> both groups are back with the
  session's names and membership, and strays stay ungrouped.
- Mutation proofs: dropping the `ungroup` call, hard-coding `mode`, removing the outside-click
  close, and skipping the stray exclusion each must fail its pin.

## Non-goals

- No backend or ai-service change; no new API.
- No per-group ungroup/group in this round (the header keeps only domain sort).
- No persistence of the flat state, no auto-ungroup, no undo (Group is the inverse action).
- No pinned-tab or active-tab restoration; no windows other than the bound one.

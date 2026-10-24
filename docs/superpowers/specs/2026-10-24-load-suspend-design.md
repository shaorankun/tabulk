# Load suspended - design

Date: 2026-10-24
Status: approved in chat, pending written-spec review

## Purpose

Switching or loading a session must not freeze the machine. Today the load path opens every tab
at once and every tab becomes the active tab in turn, so a large session produces a burst of
navigations, renderers and paints. The new behaviour opens the same tabs in the same order, but
creates them in the background, caps how many are in flight, and puts the tabs the user is not
looking at to sleep (Chrome's native tab discard) so they cost almost no memory until clicked.

Success: loading a session with hundreds of tabs keeps the window responsive, and the first ten
tabs are live while the rest are discarded and reload on demand.

## Non-goals

- No change to what a load opens: every target url still becomes a tab (W16 is untouched).
- No change to the workspace model, capture, cleanup, bindings, order or undo.
- `RESTORE_TABS` stays as it is: it reopens one or a few urls from an Undo toast, keeps the created
  ids for the client history, and is not the bulk path this round is about.
- No "suspend after N minutes" timer and no background re-suspender; the existing maintenance
  sweep is not involved (that is P3/M3 territory).
- No new backend work; this is entirely `extension/`.
- No staged/partial load (the option rejected in chat): the user asked for all tabs, just gentle.

## Decisions

### LS1 - `active: false` is unconditional

`restorationAdapter.createTab` (`extension/src/background/handlers.ts`) calls
`chrome.tabs.create({ windowId, url })`. The Tabs API defaults `active` to **true**, so every
created tab takes the active slot from the previous one: focus, the omnibox and the renderer
priority thrash once per tab. It now passes `active: false` always - even with the setting off -
because a load has never needed to steal focus, and the existing behaviour is the bug being
fixed.

### LS2 - A setting, default on

`Settings.suspendBackgroundTabs: boolean`, default `true`, in
`extension/src/shared/types.ts` + `DEFAULT_SETTINGS` in `shared/storage.ts`, rendered by
`SettingsPanel` (label "Ngủ đông tab nền khi mở phiên" in the vi catalog, English in `en`).
Off = exactly today's behaviour apart from LS1, so a user whose sites misbehave under discard has
an escape hatch.

### LS3 - Sleep only what has committed, and only after the first ten tabs

The tab is discarded only when:

- the setting is on, **and**
- the tab's flat index in the restore plan is `>= 10` (the first ten stay live), **and**
- its url has committed (`chrome.tabs.get(tabId).url` is non-empty).

Measured on Edge 156 (same Chromium engine): discarding before commit leaves the tab with an
empty `url`/`title`, which would corrupt capture, cleanup and undo-by-url; discarding after commit
keeps both, keeps `discarded: true`, and the tab reloads on activation. A site that sets its title
late may show the url in the strip until first click - accepted.

### LS4 - Order inside a chunk: create, wait, group, discard

Chrome **replaces the tab id when a tab is discarded** (measured: `tabs.get(oldId)` then fails,
the tab reappears under a new id with the same url/group). So the adapter must be done with the
old ids before discarding. Each 10-tab chunk keeps the existing grouping unit and becomes the
in-flight window:

1. create each tab with `active: false` (sequential, as today);
2. `waitForCommit(tabId, 8000)` per tab in the chunk (`Promise.all`, each independent);
3. group the chunk and title/colour it (existing `flushGroup`);
4. `discard(tabId)` for every tab that is `>= 10` and committed;
5. next chunk.

The flat style has no groups, so step 3 is skipped and the discard set is still "index >= 10".
A discarded tab keeps its Chrome group (measured: group title and colour survive), so capture's
group title still works after a load.

### LS5 - Failure is silent and never blocks the load

- `waitForCommit` times out or the tab disappears -> no discard for that tab; it stays live.
- `discard` rejects -> swallowed; the tab stays live.
- A cancel (existing cursor check between chunks) still stops the loop; already discarded tabs
  stay discarded, which is harmless.

The cursor/progress contract is unchanged (`tabCursor` advances per chunk), so the popup progress
and the manager's load dialog keep working.

### LS6 - No e2e pin for the discard step; unit tests plus a manual check

Playwright's bundled Chromium (`chromium-1243`) **closes the whole browser** when
`chrome.tabs.discard` runs - reproduced three ways (discard a background about:blank, discard a
loaded tab, discard a loading tab), with no crash dump, on both the extension page and the service
worker. The repo's e2e suite therefore cannot assert the discard. The orchestration is pinned by
unit tests with a fake adapter, the adapter's call shapes by handler tests, and the real discard
is verified by hand in the user's Chrome as part of the round (recorded in the History block, not
claimed as automated).

Existing e2e specs load fewer than 10 tabs each, so LS3's warm set keeps them out of the discard
path and the suite stays green unchanged.

## Shape of the change

- `extension/src/shared/engine/restore.ts`
  - `RestoreAdapter` gains `waitForCommit(tabId: number, timeoutMs: number): Promise<boolean>` and
    `discard(tabId: number): Promise<void>`.
  - `executeRestore(adapter, start, opts)` gains `suspend?: { enabled: boolean; warmTabs: number }`
    (absent/disabled = no discard).
- `extension/src/background/handlers.ts`
  - `restorationAdapter`: `createTab` adds `active: false`; `waitForCommit` polls
    `chrome.tabs.get` until `url` is non-empty (or the deadline passes); `discard` wraps
    `chrome.tabs.discard`.
  - `LOAD_SESSION` (single `executeRestore` call) and `RESTORE` (its two calls, native and flat)
    pass `{ enabled: settings.suspendBackgroundTabs, warmTabs: 10 }`.
- `extension/src/shared/types.ts`, `shared/storage.ts`, `manager/SettingsPanel.tsx`,
  `shared/i18n/messages.ts` (vi + en): the setting.
- `extension/src/shared/engine/restore.test.ts` and the handler/panel tests: the pins above.

## Verification

- Unit: with the fake adapter, discard called exactly on indices 10..n-1 when enabled; none when
  disabled; none for a timed-out tab; a rejected `discard` does not fail the restore; flat style
  behaves the same; cursor/progress unchanged.
- Handlers: `chrome.tabs.create` is called with `active: false`; both load entry points pass the
  setting through (on and off).
- Settings: the toggle renders, saves, and defaults to on.
- Existing suite: jest + tsc + build + Playwright 24/24 (no new spec is possible per LS6).
- Manual: in real Chrome, load a session with >10 tabs and confirm the strip completes, only the
  first ten are running (`chrome://discards` / no spinner), the rest are discarded, clicking one
  reloads it, and its group/order survived.

## Risks

- A browser build without working discard would leave tabs live (LS5), not break the load; the
  setting turns the behaviour off entirely.
- Discarding aborts in-flight loading of late tabs; a site with a login redirect that needs to
  finish before the user clicks will simply redirect again on activation.
- The 10-tab warm set is fixed, not configurable (YAGNI); the chat decision is enough.

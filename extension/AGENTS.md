# Extension — package-specific conventions

## Stack
- TypeScript, Manifest V3
- Build/dev: Vite + CRXjs (hot reload while developing, read CRXjs's README when setting up)
- Manager UI: React (the session/group management page, opened as a separate extension tab)

## Actual directory structure

- `src/background/` — service worker: `index.ts` (onMessage switch → handleMessage), `handlers.ts` (handles every msg type in a single place, reads the token from storage), `alarms.ts` (capture-flush alarm + flushIfDirty), `badge.ts` (dirty/sync badge). Only the background calls `chrome.tabs`, `chrome.tabGroups`, `chrome.storage` directly.
- `src/popup/` — React popup: `App.tsx` (GET_STATE + subscribe storage.onChanged), `AuthForm.tsx` (login/register), `QuickActions.tsx` (Sync now / Restore / Close-to-save), `RestoreProgress.tsx` (progress + cancel from `storage.session.restoreCursor`), `SessionList.tsx`. Entry: `index.html` → `main.tsx`.
- `src/manager/` — React app (the management page): `App.tsx` (owns the narrow-window drawer state, the Ctrl/Cmd+K listener, the topbar, the maintenance/history panels and the `storage.onChanged` refresh), `Modal.tsx` (**the one overlay primitive** — Settings, Help, ConfirmDialog, HistoryPanel and MaintenancePanel all render it; no portal, focus moves in and returns to the opener), `CommandPalette.tsx` (the `Ctrl/Cmd+P` palette) + `commands.ts`/`matchScore.ts` (pure command list + fuzzy scorer), `SessionRail.tsx` (list + new + bind/delete), `SessionDetail.tsx` (groups + search bar), `GroupRow.tsx` (accordion + split + close-to-save), `TabRow.tsx` (the title is a button that activates the live tab; keep/remove), `SearchBar.tsx` (query + scope/time controls), `MaintenancePanel.tsx` (duplicates + stale tabs, `TAB_CLOSE_DUPES`), `HistoryPanel.tsx` (backend + client undo/redo timeline), `ConfirmDialog.tsx`, `SettingsPanel.tsx` (captureMode/restoreStyle/interval/staleThresholdDays/autoArchiveStale/suspendBackgroundTabs/theme/lang/apiBaseUrl), `HelpPanel.tsx` (the quick guide, copy in the catalog), `undoToast.ts` (the shared Undo-toast helper), `states/` (LoadingSkeleton, EmptyState, ErrorState, LoggedOut), `service.ts` (send wrapper).
- `src/shared/` — shared types + logic: `protocol.ts` (UiToSw/SwResponse type-safe), `types.ts` (Settings, WindowBinding, RestoreCursor, BackendSession, ClientHistory...) matching the backend DTOs, `storage.ts` (getSettings/getToken/bindings/buffer/cursor + the client-history store), `apiClient.ts` (fetch backend: login/register/sessions/groups/tabs/search/syncMerge/operations/undo), `chromeAdapter.ts`, `platform.ts` (`modifierKeyLabel()` — the badge must name the key the user's keyboard actually has; read per call, never cached at import), `toast.ts` + `clientUndoToast.ts` (user feedback with an optional Undo action), `history.ts`/`relativeTime.ts` (the history timeline + "3 minutes ago"), `tabGroupColor.ts` (the shared pure colour rule for the manager swatch and the restore mirror), `Logo.tsx`, `theme.ts`/`useTheme.ts`, `i18n/` (the message catalog + the provider + `errors.ts`; see the English-only rule below), `engine/` (capture, merge, restore, cleanup, maintenance, normaliseUrl, session, clientUndo, clientHistory — pure logic, bounded by the backend).
- `src/test/` — `jestChromeSetup.ts` (Object.assign global chrome), `mockStorage.ts` (storage.local/sync/session + onChanged), `jestDomSetup.ts` (@testing-library/jest-dom).
- `e2e/` — `restore.spec.ts` (capture/close/restore against a real backend), `settings.spec.ts` (a setting sticks in a real profile, and a language switch repaints the UI), `responsive.spec.ts` (a 400px window has no sideways scroll and the rail is a drawer; jsdom cannot lay anything out, so this is the only place the layout is proven), `manager.spec.ts` (group colours), `palette.spec.ts` (Ctrl/Cmd+P), `maintenance.spec.ts` (open-duplicate detection), `archive.spec.ts` (stale auto-archive), `search.spec.ts` (cross-session search), `undo.spec.ts` (undo/redo + durable history), `legibility.spec.ts` + `playwright.config.ts` — E2E with the Chromium bundle + `--load-extension=dist` against a local backend (channel 'chromium', do NOT use 'chrome' — real Chrome has dropped the side-load flag).
- `scripts/gen-icons.ps1` → `public/icons/` (16/48/128, declared in the manifest icons).

## Important conventions

- **Do NOT call `chrome.*` APIs directly inside UI components.** Wrap them in a service (`service.ts`/`SendMessage`); the UI only sends message types defined in `protocol.ts` (type-safe).
- Communication between popup/manager ↔ background: `chrome.runtime.sendMessage(msg, cb)` — ALWAYS 2-arg, even for fire-and-forget (RTL tests require a callback fn).
- **H1 token convention:** every major task/commit writes a one-line summary into the matching
  `History of ...` block of the root `AGENTS.md`, and adds a row to `docs/decisions.md` if it
  changed a product or architecture decision — that is how the next agent (or a CV writer) picks
  up the context without re-reading the whole plan. There is deliberately no separate "Session
  plan" section: an earlier version of this rule pointed at one that never existed, so the token
  had nowhere to go and two rounds of work went unrecorded.
- E2E dispatch via popup page evaluate: open `chrome-extension://<id>/src/popup/index.html` → `chrome.runtime.sendMessage`. The SW only wakes on an event; the profile context must use a fresh mkdtemp every time (an old profile keeps the old SW → invalid token).
- **Icon paths in the manifest must point at real files** — only declare `icons` when the file already exists in `public/icons/`.
- **All code, comments and test names are English.** Only the strings in
  `src/shared/i18n/messages.ts` are Vietnamese (the default locale); verify with
  `node scripts/check-english.mjs` from the repo root (or `node ../scripts/check-english.mjs`
  from this directory — the path depends on the cwd, the script does not).

## Testing

- Unit-test the pure logic (engine: capture/merge/restore) + background handlers with Jest + ts-jest (setupFiles: jestChromeSetup → mockStorage; setupFilesAfterEnv: jestDomSetup; jest 27 due to a peer dep).
- React components (popup/manager): RTL + @testing-library/jest-dom.
- E2E: Playwright `--load-extension=dist` against a local backend (see `e2e/`).
- Before reporting done: `npx jest && npx playwright test && npm run build` (all 3 commands, read the output).

## Not needed

- Next.js or any other SSR framework — the manager UI only runs internally inside the extension, no SEO/SSR needed. Plain React + Vite is enough.
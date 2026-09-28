# Tabulk Extension — Sub-project Design Spec

**Date:** 2026-09-22
**Status:** Approved via brainstorming (the extension sub-project of `2026-09-21-tab-manager-design.md`)
**Depends on:** Backend + AI Service deployed locally and really running (merge/sync needs a contract change — see the "Contract change" item below)

---

## 1. Goals & product principles

The extension is **production-grade**, aimed at real users (people with dozens of tabs and many work sessions). Two core jobs:

1. **Safe RAM savings:** a session = an *inventory store*. The user closes real tabs in the browser to free RAM — the tabs are NOT lost. When needed, restore the tabs that are still missing.
2. **Multi-session organisation:** many contexts (dev / study / shopping...) each get one session; snapshot & restore the workspace as before, mapping onto native Chrome tab groups.

**USP:** *"Closing tabs never loses anything"* — every design decision is settled by this principle.

**Invariant principles:**
- **Append-only merge** — sync/auto-snapshot NEVER deletes a saved tab. Deletion only happens when the user asks for it (a separate DELETE). (Guards against "hit sync by accident and lose the tabs I already closed".)
- **Single-writer (SW)** — the service worker is the only thing that writes state and calls chrome.*/API. The UI is a thin view and does not write.
- **No work lost when the SW is late** — every long op (restore) runs a state machine in `chrome.storage.session`, resumable after an SW restart.
- **A11y** — WCAG AA, full `prefers-reduced-motion` support, focus-visible.

---

## 2. Surfaces

| Surface | Role |
|---|---|
| **Popup** (extension toolbar, ~360px) | Login/onboarding; quick actions: Sync now · Restore missing · Close-to-save; list of recent sessions; shortcut to open the Manager |
| **Manager** (a separate extension tab, React) | Power tool: full CRUD over session/group/tab, vector Search, drill-down Session→Group→Tab, bulk actions |
| **Service worker** (MV3) | Capture, merge, restore, auth/API (offline buffer), alarms, badge — *single writer* |

---

## 3. Architecture (Approach A — SW single-writer)

```
extension/
├── background/            # SW: the only writer. Listeners registered synchronously at top level.
├── popup/                 # React mini (quick actions + auth)
├── manager/               # React tab (power UI)
└── shared/
    ├── types/             # Session/Group/TabDTO — MATCHES the backend DTO (same contract source)
    ├── protocol.ts        # typed messages UI→SW + response types
    ├── storage.ts         # schema + keys for each storage tier
    └── engine/            # PURE TS, injects a ChromeAdapter — NEVER calls chrome.* directly
        ├── capture.ts     # window tabs → pure TabDTO[]
        ├── merge.ts       # append-only union (the no-lost-tab case is the focus of the tests)
        ├── restore.ts     # missing + chunk + native tab group mapping
        └── session.ts     # window↔session binding, dirty tracking
```

- **UI→SW:** `chrome.runtime.sendMessage` per `protocol.ts` (one command = one op; the SW handles them sequentially). An async listener must `return true`.
- **SW→UI:** state in `chrome.storage` + `chrome.storage.onChanged` → React (real-time, survives an SW restart). No port.
- **MV3 is mandatory (the googlechrome chrome-extensions skill):** the SW does not keep state in global variables; use `chrome.alarms` (no setTimeout); the `"tabs"` permission to read tab.title/url; `"action": {}` declared in the manifest; real icon files at the right sizes (16/48/128); async/await throughout; no inline script/event handler.
- **Devices:** local `storage.local` only holds bindings + buffers + settings (it does not mirror the inventory — the backend is the source of truth).

---

## 4. Data & storage layout

| Tier | Content | Size |
|---|---|---|
| `chrome.storage.local` | `windowBindings` (windowId→sessionId, dirty, lastSyncAt), `syncBuffer` (payloads queued to be pushed, FIFO), `token` | 10MB |
| `chrome.storage.session` | `pendingOp` (op-lock), `restoreCursor` (restore state machine — resumes after an SW restart) | 10MB (transient) |
| `chrome.storage.sync` | `settings`: `captureMode` auto/manual, `restoreStyle` native/flat, `snapshotIntervalSec` (default 60), `apiBaseUrl`, `onboardingDone` | small |

- The "tab is open / tab is closed" state is **not stored** — it is computed live: `missing = saved(GET session) − open URLs (chrome.tabs.query)`.

---

## 5. Flows

### 5.1 Capture (hybrid)
- **Manual:** popup/manager "Sync now" → the SW captures the active window → merge upstream.
- **Auto** (when `captureMode=auto`): `tabs.onUpdated/onRemoved/onActivated` only set `dirty` for the window + the "not synced" badge; `chrome.alarms` flushes periodically (60s by default, only runs when dirty). Manual → the alarm is off.
- Capture: `chrome.tabs.query({windowId})` → `{title, url, favIconUrl}` (the `tabs` permission returns `favIconUrl` already — track it yourself, do not scrape). Store `favIconUrl` alongside the tab so it still displays while the tab is closed; a site with no icon → fall back to a letter tile.
- **The window↔session binding is NOT keyed on `windowId`** (it resets after a browser restart): the binding is proposed by **URL-structure matching** — a window with ≥3 tabs whose URLs match those of one saved session's collection → propose the binding; the user confirms (popup). Unclear → do not bind automatically, only remind. Within one browser session, once bound, keep it (windowId is kept temporarily for fast tracking).

### 5.2 Merge (append-only — contract change)
- Payload `{sessionId, tabs:[{title,url,favIconUrl?}]}` → **`POST /sessions/:id/sync` changes meaning: a light merge upsert**.
- Backend: dedupe by URL within the session; a new URL → **add** it to the "Synced" group; an existing URL → **update title/favIconUrl** (light upsert, no duplicate created); **never delete**; a new tab → push an embed job; return `{added:number, duplicates:number, total:number}` (total = the number of unique URLs in the session after the sync).
- Extension: offline/401 → append to `syncBuffer` → replay FIFO when back online / with a new token.
- **This contract change has to be made on BOTH sides** (per AGENTS.md): the backend `sync.service` + its tests (they currently test overwrite → merge), the ai-client stays as is. The extension is the first consumer of the merge.

### 5.3 Restore (native tab group)
- Input: session + mode `missing`(default)/`all`.
- `missing = saved − open URLs` (dedupe across the whole browser — avoids duplicating tabs in another window).
- Native: create a new window → `chrome.tabs.create` sequentially per group → `chrome.tabs.group` → `chrome.tabGroups.update` (title=group.name, colour = `groupColorPalette[stableHash(groupId) % 8]`). The colour is taken only from the **8 colours Chrome allows**: `grey, blue, red, yellow, green, pink, purple, cyan`. `restoreStyle=flat` drops the grouping step.
- Chunk 10 tabs per tick, progress in `storage.session`, Cancel, **resume** if the SW restarts.

### 5.4 Close-to-save (RAM enable)
- A button per session and per group in the manager/popup: close the **live open** tabs belonging to that session. The inventory does not change.
- A closed tab shows the state "closed but saved" (○) in the manager.

---

## 6. Auth & API layer

- Sign in / sign up in the **popup** (first run) → `accessToken` stored in `storage.local` (not synced).
- **No refresh token, no password storage** (the backend v1 JWT has no refresh). 401/timeout/network failure → the payload goes into `syncBuffer`, the UI switches to logged-out, the user signs in again → replay.
- **Only the SW calls the API** (`shared/apiClient.ts`: a fetch wrapper, `apiBaseUrl` from settings).
- `host_permissions`: only the backend URL (dev localhost:3000 + the prod domain) — no `<all_urls>`.

---

## 7. UI — design direction (H1 + Chrome-native nuance)

**Design Read:** a power-tool browser UI, dense but calm, `app-component/dashboard` profile.

**Tokens:**
- Cold-paper background `#fafaf9`/`#f5f5f4`; ink `#1c1917`; hairline `#e7e5e4` (use `divide-y` to separate rows — **no cards, no shadows**).
- A single accent, vermilion `#e8590c` → only for "live/open" + the primary action. Closed state = muted text + the glyph `○`.
- Type: **Geist** (UI) + **Geist Mono** for tab counts & URLs.
- 8px grid; minimal radius (button/input ~4-6px, everything else 0) — smooth in line with the Chrome-native feel (H3) while keeping the H1 character.
- Motion: only state transitions (slow live-dot pulse, rotating chevron, restore progress). `prefers-reduced-motion` → off.
- Icons: one single family — **`@phosphor-icons/react`** (top of the design-taste skill's allowed list). Lucide is forbidden. strokeWidth uniform across the whole UI.
- States: loading skeleton matching the layout; empty with onboarding; error/offline inline; logged-out auth screen.

**Manager drill-down (approved):** Session → expand Group → expand Tab; per-level actions Close/Restore/Remove; top bar with vector Search + bulk + sync indicator.

---

## 8. Testing

| Tier | Tool | Content |
|---|---|---|
| Engine unit | Jest + fake ChromeAdapter | merge that cannot lose a tab (closed+sync still present; URL dedupe), capture normalisation, restore missing/chunk/map |
| SW | jest-chrome | message routing, alarm flush only when dirty, FIFO buffer replay |
| API client | fetch mock | 401/offline → buffer, replay |
| UI | Jest + Testing-Library | each state (loading/empty/error/logged-out), drill-down |
| E2E | Playwright `--load-extension` against a local backend | real create/close of tabs, restore, **verify the chrome.tabGroups mapping is correct** |

---

## 9. v1 scope & defer

**v1 (this plan):** auth, hybrid capture, merge sync (+backend merge), restore native+flat, close-to-save, popup quick actions, manager drill-down + search, settings (captureMode/restoreStyle/interval/apiBaseUrl).

**Deferred to v2:** AI group suggestion (needs a clustering service — YAGNI for now in ai-service), context menu/omnibox, side panel, multi-device conflict (last-write-wins), CWS listing polish. **The live HTML UI mockup** is the plan's first task (so the user can approve the pixels before implementation).

---

## 10. Constraint bonus — Chrome Web Store (prepare early)

- `CHROMEWEBSTORE.md` created at coding time (SKILL googlechrome) — a line-by-line permissions justification, privacy disclosure, 1280×800 screenshots.
- The publish ZIP excludes `.git/ node_modules/ .env CHROMEWEBSTORE.md`.
# Chrome Web Store Listing — Tabulk · Tab Session Manager

> Last Updated: 2026-10-13

## Store Listing

**Extension Name** [REQUIRED]
Tabulk — Tab Session Manager

**Short Description** [REQUIRED]
Snapshot, save and restore browser sessions to free up RAM without losing your tabs.

**Detailed Description** [REQUIRED]
Tabulk saves your working sessions as restorable sessions, letting you close tabs to free up RAM without losing your work context.
Click the toolbar tab button to quickly save the current session as one bundle, or enable auto-snapshot to record automatically every N minutes.
When needed, open the manager page to see all sessions, the tab groups by topic, search quickly by title/URL, and restore everything or only the tabs that are missing.
Restored tabs go back into their own group, preserving the working context. Chrome tab-group names and colours are captured and recreated on restore, and an AI auto-split can break one large group into topic-named subgroups.
Beyond saving sessions, Tabulk offers a command palette (Ctrl/Cmd+P), cross-session search with a time filter, duplicate and stale-tab cleanup, and an undo/redo history for the actions that close or regroup tabs.
The app only sends the titles and URLs of the tabs you saved to your own server when syncing — it is never shared with a third party.

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Save and restore the browser's tab sessions to manage memory usage.

**Primary Language** [REQUIRED]
Vietnamese (bilingual interface, English supported) — Vietnamese is the default; switch to English in Settings → Language. The listing description below is in English for reviewers.

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `public/icons/icon128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 or 640×400 | ⬜ Not created | |
| Screenshot 2 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | |
| Screenshot 3 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | |
| Screenshot 4 | 1280×800 or 640×400 | ⬜ Not created | |
| Screenshot 5 | 1280×800 or 640×400 | ⬜ Not created | |
| Small Promo Tile [RECOMMENDED] | 440×280 | 🟡 Needs update | `public/icons/` (not created yet) |

### Screenshot Notes
<!-- Describe what each screenshot should show. Good screenshots demonstrate the extension
     in action, not just the popup. Include annotations if helpful. -->

- S1: A Chrome window with a few open tabs + the Tabulk popup showing the "not synced" state and the "Sync now" button.
- S2: The manager page listing the sessions; each session has groups and a list of tabs with favicons.
- S3: After restoring, the tabs reopen inside groups with the matching colour/name.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `tabs` | permissions | Read tab title/url to snapshot (save the session) and to determine which tabs are still open when restoring in "missing" mode. Does not read page content. |
| `tabGroups` | permissions | Create/regroup the tabs when restoring according to the saved groups, and set each group's name and colour. |
| `storage` | permissions | Store settings (interval, apiBaseUrl), the login token, and the local window↔session binding on the user's machine. |
| `alarms` | permissions | Run periodic auto-snapshot at the interval configured by the user (default 60s). |
| `http://localhost:3000/*` | host_permissions | Connect to the user's self-hosted backend (pointing at localhost when running locally, or a URL entered by the user) to sync sessions. Does not call any third-party service. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** Yes (minimal, only to serve the features)

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | Yes (email + login token) | Yes — sent to the user's backend for authentication | Login / session sync | No |
| Web history | Yes (title/url of open tabs) | Yes — sent to the user's backend when syncing | Save/restore session | No |
| Website content | No | No | | |
| Others | No | No | | |

> Note: the backend is operated by the user themselves (self-hosted). Data leaving the machine goes only to that backend; there is no third party.

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED — must be hosted at a public URL before submitting]

## Distribution

**Visibility**: Public
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]

**Contact Email** [REQUIRED]

**Support URL / Email** [RECOMMENDED]

**Homepage URL** [RECOMMENDED]

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 0.1.0 | 2026-09-23 | First release: snapshot/merge/restore, popup, manager, search, settings | Draft |
| 0.2.0 | 2026-09-27 | Bilingual UI (Vietnamese default, English switchable in Settings); AI group split; tab move between groups | Draft |
| 0.3.0 | 2026-10-13 | Chrome tab-group names/colours captured and recreated on restore; command palette (Ctrl/Cmd+P); cross-session search with a time filter; duplicate detection + stale auto-archive (maintenance panel); undo/redo history for destructive actions | Draft |

<!-- Status options: Draft | Submitted | In Review | Published | Rejected -->

## Review Notes

### Known Issues / Limitations
- Requires a running self-hosted backend (localhost:3000 by default) in order to sync; there is no managed cloud.
- Auto-snapshot requires an interval of ≥ 30s (validated in the settings UI).
- The MV3 service worker sleeps after a timeout — a long restore can resume via the restore cursor stored in `storage.session`.

### Rejection History
<!-- N/A on first submission -->
# Phase 2 — Distinguishing the 2 tab-removal flows (close-clean vs close-restorable) — Design Spec

**Date:** 2026-09-24
**Author:** agent (design settled together with the user via brainstorming)

## Context

Right now, when a tab is closed in the browser, the merge only upserts and never deletes old tabs → that
tab "lives forever" in the session as a ghost row. The user settled on the principle: **close-clean by
default** (the tab deletes itself from the session when closed in the browser); **keep-restorable is
deliberate, from the manager** (closed to save RAM but still kept in the session for a later restore).

Already investigated: restore `mode:'missing'` does reopen exactly the closed tabs; the UI already has a
"closed" dot + a Restore button per tab/per group. Exactly one link is missing: the deliberate
"close but keep" action + the automatic ghost cleanup.

## Decisions (approved)

| Decision | Choice | Rationale |
|---|---|---|
| Storing the restorable state | **Client-side only**, no backend/schema changes | Restore is URL-based anyway; no migration, minimal change |
| Close-clean mechanism | **Self-cleaning on capture/refresh** — a tab in the session that is not open AND not kept → auto TAB_DELETE | Matches "delete by default", no need for a new manual remove button |
| Grace against churn | **Fixed 120s** — only delete a tab that has been closed continuously for ≥ 120s | A quick reload / reopen does not lose the group placement |
| Restorable action | **Keep toggle** + a per-tab **"Close & keep"** button | Deliberate and clear, from the manager |
| Keep persistence | **Persists until the user turns the toggle off** | After "Close & keep" → restore → close it is still restorable; the UI shows the toggle, so it is no surprise |
| The old Remove tab button | **Keep it** as an escape hatch | Close-clean does not need a new remove button — there is no reason to drop the old one |
| The "is open" check | **openUrls across all windows** | Avoids deleting a tab that is open in another window by mistake when capturing the current window |

## Flow

### Flow A — close-clean (the default)
1. The user closes a tab in the browser.
2. On the next sync/capture, the background computes: a tab in the session whose URL is **not** in `openUrls`
   across all windows, **not** in the keep set, and that has been closed continuously for ≥ 120s (counted from `closedSince`).
3. → `client.deleteTab` for each such tab → `sessionTouchedAt` → the manager refetches, the row disappears.

### Flow B — close-restorable (deliberate, from the manager)
1. The user opens the manager and presses the **Keep toggle** (keep forever) OR **"Close & keep"** (close the browser tab
   + mark it kept) on a tab.
2. Pressing "Close & keep": `chrome.tabs.remove` the open tabs with exactly that URL + keep=true →
   `sessionTouchedAt` → the UI refreshes, the tab shows the "closed" dot (open=false).
3. The tab now belongs to the keep set → cleanup always skips it.
4. Restore (already there): the Restore tab / Restore group button with `mode:'missing'` → reopen the tab → the live dot.
5. Keep stays on from that moment (the UI shows it) — if the user wants the close-clean default back, they turn the toggle off.

## Component

### 1. `extension/src/shared/protocol.ts` — 2 new msgs

```ts
| { type: 'TAB_KEEP'; url: string; keep: boolean }   // turn the keep set on/off
| { type: 'TAB_CLOSE_KEEP'; url: string }            // chrome.tabs.remove(url) + keep=true
```

`StatePayload` gains `keepUrls: string[]` (sorted stably so the UI renders the toggle).

### 2. `extension/src/shared/storage.ts` — 2 keys + helpers + default

```ts
// storage.local.get('keepTabUrls')  → string[]
// storage.local.get('closedSince')  → Record<string, number>  (url → first-closed-ts)
```

The keys `keepTabUrls`/`closedSince` are always normalised on read (treat null → default, filter dupes/sort).

### 3. `extension/src/shared/engine/cleanup.ts` (new) — pure function

```ts
export interface CleanupInput {
  existing: Pick<BackendTab, 'id' | 'url'>[];
  openUrls: string[];
  keepUrls: string[];
  closedSince: Record<string, number>;
  now: number;
  graceMs?: number; // default 120_000
}
export interface CleanupResult {
  toDelete: string[];                 // the tab ids that need TAB_DELETE
  closedSinceNext: Record<string, number>;  // the state to store back
}
export const GRACE_MS = 120_000;
export function planCleanup(input: CleanupInput): CleanupResult;
```

Rules (for every tab already saved in the session):
- URL **open** → `toDelete: no`, `closedSinceNext[url]` **absent** (reset).
- URL **closed + kept** → keep it, do not write `closedSince` (no need to track it).
- URL **closed + not kept**, with no `closedSince[url]` yet → write `closedSinceNext[url] = now`, do not delete yet.
- URL **closed + not kept**, with `closedSince[url]` present and `now - closedSince[url] >= graceMs` → push the id into `toDelete`, `closedSinceNext` no longer has the entry.
- URL **closed + not kept**, with `closedSince[url]` present but `now - closedSince[url] < graceMs` → keep it, keep the old timestamp.

Note: the `closedSince` key is per URL (not per tab id) because merge/restore is URL-based anyway; a tab
id changing between merges does not matter.

### 4. `extension/src/background/handlers.ts`

- **case TAB_KEEP**: read the list → add/remove `url` → `setKeepTabUrls` → return `{ok:true}`.
  (Do not set `sessionTouchedAt` — a change to keepUrls only needs a GET_STATE refresh, storage.onChanged handles it.)
- **case TAB_CLOSE_KEEP**:
  1. `const keep = await getKeepTabUrls(); if (!keep.includes(url)) push; await setKeepTabUrls(keep)`
  2. `chrome.tabs.query({})` → filter the tabs `t.url === url && t.id != null` → `chrome.tabs.remove(ids)`
  3. `chrome.storage.local.set({ sessionTouchedAt: Date.now() })`
  4. return `{ ok: true, data: { closed: ids.length } }`
- **case CAPTURE_NOW**: after `syncMerge` succeeds (after `setBindings` dirty=false, in the same `try`),
  call cleanup:
  ```ts
  const open = await chrome.tabs.query({});
  const openUrls = [...new Set(open.map(t => t.url ?? '').filter(u => /^https?:\/\//.test(u)))];
  const keepUrls = await getKeepTabUrls();
  const closedSince = await getClosedSince();
  const { toDelete, closedSinceNext } = planCleanup({
    existing: session.groups.flatMap(g => g.tabs.map(t => ({ id: t.id, url: t.url }))),
    openUrls, keepUrls, closedSince, now: Date.now(),
  });
  await setClosedSince(closedSinceNext);
  if (toDelete.length) { for (const id of toDelete) await client.deleteTab(token, id);
    await chrome.storage.local.set({ sessionTouchedAt: Date.now() }); }
  ```
  (Use the session fetched at the start of the case — no need to fetch it again. A failing `deleteTab` is caught and does not fail the sync.)
- **case GET_SESSION**: after `client.getSession`, run the same cleanup block above → a tab past the
  grace period is deleted as soon as the user opens/refreshes the manager. (Loop: delete → sessionTouchedAt → refetch →
  cleanup has nothing left to delete → stop.)
- **SYNC_FLUSH**: to be confirmed when writing the plan; if it upserts the session along the same path then add a similar cleanup
  (or skip it if the tests prove nothing is missing — state the decision explicitly in the plan).
- **GET_STATE**: add `keepUrls: await getKeepTabUrls()` to `StatePayload`.

### 5. `extension/src/manager/TabRow.tsx`

- New props: **only `keep: boolean`** (display state, threaded from `keepUrls`). TabRow **sends
  `send(TAB_KEEP)` itself** when the toggle is pressed — exactly like the existing `send(TAB_DELETE)` on the Remove button,
  no new callback prop.
- **Keep toggle** button (📌 / pin icon): `aria-pressed={keep}`; click → `send({type:'TAB_KEEP', url: tab.url, keep: !keep})`.
- **"Close & keep"** button (only when `open === true`): click → `send({type:'TAB_CLOSE_KEEP', url: tab.url})`.
- Keep the Restore button (when `!open`, already there) and the Remove tab button (already there).
- Class: `keep` → `.tab-row.keep` for the active style.

### 6. Threading keepUrls (UI)

`App` (GET_STATE carries keepUrls) → `SessionDetail` → `GroupRow` → `TabRow`, exactly the way `openUrls`
is threaded today. The search bar displays tabs by `session` — it does not need keepUrls.

### 7. `extension/src/styles.css`

- `.tab-row.keep` — make the enabled toggle stand out (accent colour).
- The "Close & keep" icon-style button reuses `.icon-btn`.

## Contract

### Extension protocol (no backend change)
| Msg | Payload | Response | Effect |
|---|---|---|---|
| `TAB_KEEP` | `{url, keep}` | `{ok:true}` | Turn the keep set in storage.local on/off |
| `TAB_CLOSE_KEEP` | `{url}` | `{ok:true, data:{closed:number}}` | Keep the URL + close every browser tab with a matching URL |

`StatePayload.keepUrls: string[]` — an added field, all other fields unchanged.

### Backend / ai-service
**No contract change.**

## Testing

### Unit — `extension/src/shared/engine/cleanup.test.ts`
- An open tab → not deleted, `closedSince` reset.
- A closed + kept tab → kept, `closedSince` not written.
- A closed + not-kept tab that just closed (< 120s) → kept, `closedSince[url]=now` written.
- A closed + not-kept tab past 120s → `toDelete` has the id, removed from `closedSinceNext`.
- A closed + not-kept tab that is old but not yet past the grace period this time → kept, timestamp unchanged.
- Custom grace (test with `graceMs: 0` → delete immediately) — checks the parameter.
- `closedSince` is per URL: the same URL with several tabs → only 1 entry.

### Handlers — `extension/src/background/handlers.test.ts`
- TAB_KEEP: add/remove a url in storage (set/get called correctly).
- TAB_CLOSE_KEEP: adds keep + calls `chrome.tabs.remove` with the right ids + sets `sessionTouchedAt`.
  (Mock `chrome.tabs.query` to return an http tab + a duplicate url.)
- CAPTURE_NOW: after syncMerge, calls `client.deleteTab` for tabs past the grace period, sets `sessionTouchedAt`.
- GET_SESSION: a tab past the grace period is deleted + `sessionTouchedAt`.
- GET_STATE: `keepUrls` is in the payload.

### Component — `extension/src/manager/TabRow.test.tsx`
- The toggle renders from the `keep` prop; pressing it sends `TAB_KEEP {keep: !keep}`.
- The "Close & keep" button only appears when `open`; pressing it sends `TAB_CLOSE_KEEP {url}`.
- open=false → there is a Restore; open=true → there is "Close & keep" + no Restore (keeps the old behaviour).

### E2E — `playwright` (against the local backend)
- Sync a window that has tabs → close a tab → capture again → the tab disappears from the session UI (grace: real
  time ≥120s is impractical in a test → test it via 2 captures with a small grace; if that turns out to be hard,
  note it in the plan to skip this step if the E2E env does not allow it, the unit + integration tests still pass).
- (Decide finally when writing the plan — do not get stuck because of the 120s grace.)

### Done when
`npx jest` (the whole extension) + `npx playwright test` + `npm run build` + tsc — all 4 commands, read the output.

## Docs

- `docs/decisions.md`: add a Phase 2 entry (2 removal flows, 120s grace, client-side, keep persistence).
- Root `AGENTS.md`: tidy up the "Owed" section — mark Phase 2 as done, only "leave the AI split model for
  later" remains; add a one-line H1 token for the task.
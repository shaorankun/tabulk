# Session import / export - design

Date: 2026-10-23
Status: approved in chat, pending written-spec review

## Purpose

Move one session in and out of Tabulk as a single JSON file: back it up, hand it to another
account or machine, edit it by hand, and bring it back without losing the structure the user
built (groups, order inside a group, keep flags). Nothing else in the product changes.

## Non-goals

- No merge into an existing session, no per-group import, no partial import (IE3).
- No bookmark HTML / Netscape format - JSON only (settled in chat).
- No export of every session at once, no scheduled backup, no cloud sync.
- No import of embeddings or operation history; no `/search` relevance parity on the first
  minute after an import (embeddings are re-queued, IE6).
- No "restore the old exports" history; a bad file creates nothing (atomic, IE7).

## Decisions

### IE1 - Nested groups, implicit order, no database ids

The file is a document, not a database dump:

```json
{
  "format": "tabulk-session",
  "version": 1,
  "exportedAt": "2026-10-23T06:00:00.000Z",
  "session": { "name": "Work" },
  "groups": [
    {
      "name": "Inbox",
      "tabs": [
        { "url": "https://example.com/", "title": "Example", "favIconUrl": "https://example.com/f.ico" }
      ]
    }
  ],
  "keep": ["https://example.com/"],
  "closedSince": { "https://example.com/": 1761000000000 }
}
```

Group order is the array order, tab order is the array order inside `tabs`; `position` is
therefore never written and can never contradict the list. Ids (`session.id`, `group.id`,
`tab.id`) are per-database and are deliberately absent: the file must survive being imported into
another account, and a stale id would be a lie.

`title` and `favIconUrl` are optional on import (a hand-edited file may omit them): `title`
falls back to the url, `favIconUrl` to `null`.

### IE2 - The file carries the client-side state too

`keep` (the session's keep set) and `closedSince` (the per-session "closed at" map) live in
`chrome.storage.local`, keyed by session id (`getSessionKeep`/`setSessionKeep`,
`getSessionClosedSince`/`setSessionClosedSince` in `extension/src/shared/storage.ts`). The
backend has never known about them and must not learn to: they describe *this browser*. So:

- `GET /sessions/:id/export` returns the structural document only (`format`, `version`,
  `exportedAt`, `session`, `groups`, and **no** `keep`/`closedSince`).
- the service worker merges the session's `keep` + `closedSince` into the document before the
  manager downloads it;
- on import, the backend stores the structure, the service worker writes `keep`/`closedSince`
  for the new session id, and a missing/empty value writes nothing.

### IE3 - Import always creates a new session

No merge, no replace: the manager can be pointed at a file at any time and the worst case is a
session that the user deletes again. A name that already exists in the account gets the first
free suffix ` (2)`, ` (3)`, ... appended (identical to what a user would type, no i18n needed).
The new session is *not* auto-selected and *not* auto-loaded (user ruling); it appears in the
rail after the ordinary refetch.

### IE4 - Statistics are reset, structure is kept

Imported rows get `lastAccessedAt = now` and `accessCount = 0`. Carrying the original values
over would make a freshly imported session look stale (P3's sweep would offer to archive it) and
would pollute the access-count ordering. `createdAt` is not in the file either; but the order
read of groups is `createdAt, id`, so the import writes explicit timestamps
`base + index` (1 ms apart) to make the "group order = file order" guarantee independent of
`now()` resolution and cuid collation.

### IE5 - One transaction, one document, no partial session

`POST /sessions/import` creates the session, every group and every tab inside one
`prisma.$transaction`. A failure anywhere (invalid url, cap exceeded, database error) rolls the
lot back; there is never a half-imported session to clean up. Duplicate urls are allowed and
preserved - import writes rows directly instead of going through `syncMerge`, which would dedupe
within the session and silently drop rows.

### IE6 - Embeddings are re-queued, not imported

A vector is a property of the model that produced it, and the file does not contain one. After
the transaction commits, every created tab id is handed to the existing embed queue
(`embedQueue.addBulk`, the same job shape `TabsService.create` uses). Until those jobs run, the
session is visible and searchable by keyword (the P4 fallback); AI split works through the same
fallback. The import response is therefore immediate - it does not wait for embeddings.

### IE7 - Limits and error codes

- Body cap 10 MB, tab cap 20,000 per file. A larger body is rejected by the HTTP layer (413);
  more tabs than the cap is a 400 `export-too-large` from the service (inside the transaction,
  before any write).
- Validation: `format === 'tabulk-session'`, `version === 1`, `session.name` non-empty
  (trimmed, max 120 like a hand-created name), `groups` an array of objects with a non-empty
  `name`, each `tabs` an array, each `url` a string that `new URL()` parses (any scheme - a
  captured session may legitimately hold `chrome://` rows, so export must round-trip). Anything
  else is 400 `invalid-export` with a short reason. Hand-editable means the errors must name the
  offending path (`groups[2].tabs[7].url`), so validation is a plain service check rather than
  nested class-validator DTOs.
- The extension maps both codes through the existing `ERROR_KEYS` table
  (`error.invalidExport`, `error.exportTooLarge`), and a network failure keeps the existing
  behaviour. Both are new catalog keys in `en` and `vi`.

### IE8 - Where the buttons live

- **Export**: an action on each rail row, next to Load/Delete, sending `EXPORT_SESSION { id }`.
  The manager builds a blob and `<a download>` from the returned text, filename
  `<slug(session name)>-YYYY-MM-DD.json`. No `downloads` permission.
- **Import**: a topbar button (next to the maintenance/history icons) that opens a hidden
  `<input type="file" accept="application/json,.json">`, reads the file as text, and sends
  `IMPORT_SESSION { text }`. The file is read in the manager because only a user gesture can open
  the picker.
- Both actions are also command-palette commands (`commands.ts`): "Export this session",
  "Import a session...". The palette routes through the same two messages; no new message types
  are invented for the palette.

### IE9 - Message size is a real constraint, so the manager never bytes the payload twice

`chrome.runtime.sendMessage` copies the payload; a single 10 MB document fits. The manager
refuses a file above the 10 MB cap *before* sending (`error.exportTooLarge`), so an oversized
file never becomes a message. The service worker passes the text straight to
`apiClient.importSession`, which POSTs it as the request body unchanged - no re-serialisation,
so a hand-edited file keeps its own field order and no content is lost to a second parse.

### IE10 - Export is read-only and cannot race the sweep

`GET /sessions/:id/export` runs a single `findFirst` with the same ownership filter as
`findOne`, ordered by `createdAt, id` (groups) and `position, createdAt, id` (tabs). It does not
write anything, does not touch `updatedAt`, and does not trigger cleanup: exporting a session
must not change it. The extension reads `keep`/`closedSince` *after* the HTTP call, so the file
is a snapshot of the structure plus the client state as it is at that moment (the two cannot be
made atomic, and a mismatch is harmless - a keep url whose tab is absent is ignored).

## Backend changes

- `backend/src/sessions/sessions.controller.ts`: `GET /sessions/:id/export` (200),
  `POST /sessions/import` (201, returns the created session as `GET /sessions` shapes it).
- `backend/src/sessions/sessions.service.ts`: `exportOne(id, userId)` and
  `importOne(userId, doc)`; the latter owns validation, the name suffix, the timestamps, the
  transaction and the `embedQueue.addBulk` call. `SessionsModule` has no queue today, so it gains
  `BullModule.registerQueue({ name: 'embed-jobs' })` - the same registration `TabsModule` uses,
  and the worker consumes.
- `backend/src/main.ts`: raise the JSON body limit
  (`app.useBodyParser('json', { limit: '10mb' })`), because the Nest default (100 KB) is smaller
  than one real session.
- No Prisma migration: every field already exists.

## Extension changes

- `protocol.ts`: `EXPORT_SESSION { id }` -> `{ ok, data: { filename, text } }`;
  `IMPORT_SESSION { text }` -> `{ ok, data: { session, tabCount } }`.
- `apiClient.ts`: `exportSession(token, id)` (expects the document, returns it unchanged) and
  `importSession(token, text)` (POST with the raw text body, `Content-Type: application/json`).
- `handlers.ts`: the two cases, token guard, `keep`/`closedSince` merge and write.
- `SessionRail.tsx` (Export action with the same confirm-free behaviour as Load),
  `App.tsx` (topbar Import button + file input + toast + `sessionTouchedAt`-style refetch),
  `commands.ts` (two commands), `messages.ts` (new keys, `en` + `vi`).
- `slug` helper: lowercase, non-alphanumerics to `-`, trim to 60 chars, fall back to `session`.

## Testing

Backend unit (`sessions.service.spec.ts`): validation cases (bad format, bad version, empty
name, missing url, unparsable url, tab cap, groups not an array), name suffix selection, explicit
monotonic timestamps, `$transaction` used, `addBulk` called with the created ids, nothing
written when validation fails.

Backend e2e (`sessions.e2e-spec.ts`): export -> import round-trip keeps group order, tab order
and a duplicated url; the imported session's `lastAccessedAt` is fresh and `accessCount` 0;
`GET /sessions/:id/export` for another user is 403/404; 400 `invalid-export`; 400
`export-too-large`; a body over 100 KB imports successfully (the limit change); a failed import
leaves no session behind.

Extension unit: handler tests for both cases (export merges keep/closedSince; import writes them
for the new id and does not touch the old ones; a 413/400 maps to the catalog key; a rejected
`send` is caught), rail-row Export sends the message, topbar Import reads the file and toasts,
palette commands exist and send the same messages, `slug` cases.

E2E (`e2e/transfer.spec.ts`): create a session through the sync API with two groups and a
specific order, export it from the rail (download event captured), import the modified file
through the topbar, assert the new session in the rail with both groups in file order and the
tabs in order after Load. Also: an invalid file shows the error toast and adds no session.

## Risks

- A 20,000-tab import is 20,000 `create` calls plus 20,000 embed jobs inside one transaction; it
  is accepted because a normal 74k-tab capture already does the same work, but the tab cap is
  what bounds the wait. If the e2e shows the transaction timing out on the compose Postgres, the
  cap comes down - the number in the file is a contract, so it must be settled before coding.
- `createdAt`-based group ordering is now load-bearing for round-trips (IE4). The explicit
  `base + index` avoids the `now()` tie, and the e2e pins it with three groups that would sort
  differently under an id tie-break.

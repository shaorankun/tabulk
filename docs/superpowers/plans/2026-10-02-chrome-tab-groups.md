# P2 - The real group colour (Chrome tab groups + the manager swatch)

Written 2026-10-01, when P2 was about to start. The roadmap's P2 section is **half wrong**, and the
correction is recorded in Task 5. Read this table before the tasks; it is why the plan is small.

## What the roadmap promised vs what the code does

| Roadmap P2 said | Verified reality |
|---|---|
| Migration + colour in the DTO | `Group` (`backend/prisma/schema.prisma:31-38`) has **no** colour column |
| Mirror groups to Chrome on **restore** | **Already shipped**: `extension/src/background/handlers.ts:30-48` (`chrome.tabs.group` + `chrome.tabGroups.update`), driven by `extension/src/shared/engine/restore.ts:83-92` |
| Mirror groups to Chrome on **capture** | Not done, and structurally impossible today: `captureWindow` (`engine/capture.ts:4-17`) drops `groupId`, and `syncMerge` posts a flat `CapturedTab[]` |
| `GroupRow` renders the real colour | True: hardcoded `#e8590c` inline at `manager/GroupRow.tsx:131` |
| The manifest needs `tabGroups` | **Already there** (`extension/manifest.config.json:6`) |
| "Chrome's 12 tab-group colours" | **9.** Confirmed in three independent places: the Chrome docs `Color` enum, MDN `tabGroups.Color`, and Chromium's own `components/tab_groups/tab_group_color.cc` |

Three things the roadmap did not know:

1. **`CHROME_GROUP_COLORS` has 8 entries, not 9** (`engine/restore.ts:3-12`) — `orange` is missing,
   so `stableHash(id) % 8` can never produce it. This is a real bug, and it shipped unnoticed
   because the only test range-checks the index (`engine/restore.test.ts:39-44`) and never pins a name.
2. **The colour is never stored.** It is recomputed as `stableHash(groupId) % N` on every
   `planRestore` call, so it is already derived client-side and the DB column the roadmap asked for
   would buy nothing today.
3. **Chrome publishes no sRGB values for these colours.** They come from Chromium's `ColorProvider`
   and move with the theme, so a hardcoded "Chrome hex" would be a claim nothing can verify. This is
   the 864px-cap lesson in a new dress: the principled-looking move is worse than the bug.

## Decisions (2026-10-01, user-confirmed)

- **D1 - Scope is restore + swatch only.** Capture-side groups are deferred to P2b. Rationale: it is
  a contract change across both packages (`CapturedTab`, the `syncMerge` payload, the backend
  `SyncService`), it is the expensive half, and nothing about the visible defect depends on it. The
  user chose the narrow half.
- **D2 - The colour is derived, not stored.** One pure function over `group.id`, shared by the
  restore engine and the manager swatch. No migration, no DTO change, no `BackendGroup` change, and
  `git diff` on `backend/` stays empty. Accepted cost: if the palette ever changes size, every
  group recolours once. Mitigation: pin the count at 9 and make the palette's last colour provably
  reachable (Task 4), so the *silently unreachable* class of bug cannot recur.
- **D3 - Nine colours, `orange` appended last**, matching the documented enum order.
- **D4 - The manager's swatch colours are our own, mapped by Chrome colour *name*.** Not claimed to
  be Chrome's pixel values, because that is unverifiable (see above). They live in
  `:root` / `[data-theme="dark"]` as `--swatch-<name>` tokens, so the swatch follows the theme
  instead of being an inline constant - which is the actual defect in `GroupRow.tsx:131`.
- **D5 - A swatch bar must be *visible*, so the bar is contrast >= 3:1 against `--bg`** (WCAG's
  threshold for graphical objects, which is what a 3px x 24px bar is), measured in both themes, with
  a test that re-measures it so a later tweak cannot silently regress it.

## Outcome

| | What you can see afterwards |
|---|---|
| D1 | Restore already put groups in the tab strip; P2 does not change that. |
| D2 | `git diff --stat backend/` is empty for the whole round. |
| D3 | All 9 Chrome colours are reachable; the 9th was dead code before. |
| D4 | The manager's swatch matches the group it belongs to, and follows light/dark. |
| D5 | No swatch can be tuned down into invisibility without a failing test. |

## Files

| File | Change |
|---|---|
| `extension/src/shared/tabGroupColor.ts` | **new** - the 9 colours, the hash, `groupSwatchVar()` |
| `extension/src/shared/tabGroupColor.test.ts` | **new** |
| `extension/src/shared/engine/restore.ts` | import from the new module; re-export `CHROME_GROUP_COLORS` |
| `extension/src/shared/engine/restore.test.ts` | fix the "8 Chrome colors" test name; pin names (Task 4) |
| `extension/src/manager/GroupRow.tsx` | inline `#e8590c` -> `groupSwatchVar(groupColorIndex(group.id))` |
| `extension/src/manager/GroupRow.test.tsx` | swatch pins |
| `extension/src/styles.css` | 9 light + 9 dark `--swatch-*` tokens |
| `extension/src/styles.test.ts` | swatch contrast guard |
| `extension/e2e/manager.spec.ts` | **new** - two groups resolve to two different computed colours |
| `docs/superpowers/plans/2026-10-01-feature-roadmap.md` | correct the P2 section (Task 5) |
| `docs/decisions.md` | D1-D5 + the measured numbers |
| `AGENTS.md` | History block |

Ledger: `.superpowers/sdd/2026-10-02-chrome-tab-groups/progress.md` (gitignored).

---

### Task 1 - The shared colour module

`CHROME_GROUP_COLORS` and `stableHash` currently live inside `restore.ts`, which is why the palette
cannot be read by a React component without importing a restore engine. Move them to
`extension/src/shared/tabGroupColor.ts`, add `orange`, and export `groupColorIndex(groupId)` plus
`groupSwatchVar(index)`.

`restore.ts` re-exports `CHROME_GROUP_COLORS` so `restore.test.ts`'s existing import keeps working
unchanged - a rename is not part of this round.

**RED** - `tabGroupColor.test.ts`:
- the palette has 9 entries and `orange` is last
- `groupColorIndex` is in `[0, 9)` for a spread of ids, and is stable across calls
- three ids with their index pinned in a table, so a palette change shows up as a diff here
- `groupSwatchVar(0..8)` returns `var(--swatch-<name>)` matching the palette entry

**GREEN** - write the module; `restore.ts` imports `groupColorIndex` and `CHROME_GROUP_COLORS`.
`planRestore` (`restore.ts:45`) drops its own `stableHash` and calls `groupColorIndex(g.id)`.

**Mutation** - delete `'orange'` from the tuple: the test must fail. Then restore it.

**Also in this task** - `restore.test.ts:39` is named `'colorIndex always falls inside the 8 Chrome
colors (Review Focus #4)'`. The name is wrong once the palette is 9; fix it. The English guard scans
test names, so leaving "8" behind is a stale claim in the source.

---

### Task 2 - Nine swatch tokens, measured

Add `--swatch-grey` .. `--swatch-orange` to `:root` (`src/styles.css:2-21`) and to
`html[data-theme="dark"]` (`src/styles.css:24-36`), beside the existing `--accent*` tokens. Pick the
values so the set reads as one family against the existing warm-stone surfaces, then **measure**
each: 9 x 2 = 18 ratios, against `--bg` in the matching theme *and* against the group hover surface.
That hover surface is **not** `--bg-2` - it is its own hex, `#f0efec` (`.group-title:hover`,
`styles.css:527`) and `#2b2826` (the dark override, `styles.css:47`). The swatch sits inside
`.group-title`, so the hover surface is the one it has to stay visible on. Every swatch must clear
**3:1** on `--bg` (D5).

Write the measured numbers into a CSS comment next to the tokens, exactly as `--accent` and
`--muted` already carry theirs (`styles.css:9-11`, `styles.css:14-15`). A value with no recorded
ratio is a value nobody checked.

**RED first** - extend `src/styles.test.ts`. It already parses the sheet into `{selector, body}`
pairs (`styles.test.ts:26-33`); reuse that parser. The new guard:
- reads `--swatch-*` from `:root` and from `[data-theme="dark"]`, and `--bg` from each
- computes the WCAG relative-luminance ratio for each swatch against its theme's `--bg`
- fails if any is below 3:1, and lists the offenders with their numbers
- fails if the light and dark token sets are not the same 9 names

Run it against the sheet **before** adding the tokens: it must fail naming all 9 as missing. A guard
that has never failed is a no-op, and this repo has been bitten by exactly that.

**GREEN** - add the tokens until the guard passes.

**Mutation** - lighten one token until it drops under 3:1: the guard must fail and name it. Then
darken it back.

---

### Task 3 - The swatch shows the group's real colour

`GroupRow.tsx:131` is `style={{ background: '#e8590c' }}` - an inline constant that ignores the
palette, ignores the theme, and is the only hardcoded colour left in the manager's JSX. Replace it
with the token for this group.

**RED** - `GroupRow.test.tsx`:
- the `.swatch` element's background is `var(--swatch-<name>)` for that group's id
- it is **not** `#e8590c`
- two groups with different ids render two different swatch values
- a collapsed-then-expanded group keeps its swatch (guards against a stale-closure slip)

**GREEN** - `style={{ background: groupSwatchVar(groupColorIndex(group.id)) }}`.

**Mutation** - put `#e8590c` back: the tests must fail.

**Second pin, because jsdom cannot see this** - add `extension/e2e/manager.spec.ts`: open the
manager with two groups, read `getComputedStyle(swatch).backgroundColor` for each, assert they
differ and that neither is transparent/rgba(0,0,0,0). A mistyped token resolves to nothing in a
real browser and to the literal string in jsdom, so the unit test above passes happily while the bar
is invisible - the exact failure this task exists to fix.

---

### Task 4 - Pin the colour *names* the restore sends

Today the only colour assertion is a range check (`restore.test.ts:39-44`), which is precisely why an
8-colour palette shipped unnoticed. Pin the names.

**RED** - in `restore.test.ts`:
- `planRestore` returns a plan whose `colorIndex` equals `groupColorIndex(id)` for a given id
- `executeRestore` calls `updateGroup` with `CHROME_GROUP_COLORS[expectedIndex]` - the *name*, not a range
- find a small id that hashes to index 8 and pin it, so `orange` is provably reachable

**GREEN** - none expected; Task 1 should already satisfy these. If the index-8 id does not exist
among the obvious candidates, search a short list rather than changing the hash.

**Mutation** - truncate `CHROME_GROUP_COLORS` back to 8 entries: the suite must fail, which is the
proof that this test would have caught the original bug.

---

### Task 5 - Correct the roadmap, record the decisions

The roadmap's P2 section is what sent this round looking for work that was already done. Rewrite it:
9 colours not 12; restore already shipped, so name `handlers.ts:30-48` as the thing to read first;
the colour is derived client-side, not a column; capture-side groups are P2b and why they need a
contract change.

Add rows to `docs/decisions.md` for D1-D5 with the 18 measured ratios, and a `History of ...` block
in `AGENTS.md`. The single most useful sentence to preserve for whoever reads this next:

> The roadmap said 12 Chrome colours and promised to mirror groups to Chrome on restore. Chrome has
> 9, and the restore mirror has been shipping since the tab-close round. The roadmap was written
> from the schema and the manifest, not from `engine/restore.ts` - so verify the claim against the
> code that does the work before planning against it.

---

## Final verification

From `extension/`:

```
npx jest
npx tsc --noEmit
npm run build
npx playwright test
```

From the repo root:

```
node scripts/check-english.mjs
node scripts/check-english.test.mjs
```

Expected: jest 322 + the new tests across the new/extended suites, tsc 0, build clean, Playwright 6
+ the new manager spec. `backend/` and `ai-service/` are **not** re-run - nothing outside
`extension/` and `docs/` changes, and `git diff --stat backend/ ai-service/` must be empty (D2).

## Explicitly not in this round

- Capture-side groups (P2b) - needs `CapturedTab`, the `syncMerge` payload and the backend
  `SyncService` changed together.
- Letting the user pick a colour. That is what would finally justify storing one (D2's accepted
  cost), and it belongs with P5's undo work, not here.
- Collapsed groups, group ordering in the tab strip, `chrome.tabGroups.move`.

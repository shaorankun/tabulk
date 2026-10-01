# Command Palette Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every action and every session reachable from one keyboard chord, without a pointer.

**Architecture:** a `Modal` containing one input and one flat list. The two pieces that are worth
testing - the fuzzy scorer and the command list - are **pure functions** that take their data as
arguments, so they are unit-tested in jsdom, which cannot measure a dropdown. The component owns
only the query and the highlighted index. Every command is a closure over the existing
`send()` wrapper and the App's existing state, so **no message type is added** and the service
worker's contract does not change.

**Tech Stack:** React 18 + TypeScript 4.9, RTL + jest 27, the `Modal` primitive, the i18n catalog.

**Spec:** `docs/superpowers/plans/2026-10-01-feature-roadmap.md`, section "P1 - Command palette".

## Outcome - read this before trusting a step below

This plan was executed task-by-task, six tasks, six commits `b2e6a96` .. `79ae25e`. The record of
what actually happened is `.superpowers/sdd/2026-10-01-command-palette/progress.md` (one entry per
task, with its rulings and its mutation proofs) and `docs/decisions.md` K1-K8.

The steps below are left **exactly as they were written**, including the parts that turned out to be
wrong - that is the evidence, and rewriting them would hide it. Six of them had to be ruled on:

| Step | What it said | What shipped |
|---|---|---|
| Task 1 | `matchScore('nc', 'Sync now')` is null | `nc` **is** a subsequence of that string (n@2, c@3). The example was wrong; the matcher was not |
| Task 1 | the fold handles Latin diacritics | It has to fold U+0111 (the Vietnamese d) by hand as well: it is a letter shape, not a combining mark, so NFD leaves it in place |
| Task 1 | dropping the gap term breaks two tests | It breaks one (the consecutive case). The word-start test does not use the gap |
| Task 3 | `autoFocus` gives the palette the input | `Modal`'s passive `panel?.focus()` effect runs after the child's, so `autoFocus` loses the race. The palette claims the input from its own effect |
| Task 4 | click the gear with `{ name: /cài đặt/i }` | The gear's accessible name is `manager.settings`, which is deliberately "Settings" in every locale |
| Task 6 | type `cai dat` and expect exactly one row | That query matched **zero** commands, for the same reason as the row above. `action:settings` now carries `settings.title` as a keyword (K5) |
| Task 6 | add one `<dd>` to the help panel | A definition-list entry with no term files a keyboard chord under an unrelated heading. It is a full `<dt>`/`<dd>` pair (K7) |

Two further numbers in Task 6 Step 5 are stale: the suite ended at **322** (42 suites), not 297, and
the plan calls the browser spec "Task 7" in one comment when the E2E is Task 6.

## Global Constraints

- The chords are `Ctrl/Cmd+P` for the palette and `Ctrl/Cmd+K` for the topbar search, which is
  unchanged. Both accept Ctrl **or** Meta because they are the same physical chord.
- **No new message type, no contract change, no migration.** Every palette command reuses an
  existing `UiToSw` member. Nothing outside `extension/` may change.
- Tests assert **catalog keys, never English text**: they pass `t = (key) => key`. Five assertions
  in `popup/App.test.tsx` once passed only because the default locale's Vietnamese happened to
  contain the English string, so the suite proved the wiring and not the copy.
- All code, comments, test names and documents are English. User-facing strings live in
  `extension/src/shared/i18n/messages.ts` in **both** catalogs - `vi` is statically typed
  `Record<MessageKey, MessageValue>`, so a key added to `en` and forgotten in `vi` is a compile
  error, and `catalogParity.test.ts` is the belt to that braces.
- The palette may hardcode no colour in CSS: `src/styles.test.ts` fails any rule with a hex in a
  border property and no `html[data-theme="dark"]` counterpart. Use the tokens.
- `expect(x, 'message')` is a **type error** in this setup. Report a failing list as an array diff.
- Every pin is proved by mutation before it counts: revert the fix, watch the test fail, put it
  back.
- Before reporting done: `npx tsc --noEmit`, `npx jest`, `npm run build`, `npx playwright test`
  (all four, from `extension/`), then `node scripts/check-english.mjs` from the repo root.

## Review Focus

Five things the spec implies that no task's happy path would catch, most likely first.

1. **The palette is unreachable in the empty state.** `App.tsx` returns `<EmptyState/>` before the
   shell renders, so a `Ctrl+P` handler living inside the shell never fires. That is deliberate
   (the empty state owns its own "create" action) but it must be a decision, not a surprise -
   Task 6 pins it, so a later refactor cannot make it accidental either way.
2. **Closing the modal steals the focus the command asked for.** The `Modal` cleanup does
   `previous.focus()` unconditionally, so the palette's "Search in this session" hands focus to
   the topbar input and the unmount immediately takes it back. Task 3 fixes the primitive and
   pins the fix in `Modal.test.tsx`, because this would bite any future command too.
3. **A diacritic-blind matcher fails on this app's own copy.** The catalog is Vietnamese, so
   "cai dat" must reach "Cài đặt". Task 1 pins the folding; Task 7 exercises it end to end.
4. **`Ctrl+P` is the browser's print chord.** `preventDefault()` on a keydown does suppress it in
   Chrome for a web page, and the manager page is a web page - but if a print dialog still opens
   on a platform where it does not, the chord has to move (e.g. `Ctrl+Shift+P`). Task 7's E2E
   proves the palette opens, which is the half of this that is testable; the other half needs a
   human on each platform.
5. **The highlighted index can point past the end of the list.** Typing narrows the results; if
   the index is not reset, Enter runs a command that is no longer rendered. Task 3 resets it on
   every query change and pins it by typing a query that matches fewer items than the index was.

---

### Task 1: The fuzzy matcher

The interesting half of the feature, and the half that has to be right: a subsequence scorer with
consecutive, word-start and gap terms. Pure, so jsdom is enough.

**Files:**
- Create: `extension/src/manager/matchScore.ts`
- Test: `extension/src/manager/matchScore.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `foldCase(input: string): string`, `matchScore(query: string, text: string): number | null`,
  and `rankByQuery<T>(items: T[], query: string, textOf: (item: T) => string): T[]`. Task 2 and
  Task 3 import these; no other module may re-implement matching.

- [ ] **Step 1: Write the failing test**

`extension/src/manager/matchScore.test.ts`:

```ts
import { foldCase, matchScore, rankByQuery } from './matchScore';

test('a query that is not a subsequence does not match at all', () => {
  expect(matchScore('zzz', 'Sync now')).toBeNull();
  // Order matters: "nc" is not a subsequence of "Sync now" even though both letters are present.
  expect(matchScore('nc', 'Sync now')).toBeNull();
});

test('an empty query matches everything and ranks nothing', () => {
  expect(matchScore('', 'Sync now')).toBe(0);
  expect(matchScore('   ', 'Sync now')).toBe(0);
});

test('the copy folds case and diacritics, because the catalog is Vietnamese', () => {
  expect(foldCase('Cài đặt')).toBe('cai dat');
  expect(matchScore('cai dat', 'Cài đặt')).not.toBeNull();
  expect(matchScore('CAI DAT', 'cài đặt')).not.toBeNull();
});

test('a consecutive run outranks the same letters scattered', () => {
  const tight = matchScore('set', 'Settings')!;
  const loose = matchScore('set', 'Sync every time')!;
  expect(tight).toBeGreaterThan(loose);
});

test('a word start outranks a mid-word hit, and a prefix outranks both', () => {
  const prefix = matchScore('set', 'Settings')!;
  const wordStart = matchScore('set', 'Open Settings')!;
  const midWord = matchScore('set', 'Asset editor')!;
  expect(prefix).toBeGreaterThanOrEqual(wordStart);
  expect(wordStart).toBeGreaterThan(midWord);
});

test('an exact match beats a longer text that also matches', () => {
  expect(matchScore('sync', 'Sync')!).toBeGreaterThan(matchScore('sync', 'Sync now')!);
});

test('rankByQuery keeps only the matches, best first, and keeps the input order on a tie', () => {
  const items = ['Beta', 'Alpha beta', 'alphabet'];
  expect(rankByQuery(items, 'beta', (s) => s)).toEqual(['Beta', 'Alpha beta']);
  // Same score for both, so the caller's order survives - Array.prototype.sort is stable.
  expect(rankByQuery(items, '', (s) => s)).toEqual(items);
  expect(rankByQuery(['abc'], 'abc', (s) => s)).toEqual(['abc']);
  expect(rankByQuery(['abc'], 'zzz', (s) => s)).toEqual([]);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx jest src/manager/matchScore.test.ts`
Expected: FAIL - `Cannot find module './matchScore'`.

- [ ] **Step 3: Write the implementation**

`extension/src/manager/matchScore.ts`:

```ts
/**
 * Subsequence matching for the command palette: every character of the query appears in the
 * text, in order, not necessarily adjacent. Returns null when it does not match, otherwise a
 * score where higher is better.
 *
 * Three terms, and each one earns its place: a run of adjacent characters is what the eye is
 * looking for, a hit at the start of a word beats a hit inside one, and every character skipped
 * on the way costs something - without that term "set" would score the same in "Settings" and in
 * "Asset editor".
 */

/** Word boundaries for the word-start bonus. A hit after any of these is a hit on a whole word. */
const SEPARATORS = new Set([' ', '-', '_', '/', '.', ':', ',', '(', ')', '[', ']', "'"]);

/** Latin letters carrying a diacritic decompose into a base letter plus a mark, so the mark
 *  range can be dropped. The default locale is Vietnamese, so "cai dat" has to reach "Cài đặt".
 *  The explicit range is used rather than /\p{Diacritic}/u because the project targets a lib
 *  that predates the unicode property escapes. */
export function foldCase(input: string): string {
  return input.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function matchScore(query: string, text: string): number | null {
  const q = foldCase(query.trim());
  if (!q) return 0;
  const t = foldCase(text);
  let score = 0;
  let cursor = 0;
  let previousHit = -2;
  for (const char of q) {
    const found = t.indexOf(char, cursor);
    if (found === -1) return null;
    if (found === previousHit + 1) score += 8;
    if (found === 0 || SEPARATORS.has(t[found - 1])) score += 10;
    score -= Math.min(found - cursor, 12);
    previousHit = found;
    cursor = found + 1;
  }
  if (t === q) score += 100;
  // A tie-break, so among equal matches the shorter label wins: a list of commands should not
  // put "Sync" under "Sync every unsaved change to the current session".
  score -= Math.floor(t.length / 40);
  return score;
}

/** Keeps the matches only, best first. An equal score keeps the caller's order, because
 *  Array.prototype.sort is stable - which is what makes the unranked empty query useful: the
 *  palette then shows the list in the order it was built. */
export function rankByQuery<T>(items: T[], query: string, textOf: (item: T) => string): T[] {
  return items
    .map((item, index) => ({ item, index, score: matchScore(query, textOf(item)) }))
    .filter((row): row is { item: T; index: number; score: number } => row.score !== null)
    .sort((a, b) => (b.score - a.score) || (a.index - b.index))
    .map((row) => row.item);
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest src/manager/matchScore.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 5: Prove the two most important pins by mutation**

Invert the diacritic strip (`replace(/[\u0300-\u036f]/g, '')` -> no-op) and run: the
`cai dat` test must fail. Then delete the `score -= Math.min(...)` gap term and run: the
`consecutive run outranks scattered` and `word start outranks mid-word` tests must fail. Put both
back and confirm green.

- [ ] **Step 6: Commit**

```bash
git add extension/src/manager/matchScore.ts extension/src/manager/matchScore.test.ts
git commit -m "feat(manager): the palette's subsequence matcher, folded for Vietnamese"
```

---

### Task 2: The command list

`buildCommands` is pure, so the whole catalogue is testable without a browser.

**Files:**
- Create: `extension/src/manager/commands.ts`
- Test: `extension/src/manager/commands.test.ts`

**Interfaces:**
- Consumes: `matchScore`/`rankByQuery` (Task 1), `SessionMeta` from `../shared/protocol`,
  `MessageKey` from `../shared/i18n/messages` and `Params` from `../shared/i18n/translate`
  (`MessageKey` is `keyof typeof en`; `Params` is **not** exported from `messages.ts` - it lives in
  `translate.ts` alongside `translate`).
- Produces: `Command`, `CommandContext`, `TFn`, `buildCommands(ctx, t)`, `filterCommands(commands, query)`.
  Task 3 renders `Command`; Task 4 builds the `CommandContext`.

- [ ] **Step 1: Write the failing test**

`extension/src/manager/commands.test.ts`:

```ts
import { buildCommands, filterCommands, type CommandContext, type TFn } from './commands';
import type { MessageKey } from '../shared/i18n/messages';
import type { Params } from '../shared/i18n/translate';
import type { SessionMeta } from '../shared/protocol';

// Keys, never English: the default locale is Vietnamese, so a test that matched copy would pass
// for the wrong reason (see the five popup assertions that did exactly that).
const t = ((key: MessageKey) => key) as TFn;

const sessions: SessionMeta[] = [
  { id: 's1', name: 'Docker debugging', updatedAt: 1, tabCount: 12, groupCount: 2 },
  { id: 's2', name: 'Research', updatedAt: 2, tabCount: 400, groupCount: 9 },
];

const actions = () => ({
  sync: jest.fn(), closeToSave: jest.fn(), newSession: jest.fn(), deleteActiveSession: jest.fn(),
  switchSession: jest.fn(), focusSearch: jest.fn(), setTheme: jest.fn(), openSettings: jest.fn(),
  openHelp: jest.fn(),
});

// `activeSessionId` is null by default so every session in the fixture is listed; the one test that
// cares about the "already open" rule passes an override. With a non-null default, `session:s1`
// would be absent and the tests that assert on it could not be written at all.
const ctx = (over: Partial<CommandContext> = {}): CommandContext => ({
  sessions, activeSessionId: null, liveSessionId: 's2', theme: 'light', actions: actions(), ...over,
});

const byId = (list: ReturnType<typeof buildCommands>, id: string) => list.find((c) => c.id === id)!;

test('every session is a command, and the live one is marked', () => {
  const calls: Array<[MessageKey, Params | undefined]> = [];
  const t: TFn = (key, params) => {
    calls.push([key, params]);
    return key;
  };
  const list = buildCommands(ctx(), t);
  expect(byId(list, 'session:s1').label).toBe('palette.goToSession');
  // The session name and tab count are data, not copy: they must be searchable and assertable even
  // when `t` returns catalog keys, so the raw name rides in `keywords` and the count is pinned by
  // the params the builder passes to `t` - not by the interpolated string.
  expect(byId(list, 'session:s1').keywords).toContain('Docker debugging');
  expect(calls).toContainEqual(['popup.tabsCount', { count: 12 }]);
  // The bound session is announced in words too, not only by the dot: a screen reader user
  // cannot see the dot.
  expect(byId(list, 'session:s2').label).toContain('palette.boundSession');
  expect(byId(list, 'session:s1').label).not.toContain('palette.boundSession');
});

test('switching to the session already open is not offered', () => {
  const list = buildCommands(ctx({ activeSessionId: 's1' }), t);
  expect(list.filter((c) => c.id === 'session:s1')).toHaveLength(0);
  expect(list.filter((c) => c.id.startsWith('session:'))).toHaveLength(1);
});

test('the actions come first, so the unranked list is the useful one', () => {
  const list = buildCommands(ctx(), t);
  const firstAction = list.findIndex((c) => !c.id.startsWith('session:'));
  const firstSession = list.findIndex((c) => c.id.startsWith('session:'));
  expect(firstAction).toBeGreaterThanOrEqual(0);
  expect(firstSession).toBeGreaterThan(firstAction);
});

test('the three theme commands carry the current one in the hint', () => {
  const list = buildCommands(ctx(), t);
  expect(byId(list, 'action:theme:light').hint).toBe('palette.themeCurrent');
  expect(byId(list, 'action:theme:dark').hint).toBeUndefined();
});

test('running a command calls exactly the action behind it', () => {
  const a = actions();
  const list = buildCommands(ctx({ actions: a }), t);
  byId(list, 'action:sync').run();
  byId(list, 'session:s2').run();
  expect(a.sync).toHaveBeenCalledTimes(1);
  expect(a.closeToSave).not.toHaveBeenCalled();
  // Selecting a session is App's business, not a closure over stale props: the context carries
  // a dedicated callback so the command never closes over `sessions` itself.
  expect(a.switchSession).toHaveBeenCalledWith('s2');
});

test('the destructive command is hidden until something is typed', () => {
  const list = buildCommands(ctx(), t);
  // It is in the catalogue - it must be, or it could never be revealed - but the empty-query view
  // drops it: one Enter on the default list must not delete a session.
  expect(filterCommands(list, '').filter((c) => c.destructive)).toHaveLength(0);
  const found = filterCommands(list, 'delete');
  expect(found.map((c) => c.id)).toContain('action:delete-session');
});

test('filterCommands ranks by label and by keywords together', () => {
  const list = buildCommands(ctx(), t);
  // "settings" matches the catalog key the label carries under the test's `t`; the diacritic case
  // ("cai dat" -> "Cài đặt") is pinned in matchScore.test.ts and exercised against the real
  // catalog in the Task 7 E2E, because a key-returning `t` has no Vietnamese to fold.
  expect(filterCommands(list, 'settings').map((c) => c.id)).toEqual(['action:settings']);
  expect(filterCommands(list, 'docker').map((c) => c.id)).toEqual(['session:s1']);
  expect(filterCommands(list, 'nothing here at all')).toEqual([]);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx jest src/manager/commands.test.ts`
Expected: FAIL - `Cannot find module './commands'`.

- [ ] **Step 3: Write the implementation**

`extension/src/manager/commands.ts`:

```ts
import { rankByQuery } from './matchScore';
import type { MessageKey } from '../shared/i18n/messages';
import type { Params } from '../shared/i18n/translate';
import type { SessionMeta } from '../shared/protocol';

/** The catalog lookup, injected so this module stays pure and the tests can pass
 *  `t = (key) => key` and assert wiring instead of copy. */
export type TFn = (key: MessageKey, params?: Params) => string;

export interface Command {
  id: string;
  label: string;
  /** Rendered at the right edge: a tab count, "current", or nothing. */
  hint?: string;
  /** Extra text the matcher reads - a session's raw name and count are data, not copy, and must
   *  stay searchable regardless of the label's translation. */
  keywords?: string;
  /** Never listed for an empty query: one Enter should not delete a session. */
  destructive?: boolean;
  run: () => void;
}

export interface CommandActions {
  sync: () => void;
  closeToSave: () => void;
  newSession: () => void;
  deleteActiveSession: () => void;
  switchSession: (id: string) => void;
  setTheme: (theme: 'light' | 'dark' | 'system') => void;
  openSettings: () => void;
  openHelp: () => void;
  /** Hands focus to the topbar search, which is the other chord. */
  focusSearch: () => void;
}

export interface CommandContext {
  sessions: SessionMeta[];
  activeSessionId: string | null;
  liveSessionId: string | null;
  theme: 'light' | 'dark' | 'system';
  actions: CommandActions;
}

const THEMES: { value: 'light' | 'dark' | 'system'; key: MessageKey }[] = [
  { value: 'light', key: 'palette.themeLight' },
  { value: 'dark', key: 'palette.themeDark' },
  { value: 'system', key: 'palette.themeSystem' },
];

export function buildCommands(ctx: CommandContext, t: TFn): Command[] {
  const { actions } = ctx;
  const actionsFirst: Command[] = [
    { id: 'action:sync', label: t('popup.syncNow'), run: actions.sync },
    { id: 'action:close-to-save', label: t('popup.closeToSave'), run: actions.closeToSave },
    { id: 'action:search', label: t('palette.searchThisSession'), run: actions.focusSearch },
    { id: 'action:new-session', label: t('manager.newSessionName'), run: actions.newSession },
    ...THEMES.map((theme) => ({
      id: `action:theme:${theme.value}` as const,
      label: t(theme.key),
      hint: ctx.theme === theme.value ? t('palette.themeCurrent') : undefined,
      run: () => actions.setTheme(theme.value),
    })),
    { id: 'action:settings', label: t('manager.settings'), run: actions.openSettings },
    { id: 'action:help', label: t('manager.helpTitle'), run: actions.openHelp },
    {
      id: 'action:delete-session',
      label: t('manager.deleteSessionTitle'),
      destructive: true,
      run: actions.deleteActiveSession,
    },
  ];

  const sessionCommands: Command[] = ctx.sessions
    // Switching to the session already on screen is a no-op, so it is not offered.
    .filter((s) => s.id !== ctx.activeSessionId)
    .map((s) => ({
      id: `session:${s.id}`,
      label:
        t('palette.goToSession', { name: s.name }) +
        (s.id === ctx.liveSessionId ? ` - ${t('palette.boundSession')}` : ''),
      hint: t('popup.tabsCount', { count: s.tabCount }),
      // The raw name and count are searchable on their own: the translated label embeds the name
      // in the app, but a param-free `t` and any future relabelling must not hide it from search.
      keywords: `${s.name} ${s.tabCount}`,
      run: () => actions.switchSession(s.id),
    }));

  return [...actionsFirst, ...sessionCommands];
}

/** An empty query lists everything except the destructive command, in the order it was built;
 *  once the user has typed, the destructive command joins the ranking. Requiring a query before
 *  "delete session" is reachable is the whole point of the `destructive` flag. */
export function filterCommands(commands: Command[], query: string): Command[] {
  const searchable = query.trim() ? commands : commands.filter((c) => !c.destructive);
  return rankByQuery(searchable, query, (c) => `${c.label} ${c.keywords ?? ''}`);
}
```

- [ ] **Step 4: Run it and confirm the catalog gap**

Run: `npx jest src/manager/commands.test.ts`
Expected: FAIL to compile - `palette.*` is not a `MessageKey` yet, because those keys are invented
here and added in Step 5. That failure is the point: it proves the test asserts the catalog, not
copy-pasted next to the code. Continue to Step 5 and re-run.

- [ ] **Step 5: Add the catalog keys**

Add to **both** `en` and `vi` in `extension/src/shared/i18n/messages.ts`:

| key | en | vi |
|---|---|---|
| `palette.title` | `Commands` | `Lệnh` |
| `palette.placeholder` | `Search commands and sessions` | `Tìm lệnh hoặc phiên` |
| `palette.empty` | `No matching command` | `Không có lệnh phù hợp` |
| `palette.goToSession` | `Go to {name}` | `Đến {name}` |
| `palette.searchThisSession` | `Search in this session` | `Tìm trong phiên này` |
| `palette.themeLight` | `Light` | `Sáng` |
| `palette.themeDark` | `Dark` | `Tối` |
| `palette.themeSystem` | `System` | `Hệ thống` |
| `palette.themeCurrent` | `current` | `đang dùng` |
| `palette.boundSession` | `bound to this window` | `đang gắn với cửa sổ này` |
| `palette.hint` | `Up/Down to move, Enter to run, Esc to close` | `Lên/Xuống để chọn, Enter để chạy, Esc để đóng` |

`palette.tabsCount` is **not** added: `popup.tabsCount` already exists with the `{count}`
placeholder. `npx tsc --noEmit` must now pass, which is what proves both catalogs are complete -
`vi` is statically typed `Record<MessageKey, MessageValue>`, so a key added to `en` and forgotten in
`vi` does not compile.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx jest src/manager/commands.test.ts src/shared/i18n/catalogParity.test.ts`
Expected: PASS, 7 tests plus the parity suite.

- [ ] **Step 7: Commit**

```bash
git add extension/src/manager/commands.ts extension/src/manager/commands.test.ts extension/src/shared/i18n/messages.ts
git commit -m "feat(manager): the palette's command list, built and ranked as pure functions"
```

---

### Task 3: The palette component, and the focus bug it exposes

**Files:**
- Create: `extension/src/manager/CommandPalette.tsx`
- Create: `extension/src/manager/CommandPalette.test.tsx`
- Modify: `extension/src/manager/Modal.tsx:37-45` (the focus restore)
- Modify: `extension/src/manager/Modal.test.tsx`

**Interfaces:**
- Consumes: `Command` and `filterCommands` (Task 2), `Modal` (`title`, `onClose`, `children`).
- Produces: `CommandPalette({ commands, onClose, onRun })`, where `onRun(command: Command): void`.
  Task 4 owns closing the palette and calling `command.run()`.

- [ ] **Step 1: Write the failing test**

`extension/src/manager/CommandPalette.test.tsx`:

```tsx
import { render, screen, fireEvent } from '@testing-library/react';
import { CommandPalette } from './CommandPalette';
import type { Command } from './commands';

// The component reads its copy through `t`, and the real provider returns Vietnamese - so a test
// asserting `'palette.empty'` would never see the key. Return the key, the same convention the
// pure-function tests use. Only `t` is used by this component and by `Modal`.
jest.mock('../shared/i18n/I18nProvider', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

const cmds: Command[] = [
  { id: 'action:settings', label: 'Cai dat', run: jest.fn() },
  { id: 'action:help', label: 'Huong dan', run: jest.fn() },
  { id: 'action:delete-session', label: 'Xoa phien', destructive: true, run: jest.fn() },
];

const setup = (over: Partial<{ onRun: (c: Command) => void }> = {}) => {
  const onRun = over.onRun ?? jest.fn();
  render(<CommandPalette commands={cmds} onClose={jest.fn()} onRun={onRun} />);
  return { onRun, input: screen.getByRole('combobox') };
};

test('the list is a listbox of options and the input drives it', () => {
  const { input } = setup();
  const list = screen.getByRole('listbox');
  expect(list).toBeInTheDocument();
  // 2 of 3: the destructive one is hidden until the user types.
  expect(screen.getAllByRole('option')).toHaveLength(2);
  expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
  expect(input).toHaveAttribute('aria-expanded', 'true');
});

test('a query filters, and the highlight resets to the first row', () => {
  const { input } = setup();
  // Move down twice first: a stale highlight would make Enter run a row that is gone.
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  fireEvent.change(input, { target: { value: 'huong' } });
  const options = screen.getAllByRole('option');
  expect(options).toHaveLength(1);
  expect(options[0]).toHaveAttribute('aria-selected', 'true');
});

test('Up and Down wrap around, and Enter reports the highlighted row', () => {
  const { input, onRun } = setup();
  // Two visible rows. Up from the first wraps to the last.
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onRun).toHaveBeenCalledWith(expect.objectContaining({ id: 'action:help' }));
  onRun.mockClear();
  // Down from the last wraps back to the first. (From index 1 with two rows, one Down is index 0;
  // two Downs would land on `help` again and the assertion below would be wrong.)
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onRun).toHaveBeenCalledWith(expect.objectContaining({ id: 'action:settings' }));
});

test('Enter on an empty list does nothing instead of running the first command', () => {
  const { input, onRun } = setup();
  fireEvent.change(input, { target: { value: 'zzzz' } });
  expect(screen.getByText('palette.empty')).toBeInTheDocument();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onRun).not.toHaveBeenCalled();
});

test('a click runs the row, and the input keeps focus', () => {
  const { input, onRun } = setup();
  fireEvent.mouseDown(screen.getAllByRole('option')[1]);
  expect(onRun).toHaveBeenCalledWith(expect.objectContaining({ id: 'action:help' }));
  // mousedown is handled with preventDefault so the input does not blur before the click ends.
  expect(input).toHaveFocus();
});
```

In `extension/src/manager/Modal.test.tsx` add:

```tsx
test('closing does not steal the focus a child moved on purpose', () => {
  // The opener must be a real focusable element and must hold focus before the modal mounts.
  // Otherwise `previous` is `<body>`, jsdom ignores `body.focus()`, and the unfixed cleanup
  // passes this test too - a pin that cannot fail. Verified: with the unconditional restore,
  // `opener.focus()` runs and steals focus, so the final assertion goes red.
  const opener = document.createElement('button');
  document.body.appendChild(opener);
  opener.focus();
  const { rerender } = render(
    <Modal title="x" onClose={jest.fn()}>
      <button type="button">go</button>
    </Modal>,
  );
  // A command inside the panel moves focus to a different element, then the panel unmounts.
  const outside = document.createElement('button');
  document.body.appendChild(outside);
  outside.focus();
  expect(outside).toHaveFocus();
  rerender(<div />);
  expect(outside).toHaveFocus();
  document.body.removeChild(opener);
  document.body.removeChild(outside);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx jest src/manager/CommandPalette.test.tsx src/manager/Modal.test.tsx`
Expected: FAIL - `Cannot find module './CommandPalette'`, and the Modal test fails because
`document.activeElement` ends up back on the previously focused element.

- [ ] **Step 3: Fix the Modal's focus restore**

`extension/src/manager/Modal.tsx`, replace the cleanup at lines 37-45:

```tsx
  useEffect(() => {
    // Remember the trigger so focus can go back where the user left it. Without the
    // restore, closing the panel dumps focus on <body> and a keyboard user loses their
    // place in the topbar.
    const previous = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    panel?.focus();
    return () => {
      // Only if the focus is still ours. A child that moved focus elsewhere on purpose - the
      // command palette handing it to the topbar search field - would otherwise have it taken
      // straight back on unmount, which is a bug in the primitive, not in the child.
      if (!panel || panel.contains(document.activeElement) || document.activeElement === document.body) {
        previous?.focus?.();
      }
    };
  }, []);
```

- [ ] **Step 4: Write the component**

`extension/src/manager/CommandPalette.tsx`:

```tsx
import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react';
import { useI18n } from '../shared/i18n/I18nProvider';
import { Modal } from './Modal';
import { filterCommands, type Command } from './commands';

export interface CommandPaletteProps {
  commands: Command[];
  onClose: () => void;
  /** The owner closes the palette and then runs the command, so the modal unmounts first. */
  onRun: (command: Command) => void;
}

export function CommandPalette({ commands, onClose, onRun }: CommandPaletteProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();

  const results = useMemo(() => filterCommands(commands, query), [commands, query]);

  // Narrowing the list can leave the highlight past its end, and Enter would then run a row
  // that is no longer rendered.
  useEffect(() => setActive(0), [query]);

  const move = (delta: number) => {
    if (results.length === 0) return;
    setActive((index) => (index + delta + results.length) % results.length);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      move(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      move(-1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = results[active];
      if (chosen) onRun(chosen);
    }
  };

  return (
    <Modal title={t('palette.title')} onClose={onClose}>
      <input
        className="palette-input"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={results.length > 0 ? `${listId}-${active}` : undefined}
        autoFocus
        placeholder={t('palette.placeholder')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {results.length === 0 ? (
        <p className="palette-empty">{t('palette.empty')}</p>
      ) : (
        <ul className="palette-list" role="listbox" id={listId}>
          {results.map((command, index) => (
            <li
              key={command.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              className={index === active ? 'palette-item is-active' : 'palette-item'}
              // mousedown + preventDefault, not click: the input must not blur before the
              // command runs, or the row never receives the focus it just moved.
              onMouseDown={(e) => {
                e.preventDefault();
                onRun(command);
              }}
            >
              <span className="palette-label">{command.label}</span>
              {command.hint ? <span className="palette-hint">{command.hint}</span> : null}
            </li>
          ))}
        </ul>
      )}
      <p className="palette-foot">{t('palette.hint')}</p>
    </Modal>
  );
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx jest src/manager/CommandPalette.test.tsx src/manager/Modal.test.tsx`
Expected: PASS, 6 tests (5 palette + the new Modal one).

- [ ] **Step 6: Prove the two riskiest pins by mutation**

Delete the `useEffect(() => setActive(0), [query])` and run: *a query filters, and the highlight
resets* must fail. Put back the unconditional `previous?.focus?.()` in `Modal.tsx` and run: the
new Modal test must fail. Restore both.

- [ ] **Step 7: Commit**

```bash
git add extension/src/manager/CommandPalette.tsx extension/src/manager/CommandPalette.test.tsx extension/src/manager/Modal.tsx extension/src/manager/Modal.test.tsx
git commit -m "feat(manager): the palette component, and stop the modal stealing focus back"
```

---

### Task 4: Wire it into the manager

**Files:**
- Modify: `extension/src/manager/App.tsx:1-2` (import `useMemo`), `App.tsx:33-52` (state + keydown),
  `App.tsx:104-128` (derive the bound session above the early returns + build the commands),
  `App.tsx:163-299` (render)
- Modify: `extension/src/manager/App.test.tsx`
- Modify: `extension/src/manager/service.ts` (extract `createSession`, so the palette and the rail
  do not each grow its own copy of `SESSION_CREATE`)
- Modify: `extension/src/manager/SessionRail.tsx` (call the extracted `createSession`)

**Interfaces:**
- Consumes: `buildCommands`, `CommandContext` (Task 2), `CommandPalette` (Task 3).
- Produces: `createSession(name: string): Promise<string | null>` in `service.ts`. The palette reuses
  the existing `sendMessage` mocks; no new message type.

- [ ] **Step 1: Write the failing test**

Add to `extension/src/manager/App.test.tsx` (that file already mocks `chrome` through
`(globalThis as any).chrome` and stubs `GET_STATE`/`GET_SESSION`):

```tsx
test('Ctrl+P opens the palette, Enter runs the highlighted command, Escape closes it', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');

  // Not a dialog yet: the palette must not exist before the chord.
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  fireEvent.keyDown(document, { key: 'p', ctrlKey: true });
  const input = await screen.findByRole('combobox');

  // Every session except the active one is offered, plus the actions.
  expect(screen.getAllByRole('option').length).toBeGreaterThan(5);

  // "focus search" hands the other chord to the topbar field. The query is the default locale's
  // copy, folded: the manager opens in Vietnamese, so an English "search in" would match nothing
  // and the palette would never close.
  fireEvent.change(input, { target: { value: 'tim trong phien' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(screen.queryByRole('combobox')).not.toBeInTheDocument());
  expect(document.querySelector('.topbar .search input')).toHaveFocus();

  // And Escape closes without running anything.
  fireEvent.keyDown(document, { key: 'p', ctrlKey: true });
  await screen.findByRole('combobox');
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('combobox')).not.toBeInTheDocument());
});

test('Ctrl+P does not open a second dialog while the settings modal is up', async () => {
  render(<App />);
  await screen.findByText('Backend');
  // The default locale is Vietnamese, so the gear's accessible name is "Cài đặt".
  fireEvent.click(screen.getByRole('button', { name: /cài đặt/i }));
  await screen.findByText(/cài đặt/i);
  fireEvent.keyDown(document, { key: 'p', ctrlKey: true });
  // Cannot use `getByRole('combobox')` here: SettingsPanel's <select>s have that role too, so the
  // query would match the open settings dialog and the assertion would pass for the wrong reason.
  expect(document.querySelector('.palette-input')).toBeNull();
});

test('the palette is deliberately unreachable with no sessions: that state owns its own actions', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: { ...twoSessionsState(), sessions: [] } });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  fireEvent.keyDown(document, { key: 'p', ctrlKey: true });
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx jest src/manager/App.test.tsx`
Expected: FAIL - no `combobox` appears.

- [ ] **Step 3: Extract the shared create path**

The palette's "new session" command and the rail's "+ New session" button must not each grow their
own copy of `SESSION_CREATE` and its response unwrapping.

`extension/src/manager/service.ts`, after `send`:

```ts
/** Creates a session and returns its id, or null when the worker refused. */
export async function createSession(name: string): Promise<string | null> {
  const res = await send({ type: 'SESSION_CREATE', name });
  return res.ok && res.data ? (res.data as { id: string }).id : null;
}
```

`extension/src/manager/SessionRail.tsx`, replace `createNew`'s body and add the import:

```tsx
import { createSession, send } from './service';

  async function createNew() {
    setCreating(true);
    const id = await createSession(t('manager.newSessionName'));
    setCreating(false);
    if (id) onCreated(id);
  }
```

- [ ] **Step 4: Implement the wiring**

In `extension/src/manager/App.tsx`, add the import, the state, the chord and the build, then
render the palette next to the other modals:

```tsx
import { CommandPalette } from './CommandPalette';
import { buildCommands, type Command } from './commands';
import { createSession } from './service';

// `useMemo` joins the existing React import at the top of App.tsx.

// ... inside App(), beside the other useState calls:
  const [paletteOpen, setPaletteOpen] = useState(false);

// ... beside the Ctrl+K effect. Ctrl or Meta, the same chord; skipped while a modal is open,
// because that dialog is the focus trap.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'p' || !(e.ctrlKey || e.metaKey)) return;
      if (document.querySelector('.modal')) return;
      e.preventDefault();
      setPaletteOpen(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

// ... above the early returns, so the hook order never changes. The bound session is derived
// here, not read from the shell's own `liveSessionId`: that one is computed *after* the early
// returns, so a hook placed up here cannot see it.
  const boundSessionId =
    state?.bindings.find((b) => b.windowId === state.currentWindowId)?.sessionId ?? null;

  const paletteCommands = useMemo<Command[]>(
    () =>
      state
        ? buildCommands(
            {
              sessions: state.sessions,
              activeSessionId: activeId,
              liveSessionId: boundSessionId,
              theme: state.settings.theme ?? 'system',
              actions: {
                sync: () => {
                  setSyncing(true);
                  void send({ type: 'CAPTURE_NOW' })
                    .then((res) => {
                      if (res?.ok) toast(t('popup.syncDone'), 'success');
                      else toast(t('popup.syncFailed'), 'error');
                    })
                    .finally(() => {
                      setSyncing(false);
                      void refreshState();
                    });
                },
                closeToSave: () => {
                  const target = boundSessionId ?? activeId;
                  if (target) void send({ type: 'CLOSE_TO_SAVE', sessionId: target });
                },
                newSession: () => {
                  void createSession(t('manager.newSessionName')).then((id) => {
                    if (id) {
                      setActiveId(id);
                      void refreshState();
                    }
                  });
                },
                deleteActiveSession: () => activeId && setDeleteConfirmId(activeId),
                switchSession: (id) => setActiveId(id),
                setTheme: (theme) => void send({ type: 'SET_SETTING', key: 'theme', value: theme }),
                openSettings: () => setSettingsOpen(true),
                openHelp: () => setHelpOpen(true),
                focusSearch: () => searchRef.current?.focus(),
              },
            },
            t,
          )
        : [],
    [state, activeId, boundSessionId, refreshState, t],
  );
```

Then render, beside `{helpOpen && ...}`:

```tsx
      {paletteOpen && (
        <CommandPalette
          commands={paletteCommands}
          onClose={() => setPaletteOpen(false)}
          onRun={(command) => {
            setPaletteOpen(false);
            command.run();
          }}
        />
      )}
```

- [ ] **Step 5: Run the tests**

Run: `npx jest src/manager`
Expected: PASS, including the three new ones and every pre-existing manager test.

- [ ] **Step 6: Prove the guard clause by mutation**

Delete the `if (document.querySelector('.modal')) return;` line and run: the "does not open a
second dialog" test must fail. Put it back.

- [ ] **Step 7: Commit**

```bash
git add extension/src/manager/App.tsx extension/src/manager/App.test.tsx extension/src/manager/service.ts extension/src/manager/SessionRail.tsx
git commit -m "feat(manager): Ctrl+P opens the palette over the manager shell"
```

---

### Task 5: Styles

**Files:**
- Modify: `extension/src/styles.css` (a new block, after the modal styles)

**Interfaces:**
- Consumes: the class names Task 3 renders.
- Produces: `.palette-input`, `.palette-list`, `.palette-item`, `.palette-item.is-active`,
  `.palette-label`, `.palette-hint`, `.palette-empty`, `.palette-foot`.

- [ ] **Step 1: Add the block**

```css
/* ---- command palette ---- */
.palette-input {
  width: 100%; font: inherit; color: var(--ink); background: var(--bg);
  border: 1px solid var(--hairline); border-radius: var(--radius-ctl);
  padding: calc(var(--grid) / 2) var(--grid);
}
/* The focused input is the one place the accent ring is the whole affordance, so it is a real
   2px ring rather than a border colour change the eye can miss. */
.palette-input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.palette-list { list-style: none; margin: var(--grid) 0 0; padding: 0; max-height: 320px; overflow-y: auto; }
.palette-item {
  display: flex; align-items: center; gap: var(--grid);
  padding: calc(var(--grid) / 2) var(--grid);
  border-radius: var(--radius-ctl); cursor: pointer;
}
.palette-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* The hint is secondary information: --muted clears 4.5:1 on --bg and on --accent-soft, which
   is what the active row uses, so it is legible in both states. */
.palette-hint { color: var(--muted); font-size: 12px; font-family: var(--font-mono); flex: none; }
.palette-item.is-active { background: var(--accent-soft); }
/* --accent-ink, not --accent: this row carries text, and --accent on --accent-soft is 3.23:1. */
.palette-item.is-active .palette-label, .palette-item.is-active .palette-hint { color: var(--accent-ink); }
.palette-empty, .palette-foot { color: var(--muted); font-size: 12px; margin: var(--grid) 0 0; }
```

- [ ] **Step 2: Verify the stylesheet guard still passes**

Run: `npx jest src/styles.test.ts`
Expected: PASS. Nothing here hardcodes a hex, so the dark-mode guard has nothing to add - which is
the point of using tokens.

- [ ] **Step 3: Commit**

```bash
git add extension/src/styles.css
git commit -m "style(manager): the palette, on the existing tokens"
```

---

### Task 6: HelpPanel copy and the Playwright proof

**Files:**
- Modify: `extension/src/shared/i18n/messages.ts` (one `help.*` key)
- Modify: `extension/src/manager/HelpPanel.tsx`
- Create: `extension/e2e/palette.spec.ts`

**Interfaces:**
- Consumes: the shipped palette. `modifierKeyLabel()` from `../shared/platform` for the copy.
- Produces: the E2E spec the round is verified with.

- [ ] **Step 1: Add the help key and the row**

Add `help.palette` to both catalogs - en: `Everything from the keyboard: {key} P opens the command palette`,
vi: `Mọi thứ bằng bàn phím: {key} P mở bảng lệnh` - and render one `<dd>` in `HelpPanel.tsx`
through `t('help.palette', { key: modifierKeyLabel() })`, next to the existing capture row. The
help panel is the only place in the UI that documents a chord, so a new chord has to be written
down or it does not exist.

- [ ] **Step 2: Write the E2E**

`extension/e2e/palette.spec.ts`, following the shape of `e2e/responsive.spec.ts`: register a user,
create one session, launch the persistent context against `dist` with a fresh `mkdtemp`, log in
through the popup page, then open the manager page.

```ts
test('Ctrl+P opens the palette, a Vietnamese query finds the command, and Enter hands over the other chord', async () => {
  // palette opens
  await manager.keyboard.press('Control+P');
  await expect(manager.getByRole('combobox')).toBeVisible();
  expect(await manager.getByRole('option').count()).toBeGreaterThan(5);

  // "cai dat" -> "Cài đặt" with the diacritics typed nowhere
  await manager.getByRole('combobox').fill('cai dat');
  await expect(manager.getByRole('option')).toHaveCount(1);

  // Enter runs it: the settings modal opens
  await manager.keyboard.press('Enter');
  await expect(manager.locator('.modal-title')).toBeVisible();

  // Escape closes, and the chord works again
  await manager.keyboard.press('Escape');
  await manager.keyboard.press('Control+P');
  await expect(manager.getByRole('combobox')).toBeVisible();
});
```

- [ ] **Step 3: Run it**

Run: `npm run build && npx playwright test e2e/palette.spec.ts`
Expected: PASS.

- [ ] **Step 4: Prove the pin by mutation**

Change the fold in `matchScore.ts` to a no-op, rebuild, and re-run: the `cai dat` step must fail.
Restore it, rebuild, confirm green. A matcher that only worked for ASCII would pass every unit
test in Task 1 and fail here, which is why this step exists.

- [ ] **Step 5: Full verification**

```bash
npx tsc --noEmit
npx jest
npm run build
npx playwright test
```

From the repo root:

```bash
node scripts/check-english.mjs
node scripts/check-english.test.mjs
```

Expected: `tsc` clean, jest 297 + 23 new unit tests (7 matcher + 7 commands + 6 palette/Modal + 3 App), Playwright 6/6, guard clean.

- [ ] **Step 6: Commit**

```bash
git add extension/src/shared/i18n/messages.ts extension/src/manager/HelpPanel.tsx extension/e2e/palette.spec.ts
git commit -m "feat(manager): document the palette chord, and prove it in a real browser"
```

---

## Done means

- `Ctrl/Cmd+P` opens a palette; `Ctrl/Cmd+K` still focuses the topbar search.
- Every command runs through an existing message type - `git diff --stat` on the backend is empty.
- The matcher folds diacritics, and an ASCII-only matcher fails the E2E.
- The modal does not steal focus back from a command that moved it.
- Both catalogs carry every `palette.*` key, and `tsc` proves it.
- Nothing in the new CSS hardcodes a colour.
- Every pin in this plan was proved by mutation, per the 2026-10-01 lesson.

import { buildCommands, filterCommands, type CommandContext, type TFn } from './commands';
import type { MessageKey } from '../shared/i18n/messages';
import { translate, type Params } from '../shared/i18n/translate';
import type { SessionMeta } from '../shared/protocol';

// Keys, never English: the default locale is Vietnamese, so a test that matched copy would pass
// for the wrong reason (see the five popup assertions that did exactly that).
const t = ((key: MessageKey) => key) as TFn;

const sessions: SessionMeta[] = [
  { id: 's1', name: 'Docker debugging', updatedAt: 1, tabCount: 12, groupCount: 2 },
  { id: 's2', name: 'Research', updatedAt: 2, tabCount: 400, groupCount: 9 },
];

const actions = () => ({
  sync: jest.fn(),
  closeToSave: jest.fn(),
  newSession: jest.fn(),
  deleteActiveSession: jest.fn(),
  switchSession: jest.fn(),
  focusSearch: jest.fn(),
  setTheme: jest.fn(),
  openSettings: jest.fn(),
  openHelp: jest.fn(),
  openMaintenance: jest.fn(),
  exportSession: jest.fn(),
  importSession: jest.fn(),
  sortSession: jest.fn(),
  ungroupWindow: jest.fn(),
  groupWindow: jest.fn(),
  openSavings: jest.fn(),
});

// `activeSessionId` is null by default so every session in the fixture is listed; the one test that
// cares about the "already open" rule passes an override. With a non-null default, `session:s1`
// would be absent and the tests that assert on it could not be written at all.
const ctx = (over: Partial<CommandContext> = {}): CommandContext => ({
  sessions,
  activeSessionId: null,
  liveSessionId: 's2',
  theme: 'light',
  actions: actions(),
  ...over,
});

const byId = (list: ReturnType<typeof buildCommands>, id: string) => list.find((c) => c.id === id)!;
test('the palette offers ungrouping and grouping the open window', () => {
  const a = { ...actions(), ungroupWindow: jest.fn(), groupWindow: jest.fn() };
  const list = buildCommands(ctx({ actions: a }), t);
  expect(byId(list, 'action:ungroup-window').label).toBe('palette.ungroupWindow');
  byId(list, 'action:ungroup-window').run();
  byId(list, 'action:group-window').run();
  expect(a.ungroupWindow).toHaveBeenCalledTimes(1);
  expect(a.groupWindow).toHaveBeenCalledTimes(1);
});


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
  // "settings" matches the catalog key the label carries under the test's `t`; the diacritic
  // case is pinned in matchScore.test.ts and exercised against the real catalog in the palette
  // E2E, because a key-returning `t` has no Vietnamese to fold.
  expect(filterCommands(list, 'settings').map((c) => c.id)).toEqual(['action:settings']);
  expect(filterCommands(list, 'docker').map((c) => c.id)).toEqual(['session:s1']);
  expect(filterCommands(list, 'nothing here at all')).toEqual([]);
});

/**
 * The E2E types "cai dat" and asserts exactly one row comes back. That assertion is only
 * meaningful if the shipped catalog really produces exactly one row, and a key-returning `t`
 * has no Vietnamese in it to fold - so the fixture here is the real translator plus the same
 * single session the browser spec creates. A wrong count would otherwise be discovered by a
 * three-minute browser run instead of in a second.
 *
 * It is the one assertion that needs both halves at once: a matcher that only folded ASCII
 * would return nothing, and the gear's English label with no `settings.title` keyword would
 * also return nothing.
 */
test("the E2E's own queries match exactly one command against the real catalog", () => {
  const realT: TFn = (key, params) => translate('vi', key, params);
  const list = buildCommands(
    ctx({ sessions: [{ id: 's1', name: 'Main', updatedAt: 1, tabCount: 3, groupCount: 1 }] }),
    realT,
  );
  // Both queries are typed in the browser spec with `toHaveCount(1)`, so the counts are pinned
  // here rather than discovered by a three-minute run.
  expect(filterCommands(list, 'cai dat').map((c) => c.id)).toEqual(['action:settings']);
  expect(filterCommands(list, 'tim trong phien').map((c) => c.id)).toEqual(['action:search']);
  // The maintenance command's vi label folds to "bao tri" - pinned here for the
  // same reason: the panel itself is reached from the topbar too, so a matcher regression
  // would only show up as a mysteriously missing palette row.
  expect(filterCommands(list, 'bao tri').map((c) => c.id)).toEqual(['action:maintenance']);
});

test('export and import are palette commands that call their action', () => {
  const a = actions();
  const list = buildCommands(ctx({ actions: a }), t);
  expect(byId(list, 'action:export-session').label).toBe('palette.exportSession');
  expect(byId(list, 'action:import-session').label).toBe('palette.importSession');
  byId(list, 'action:export-session').run();
  byId(list, 'action:import-session').run();
  expect(a.exportSession).toHaveBeenCalledTimes(1);
  expect(a.importSession).toHaveBeenCalledTimes(1);
});
test('the palette offers sorting the open window', () => {
  const a = actions();
  const list = buildCommands(ctx({ actions: a }), t);
  expect(byId(list, 'action:sort-session').label).toBe('palette.sortSession');
  byId(list, 'action:sort-session').run();
  expect(a.sortSession).toHaveBeenCalled();
});
test('the savings dashboard is reachable from the palette', () => {
  const a = actions();
  const list = buildCommands(ctx({ actions: a }), t);
  expect(byId(list, 'action:savings').label).toBe('palette.savings');
  byId(list, 'action:savings').run();
  expect(a.openSavings).toHaveBeenCalled();
});
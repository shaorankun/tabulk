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
  sync: jest.fn(),
  closeToSave: jest.fn(),
  newSession: jest.fn(),
  deleteActiveSession: jest.fn(),
  switchSession: jest.fn(),
  focusSearch: jest.fn(),
  setTheme: jest.fn(),
  openSettings: jest.fn(),
  openHelp: jest.fn(),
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

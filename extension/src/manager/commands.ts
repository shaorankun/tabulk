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
  openMaintenance: () => void;
  /** Hands focus to the topbar search, which is the other chord. */
  focusSearch: () => void;
  exportSession: () => void;
  importSession: () => void;
  sortSession: () => void;
  ungroupWindow: () => void;
  groupWindow: () => void;
  openSavings: () => void;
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
    { id: 'action:export-session', label: t('palette.exportSession'), run: actions.exportSession },
    { id: 'action:import-session', label: t('palette.importSession'), run: actions.importSession },
    { id: 'action:sort-session', label: t('palette.sortSession'), run: actions.sortSession },
    { id: 'action:ungroup-window', label: t('palette.ungroupWindow'), run: actions.ungroupWindow },
    { id: 'action:group-window', label: t('palette.groupWindow'), run: actions.groupWindow },
    { id: 'action:savings', label: t('palette.savings'), run: actions.openSavings },
    ...THEMES.map((theme) => ({
      id: `action:theme:${theme.value}` as const,
      label: t(theme.key),
      hint: ctx.theme === theme.value ? t('palette.themeCurrent') : undefined,
      run: () => actions.setTheme(theme.value),
    })),
    {
      id: 'action:settings',
      label: t('manager.settings'),
      // The gear's label is deliberately the English word ("Settings" in every locale), but the
      // dialog it opens is titled `settings.title`, which is Vietnamese. Without this keyword a
      // user typing "cai dat" - the name the app itself shows two seconds later - finds nothing.
      keywords: t('settings.title'),
      run: actions.openSettings,
    },
    { id: 'action:help', label: t('manager.helpTitle'), run: actions.openHelp },
    { id: 'action:maintenance', label: t('palette.maintenance'), run: actions.openMaintenance },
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

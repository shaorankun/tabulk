export type SwatchColor =
  | 'grey'
  | 'blue'
  | 'red'
  | 'yellow'
  | 'green'
  | 'pink'
  | 'purple'
  | 'cyan'
  | 'orange';

export interface PreviewTab {
  id: string;
  title: string;
  domain: string;
  mb: number;
  open: boolean;
  keep: boolean;
}

export interface PreviewGroup {
  id: string;
  name: string;
  color: SwatchColor;
  tabs: PreviewTab[];
}

export interface PreviewSession {
  id: string;
  bin: string;
  name: string;
  groups: PreviewGroup[];
}

export interface DailySavingPoint {
  label: string;
  closedMb: number;
  suspendedMb: number;
}

export interface UndoSnapshot {
  sessions: PreviewSession[];
  daily: DailySavingPoint[];
  totalSavedMb: number;
}

export interface PreviewState {
  sessions: PreviewSession[];
  selectedSessionId: string;
  loadedSessionId: string;
  daily: DailySavingPoint[];
  totalSavedMb: number;
  undo: UndoSnapshot | null;
}

function cloneSessions(sessions: PreviewSession[]): PreviewSession[] {
  return sessions.map((s) => ({
    ...s,
    groups: s.groups.map((g) => ({
      ...g,
      tabs: g.tabs.map((t) => ({ ...t })),
    })),
  }));
}

function cloneDaily(daily: DailySavingPoint[]): DailySavingPoint[] {
  return daily.map((d) => ({ ...d }));
}

function snapshot(state: PreviewState): UndoSnapshot {
  return {
    sessions: cloneSessions(state.sessions),
    daily: cloneDaily(state.daily),
    totalSavedMb: state.totalSavedMb,
  };
}

export function createInitialPreviewState(): PreviewState {
  return {
    selectedSessionId: 'research',
    loadedSessionId: 'research',
    totalSavedMb: 2480,
    undo: null,
    daily: [
      { label: 'D-6', closedMb: 180, suspendedMb: 140 },
      { label: 'D-5', closedMb: 260, suspendedMb: 110 },
      { label: 'D-4', closedMb: 140, suspendedMb: 220 },
      { label: 'D-3', closedMb: 320, suspendedMb: 180 },
      { label: 'D-2', closedMb: 210, suspendedMb: 150 },
      { label: 'D-1', closedMb: 290, suspendedMb: 160 },
      { label: 'Today', closedMb: 140, suspendedMb: 180 },
    ],
    sessions: [
      {
        id: 'research',
        bin: '01',
        name: 'Research',
        groups: [
          {
            id: 'g-ext',
            name: 'Extensions Docs',
            color: 'blue',
            tabs: [
              { id: 't1', title: 'Chrome tabGroups API reference', domain: 'developer.chrome.com', mb: 90, open: true, keep: false },
              { id: 't2', title: 'Manifest V3 service worker lifecycle', domain: 'developer.chrome.com', mb: 90, open: true, keep: true },
              { id: 't3', title: 'Vite build guide for static sites', domain: 'vitejs.dev', mb: 90, open: true, keep: false },
            ],
          },
          {
            id: 'g-design',
            name: 'Interface & Motion',
            color: 'orange',
            tabs: [
              { id: 't4', title: 'Tool crib layout draft', domain: 'figma.com', mb: 220, open: true, keep: true },
              { id: 't5', title: 'CSS contrast & token notes', domain: 'notion.so', mb: 220, open: false, keep: true },
              { id: 't6', title: 'Keyboard-first palette demo', domain: 'youtube.com', mb: 320, open: true, keep: false },
            ],
          },
        ],
      },
      {
        id: 'backend',
        bin: '02',
        name: 'Backend',
        groups: [
          {
            id: 'g-pg',
            name: 'Postgres & Vectors',
            color: 'green',
            tabs: [
              { id: 't7', title: 'pgvector cosine distance operator', domain: 'github.com', mb: 140, open: false, keep: true },
              { id: 't8', title: 'PostgreSQL 16 indexing docs', domain: 'postgresql.org', mb: 90, open: false, keep: false },
            ],
          },
          {
            id: 'g-api',
            name: 'NestJS API',
            color: 'purple',
            tabs: [
              { id: 't9', title: 'Guards and execution context', domain: 'docs.nestjs.com', mb: 90, open: false, keep: false },
              { id: 't10', title: 'Queue worker retry patterns', domain: 'stackoverflow.com', mb: 140, open: false, keep: false },
            ],
          },
        ],
      },
      {
        id: 'reading',
        bin: '03',
        name: 'Reading',
        groups: [
          {
            id: 'g-read',
            name: 'Longform',
            color: 'cyan',
            tabs: [
              { id: 't11', title: 'Local-first software notes', domain: 'inkandswitch.com', mb: 90, open: false, keep: true },
              { id: 't12', title: 'Building calm developer tools', domain: 'github.com', mb: 140, open: false, keep: false },
            ],
          },
        ],
      },
    ],
  };
}

export function countSessionTabs(session: PreviewSession): { total: number; open: number } {
  let total = 0;
  let open = 0;
  for (const g of session.groups) {
    for (const t of g.tabs) {
      total += 1;
      if (t.open) open += 1;
    }
  }
  return { total, open };
}

export function loadPreviewSession(state: PreviewState, sessionId: string): PreviewState {
  if (sessionId === state.loadedSessionId) {
    return { ...state, selectedSessionId: sessionId };
  }
  const sessions = cloneSessions(state.sessions);
  for (const s of sessions) {
    for (const g of s.groups) {
      for (const t of g.tabs) {
        t.open = s.id === sessionId;
      }
    }
  }
  return {
    ...state,
    sessions,
    selectedSessionId: sessionId,
    loadedSessionId: sessionId,
    undo: snapshot(state),
  };
}

export function closeToSaveSession(
  state: PreviewState,
  sessionId: string,
): { next: PreviewState; closedCount: number; savedMb: number } {
  const prev = snapshot(state);
  const sessions = cloneSessions(state.sessions);
  const target = sessions.find((s) => s.id === sessionId);
  if (!target) return { next: state, closedCount: 0, savedMb: 0 };

  let closedCount = 0;
  let savedMb = 0;
  for (const g of target.groups) {
    for (const t of g.tabs) {
      if (t.open) {
        t.open = false;
        closedCount += 1;
        savedMb += t.mb;
      }
    }
  }
  if (closedCount === 0) return { next: state, closedCount: 0, savedMb: 0 };

  const daily = cloneDaily(state.daily);
  const today = daily[daily.length - 1];
  today.closedMb += savedMb;

  return {
    next: {
      ...state,
      sessions,
      daily,
      totalSavedMb: state.totalSavedMb + savedMb,
      undo: prev,
    },
    closedCount,
    savedMb,
  };
}

export function restoreMissingTabs(
  state: PreviewState,
  sessionId: string,
): { next: PreviewState; restoredCount: number } {
  const prev = snapshot(state);
  const sessions = cloneSessions(state.sessions);
  const target = sessions.find((s) => s.id === sessionId);
  if (!target) return { next: state, restoredCount: 0 };

  let restoredCount = 0;
  let reversedMb = 0;
  for (const g of target.groups) {
    for (const t of g.tabs) {
      if (!t.open) {
        t.open = true;
        restoredCount += 1;
        reversedMb += t.mb;
      }
    }
  }
  if (restoredCount === 0) return { next: state, restoredCount: 0 };

  const daily = cloneDaily(state.daily);
  const today = daily[daily.length - 1];
  today.closedMb = Math.max(0, today.closedMb - reversedMb);

  return {
    next: {
      ...state,
      sessions,
      daily,
      totalSavedMb: Math.max(0, state.totalSavedMb - reversedMb),
      undo: prev,
    },
    restoredCount,
  };
}

export function toggleTabKeep(
  state: PreviewState,
  sessionId: string,
  tabId: string,
): PreviewState {
  const sessions = cloneSessions(state.sessions);
  const session = sessions.find((s) => s.id === sessionId);
  if (!session) return state;
  for (const g of session.groups) {
    for (const t of g.tabs) {
      if (t.id === tabId) {
        t.keep = !t.keep;
        return { ...state, sessions };
      }
    }
  }
  return state;
}

export function undoLastPreviewAction(state: PreviewState): PreviewState {
  if (!state.undo) return state;
  return {
    ...state,
    sessions: state.undo.sessions,
    daily: state.undo.daily,
    totalSavedMb: state.undo.totalSavedMb,
    undo: null,
  };
}

export function computeTopDomains(sessions: PreviewSession[]): { domain: string; mb: number }[] {
  const map = new Map<string, number>();
  for (const s of sessions) {
    for (const g of s.groups) {
      for (const t of g.tabs) {
        if (!t.open) {
          map.set(t.domain, (map.get(t.domain) ?? 0) + t.mb);
        }
      }
    }
  }
  return [...map.entries()]
    .map(([domain, mb]) => ({ domain, mb }))
    .sort((a, b) => b.mb - a.mb || a.domain.localeCompare(b.domain))
    .slice(0, 4);
}

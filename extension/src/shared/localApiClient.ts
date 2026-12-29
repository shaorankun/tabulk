import type { ApiClient, ApiError, SplitResult, SyncMergeResult } from './apiClient';
import { MAX_IMPORT_BYTES } from './exportFile';
import type { SessionMeta } from './protocol';
import type {
  BackendGroup,
  BackendSession,
  BackendTab,
  CapturedTab,
  OperationRecord,
  SavingsDaily,
  SavingsEvent,
  SavingsSummary,
  SearchHit,
} from './types';

export const LOCAL_DB_KEY = 'tabulkLocalDb';

const MAX_OPERATIONS = 200;
const MAX_SAVINGS_EVENTS = 50_000;
const MAX_IMPORT_GROUPS = 500;
const MAX_IMPORT_TABS = 20_000;
const MAX_FAVICON_LEN = 2048;

interface StoredSavingsEvent extends SavingsEvent {
  reversed: boolean;
}

interface LocalDb {
  version: 1;
  sessions: BackendSession[];
  operations: OperationRecord[];
  savingsEvents: StoredSavingsEvent[];
}

function emptyDb(): LocalDb {
  return { version: 1, sessions: [], operations: [], savingsEvents: [] };
}

function newId(prefix: string): string {
  const rand =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

function apiError(kind: ApiError['kind'], message: string, status?: number): ApiError & Error {
  const e = new Error(message) as ApiError & Error;
  e.kind = kind;
  if (status !== undefined) e.status = status;
  return e;
}

function isHttpUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function sanitizeFavIcon(url: unknown): string | undefined {
  if (typeof url !== 'string' || url.length === 0 || url.length > MAX_FAVICON_LEN) return undefined;
  return isHttpUrl(url) ? url : undefined;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function dateBucket(epochMs: number, tzOffsetMinutes: number): string {
  const shifted = new Date(epochMs + tzOffsetMinutes * 60_000);
  return shifted.toISOString().slice(0, 10);
}

let dbChain: Promise<unknown> = Promise.resolve();

function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = dbChain.then(fn);
  dbChain = next.catch(() => undefined);
  return next;
}

async function readDb(): Promise<LocalDb> {
  const raw = (await chrome.storage.local.get(LOCAL_DB_KEY))[LOCAL_DB_KEY] as
    | Partial<LocalDb>
    | undefined;
  if (!raw || typeof raw !== 'object') return emptyDb();
  return {
    version: 1,
    sessions: Array.isArray(raw.sessions) ? raw.sessions : [],
    operations: Array.isArray(raw.operations) ? raw.operations : [],
    savingsEvents: Array.isArray(raw.savingsEvents) ? raw.savingsEvents : [],
  };
}

async function writeDb(db: LocalDb): Promise<void> {
  await chrome.storage.local.set({ [LOCAL_DB_KEY]: db });
}

function recordOp(db: LocalDb, kind: OperationRecord['kind'], payload: unknown): void {
  const op: OperationRecord = {
    id: newId('op'),
    kind,
    payload,
    undone: false,
    undoneAt: null,
    createdAt: new Date().toISOString(),
  };
  db.operations = [op, ...db.operations].slice(0, MAX_OPERATIONS);
}

function normalizePositions(tabs: BackendTab[]): void {
  tabs.forEach((t, i) => {
    t.position = i;
  });
}

function findGroupLocation(
  db: LocalDb,
  groupId: string,
): { session: BackendSession; group: BackendGroup; groupIndex: number } | null {
  for (const session of db.sessions) {
    const groupIndex = session.groups.findIndex((g) => g.id === groupId);
    if (groupIndex !== -1) {
      return { session, group: session.groups[groupIndex], groupIndex };
    }
  }
  return null;
}

function findTabLocation(
  db: LocalDb,
  tabId: string,
): { session: BackendSession; group: BackendGroup; tab: BackendTab; tabIndex: number } | null {
  for (const session of db.sessions) {
    for (const group of session.groups) {
      const tabIndex = group.tabs.findIndex((t) => t.id === tabId);
      if (tabIndex !== -1) {
        return { session, group, tab: group.tabs[tabIndex], tabIndex };
      }
    }
  }
  return null;
}

function splitByKeyword(tabs: BackendTab[]): { targets: BackendTab[]; groupName: string | null } {
  if (tabs.length < 2) {
    throw apiError('server', 'Not enough tabs to split (need >= 2)', 409);
  }
  const stop = new Set([
    'the', 'and', 'for', 'with', 'this', 'that', 'from', 'how', 'what', 'why',
    'when', 'where', 'your', 'you', 'our', 'not', 'are', 'was', 'get', 'use',
    'top', 'guide', 'docs', 'schema',
  ]);
  const freq = new Map<string, number>();
  for (const t of tabs) {
    for (const tok of t.title.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
      if (tok.length >= 3 && !stop.has(tok)) freq.set(tok, (freq.get(tok) ?? 0) + 1);
    }
  }
  let key = '';
  let best = 0;
  for (const [token, count] of freq) {
    if (count > best) {
      best = count;
      key = token;
    }
  }
  let moved: BackendTab[] = [];
  if (key) {
    moved = tabs.filter((t) => t.title.toLowerCase().includes(key));
  }
  if (moved.length === 0 || moved.length >= tabs.length) {
    moved = tabs.slice(Math.ceil(tabs.length / 2));
    key = '';
  }
  return { targets: moved, groupName: key || null };
}

export function createLocalApiClient(): ApiClient {
  return {
    async login() {
      return 'local';
    },
    async register() {
      return 'local';
    },

    getSessions: () =>
      withLock(async (): Promise<SessionMeta[]> => {
        const db = await readDb();
        return [...db.sessions]
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .map((s) => ({
            id: s.id,
            name: s.name,
            updatedAt: s.updatedAt,
            groupCount: s.groups.length,
            tabCount: s.groups.reduce((sum, g) => sum + g.tabs.length, 0),
          }));
      }),

    getSession: (_token, id) =>
      withLock(async (): Promise<BackendSession> => {
        const db = await readDb();
        const session = db.sessions.find((s) => s.id === id);
        if (!session) throw apiError('server', 'Session not found', 404);
        return clone(session);
      }),

    createSession: (_token, name) =>
      withLock(async () => {
        const db = await readDb();
        const session: BackendSession = {
          id: newId('ses'),
          name: name.trim() || 'Untitled',
          updatedAt: Date.now(),
          groups: [],
        };
        db.sessions.unshift(session);
        await writeDb(db);
        return { id: session.id };
      }),

    renameSession: (_token, id, name) =>
      withLock(async () => {
        const db = await readDb();
        const session = db.sessions.find((s) => s.id === id);
        if (!session) throw apiError('server', 'Session not found', 404);
        session.name = name;
        session.updatedAt = Date.now();
        await writeDb(db);
        return clone(session);
      }),

    deleteSession: (_token, id) =>
      withLock(async () => {
        const db = await readDb();
        const idx = db.sessions.findIndex((s) => s.id === id);
        if (idx === -1) throw apiError('server', 'Session not found', 404);
        const [removed] = db.sessions.splice(idx, 1);
        recordOp(db, 'session-delete', { session: clone(removed) });
        await writeDb(db);
      }),

    syncMerge: (_token, sessionId, tabs: CapturedTab[]) =>
      withLock(async (): Promise<SyncMergeResult> => {
        const db = await readDb();
        const session = db.sessions.find((s) => s.id === sessionId);
        if (!session) throw apiError('server', 'Session not found', 404);

        const ensureGroup = (name: string): BackendGroup => {
          let group = session.groups.find((g) => g.name === name);
          if (!group) {
            group = { id: newId('grp'), name, tabs: [] };
            session.groups.push(group);
          }
          return group;
        };

        let added = 0;
        let duplicates = 0;
        for (const incoming of tabs) {
          if (!isHttpUrl(incoming.url)) continue;
          const groupName = incoming.groupTitle?.trim() || 'Synced';
          const favIconUrl = sanitizeFavIcon(incoming.favIconUrl);

          let foundGroup: BackendGroup | null = null;
          let foundTab: BackendTab | null = null;
          for (const g of session.groups) {
            const match = g.tabs.find((t) => t.url === incoming.url);
            if (match) {
              foundGroup = g;
              foundTab = match;
              break;
            }
          }

          if (foundTab && foundGroup) {
            duplicates += 1;
            if (incoming.title) foundTab.title = incoming.title;
            if (favIconUrl) foundTab.favIconUrl = favIconUrl;
            if (incoming.lastAccessedAt) {
              foundTab.lastAccessedAt = incoming.lastAccessedAt;
              foundTab.accessCount = (foundTab.accessCount ?? 0) + 1;
            }
            if (incoming.groupTitle !== undefined && foundGroup.name !== groupName) {
              foundGroup.tabs = foundGroup.tabs.filter((t) => t.id !== foundTab!.id);
              normalizePositions(foundGroup.tabs);
              const target = ensureGroup(groupName);
              foundTab.groupId = target.id;
              foundTab.position = target.tabs.length;
              target.tabs.push(foundTab);
            }
          } else {
            const target = ensureGroup(groupName);
            const tab: BackendTab = {
              id: newId('tab'),
              title: incoming.title || incoming.url,
              url: incoming.url,
              ...(favIconUrl ? { favIconUrl } : {}),
              groupId: target.id,
              lastAccessedAt: incoming.lastAccessedAt ?? null,
              accessCount: incoming.lastAccessedAt ? 1 : 0,
              position: target.tabs.length,
            };
            target.tabs.push(tab);
            added += 1;
          }
        }

        session.updatedAt = Date.now();
        await writeDb(db);
        const total = session.groups.reduce((sum, g) => sum + g.tabs.length, 0);
        return { added, duplicates, total };
      }),

    search: (_token, { q, sessionId, since, until }) =>
      withLock(async (): Promise<SearchHit[]> => {
        const db = await readDb();
        const needle = q.trim().toLowerCase();
        if (!needle) return [];
        const sinceMs = since ? new Date(since).getTime() : null;
        const untilMs = until ? new Date(until).getTime() : null;
        if (sinceMs !== null && untilMs !== null && sinceMs > untilMs) {
          throw apiError('server', 'since must not be later than until', 400);
        }

        const sessions = sessionId ? db.sessions.filter((s) => s.id === sessionId) : db.sessions;
        const hits: { hit: SearchHit; accessedAt: number }[] = [];
        for (const s of sessions) {
          for (const g of s.groups) {
            for (const t of g.tabs) {
              const titleMatch = t.title.toLowerCase().includes(needle);
              const urlMatch = t.url.toLowerCase().includes(needle);
              if (!titleMatch && !urlMatch) continue;
              const accessedAt = t.lastAccessedAt ? new Date(t.lastAccessedAt).getTime() : -1;
              if (sinceMs !== null && (accessedAt < 0 || accessedAt < sinceMs)) continue;
              if (untilMs !== null && (accessedAt < 0 || accessedAt > untilMs)) continue;
              hits.push({
                hit: {
                  id: t.id,
                  title: t.title,
                  url: t.url,
                  sessionId: s.id,
                  sessionName: s.name,
                },
                accessedAt,
              });
            }
          }
        }
        return hits
          .sort((a, b) => b.accessedAt - a.accessedAt)
          .slice(0, 10)
          .map((x) => x.hit);
      }),

    createGroup: (_token, sessionId, name) =>
      withLock(async () => {
        const db = await readDb();
        const session = db.sessions.find((s) => s.id === sessionId);
        if (!session) throw apiError('server', 'Session not found', 404);
        const group: BackendGroup = { id: newId('grp'), name, tabs: [] };
        session.groups.push(group);
        session.updatedAt = Date.now();
        await writeDb(db);
        return { id: group.id };
      }),

    renameGroup: (_token, id, name) =>
      withLock(async () => {
        const db = await readDb();
        const found = findGroupLocation(db, id);
        if (!found) throw apiError('server', 'Group not found', 404);
        found.group.name = name;
        found.session.updatedAt = Date.now();
        await writeDb(db);
      }),

    deleteGroup: (_token, id) =>
      withLock(async () => {
        const db = await readDb();
        const found = findGroupLocation(db, id);
        if (!found) throw apiError('server', 'Group not found', 404);
        const [removed] = found.session.groups.splice(found.groupIndex, 1);
        recordOp(db, 'group-delete', {
          sessionId: found.session.id,
          group: clone(removed),
          index: found.groupIndex,
        });
        found.session.updatedAt = Date.now();
        await writeDb(db);
      }),

    createTab: (_token, groupId, title, url) =>
      withLock(async () => {
        if (!isHttpUrl(url)) throw apiError('server', 'Invalid URL', 400);
        const db = await readDb();
        const found = findGroupLocation(db, groupId);
        if (!found) throw apiError('server', 'Group not found', 404);
        const tab: BackendTab = {
          id: newId('tab'),
          title: title || url,
          url,
          groupId,
          lastAccessedAt: null,
          accessCount: 0,
          position: found.group.tabs.length,
        };
        found.group.tabs.push(tab);
        found.session.updatedAt = Date.now();
        await writeDb(db);
        return { id: tab.id };
      }),

    deleteTab: (_token, id, source) =>
      withLock(async () => {
        const db = await readDb();
        const found = findTabLocation(db, id);
        if (!found) throw apiError('server', 'Tab not found', 404);
        const [removed] = found.group.tabs.splice(found.tabIndex, 1);
        normalizePositions(found.group.tabs);
        if (source !== 'cleanup') {
          recordOp(db, 'tab-delete', {
            sessionId: found.session.id,
            groupId: found.group.id,
            tab: clone(removed),
            index: found.tabIndex,
          });
        }
        found.session.updatedAt = Date.now();
        await writeDb(db);
      }),

    moveTab: (_token, id, groupId, position) =>
      withLock(async () => {
        const db = await readDb();
        const source = findTabLocation(db, id);
        if (!source) throw apiError('server', 'Tab not found', 404);
        const dest = findGroupLocation(db, groupId);
        if (!dest) throw apiError('server', 'Group not found', 404);

        const [tab] = source.group.tabs.splice(source.tabIndex, 1);
        normalizePositions(source.group.tabs);
        tab.groupId = dest.group.id;
        const insertAt =
          position == null
            ? dest.group.tabs.length
            : Math.max(0, Math.min(position, dest.group.tabs.length));
        dest.group.tabs.splice(insertAt, 0, tab);
        normalizePositions(dest.group.tabs);

        source.session.updatedAt = Date.now();
        dest.session.updatedAt = Date.now();
        await writeDb(db);
        return clone(tab);
      }),

    reorderGroup: (_token, groupId, tabIds) =>
      withLock(async () => {
        const db = await readDb();
        const found = findGroupLocation(db, groupId);
        if (!found) throw apiError('server', 'Group not found', 404);
        const byId = new Map(found.group.tabs.map((t) => [t.id, t]));
        if (
          new Set(tabIds).size !== tabIds.length ||
          tabIds.length !== found.group.tabs.length ||
          !tabIds.every((id) => byId.has(id))
        ) {
          throw apiError('server', 'order-mismatch', 400);
        }
        found.group.tabs = tabIds.map((id, i) => ({ ...byId.get(id)!, position: i }));
        found.session.updatedAt = Date.now();
        await writeDb(db);
      }),

    splitGroup: (_token, _sessionId, groupId) =>
      withLock(async (): Promise<SplitResult> => {
        const db = await readDb();
        const found = findGroupLocation(db, groupId);
        if (!found) throw apiError('server', 'Group not found', 404);
        const plan = splitByKeyword(found.group.tabs);
        const movingIds = new Set(plan.targets.map((t) => t.id));
        const newGroup: BackendGroup = {
          id: newId('grp'),
          name: plan.groupName || `Split ${found.session.groups.length + 1}`,
          tabs: [],
        };
        const movedTabs = found.group.tabs.filter((t) => movingIds.has(t.id));
        found.group.tabs = found.group.tabs.filter((t) => !movingIds.has(t.id));
        normalizePositions(found.group.tabs);
        newGroup.tabs = movedTabs.map((t, i) => ({ ...t, groupId: newGroup.id, position: i }));
        found.session.groups.push(newGroup);
        recordOp(db, 'split', {
          sessionId: found.session.id,
          originalGroupId: found.group.id,
          createdGroupIds: [newGroup.id],
          movedTabIds: movedTabs.map((t) => t.id),
        });
        found.session.updatedAt = Date.now();
        await writeDb(db);
        return {
          session: clone(found.session),
          mode: 'keyword',
          groupsCreated: 1,
        };
      }),

    getOperations: (_token, limit = 50) =>
      withLock(async () => {
        const db = await readDb();
        return clone(db.operations.slice(0, Math.max(1, limit)));
      }),

    undoOperation: (_token, id) =>
      withLock(async () => {
        const db = await readDb();
        const op = db.operations.find((o) => o.id === id);
        if (!op || op.undone) return { ok: false };

        if (op.kind === 'session-delete') {
          const payload = op.payload as { session?: BackendSession };
          if (!payload.session) return { ok: false };
          db.sessions.unshift(clone(payload.session));
        } else if (op.kind === 'group-delete') {
          const payload = op.payload as { sessionId: string; group: BackendGroup; index?: number };
          const session = db.sessions.find((s) => s.id === payload.sessionId);
          if (!session) return { ok: false };
          const idx = Math.max(0, Math.min(payload.index ?? session.groups.length, session.groups.length));
          session.groups.splice(idx, 0, clone(payload.group));
          session.updatedAt = Date.now();
        } else if (op.kind === 'tab-delete') {
          const payload = op.payload as {
            sessionId: string;
            groupId: string;
            tab: BackendTab;
            index?: number;
          };
          const session = db.sessions.find((s) => s.id === payload.sessionId);
          const group = session?.groups.find((g) => g.id === payload.groupId);
          if (!session || !group) return { ok: false };
          const idx = Math.max(0, Math.min(payload.index ?? group.tabs.length, group.tabs.length));
          group.tabs.splice(idx, 0, clone(payload.tab));
          normalizePositions(group.tabs);
          session.updatedAt = Date.now();
        } else if (op.kind === 'split') {
          const payload = op.payload as {
            sessionId: string;
            originalGroupId: string;
            createdGroupIds: string[];
            movedTabIds: string[];
          };
          const session = db.sessions.find((s) => s.id === payload.sessionId);
          const original = session?.groups.find((g) => g.id === payload.originalGroupId);
          if (!session || !original) return { ok: false };
          const createdSet = new Set(payload.createdGroupIds);
          const movedSet = new Set(payload.movedTabIds);
          for (const g of session.groups) {
            if (!createdSet.has(g.id)) continue;
            for (const t of g.tabs) {
              if (movedSet.has(t.id)) {
                original.tabs.push({ ...t, groupId: original.id });
              }
            }
          }
          normalizePositions(original.tabs);
          session.groups = session.groups.filter((g) => !createdSet.has(g.id));
          session.updatedAt = Date.now();
        } else {
          return { ok: false };
        }

        op.undone = true;
        op.undoneAt = new Date().toISOString();
        await writeDb(db);
        return { ok: true, kind: op.kind };
      }),

    exportSession: (_token, id) =>
      withLock(async () => {
        const db = await readDb();
        const session = db.sessions.find((s) => s.id === id);
        if (!session) throw apiError('server', 'Session not found', 404);
        return {
          version: 1,
          exportedAt: new Date().toISOString(),
          session: {
            name: session.name,
            groups: session.groups.map((g) => ({
              name: g.name,
              tabs: g.tabs.map((t) => ({
                title: t.title,
                url: t.url,
                ...(t.favIconUrl ? { favIconUrl: t.favIconUrl } : {}),
                ...(t.lastAccessedAt ? { lastAccessedAt: t.lastAccessedAt } : {}),
                ...(t.accessCount != null ? { accessCount: t.accessCount } : {}),
                ...(t.position != null ? { position: t.position } : {}),
              })),
            })),
          },
        };
      }),

    importSession: (_token, text) =>
      withLock(async () => {
        if (text.length > MAX_IMPORT_BYTES) throw apiError('server', 'export-too-large', 413);
        let parsed: {
          version?: unknown;
          session?: {
            name?: unknown;
            groups?: Array<{
              name?: unknown;
              tabs?: Array<{
                title?: unknown;
                url?: unknown;
                favIconUrl?: unknown;
                lastAccessedAt?: unknown;
                accessCount?: unknown;
                position?: unknown;
              }>;
            }>;
          };
        };
        try {
          parsed = JSON.parse(text) as typeof parsed;
        } catch {
          throw apiError('server', 'invalid-export', 400);
        }
        if (
          parsed.version !== 1 ||
          !parsed.session ||
          typeof parsed.session.name !== 'string' ||
          !Array.isArray(parsed.session.groups)
        ) {
          throw apiError('server', 'invalid-export', 400);
        }
        if (parsed.session.groups.length > MAX_IMPORT_GROUPS) {
          throw apiError('server', 'export-too-large', 413);
        }

        const groups: BackendGroup[] = [];
        let tabCount = 0;
        for (const rawGroup of parsed.session.groups) {
          if (!rawGroup || typeof rawGroup.name !== 'string' || !Array.isArray(rawGroup.tabs)) {
            throw apiError('server', 'invalid-export', 400);
          }
          const groupId = newId('grp');
          const tabs: BackendTab[] = [];
          for (const rawTab of rawGroup.tabs) {
            if (!rawTab || !isHttpUrl(rawTab.url)) continue;
            tabCount += 1;
            if (tabCount > MAX_IMPORT_TABS) throw apiError('server', 'export-too-large', 413);
            const favIconUrl = sanitizeFavIcon(rawTab.favIconUrl);
            tabs.push({
              id: newId('tab'),
              title: typeof rawTab.title === 'string' && rawTab.title ? rawTab.title : rawTab.url,
              url: rawTab.url,
              ...(favIconUrl ? { favIconUrl } : {}),
              groupId,
              lastAccessedAt: typeof rawTab.lastAccessedAt === 'string' ? rawTab.lastAccessedAt : null,
              accessCount: typeof rawTab.accessCount === 'number' ? rawTab.accessCount : 0,
              position: typeof rawTab.position === 'number' ? rawTab.position : tabs.length,
            });
          }
          tabs.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
          normalizePositions(tabs);
          groups.push({ id: groupId, name: rawGroup.name, tabs });
        }

        const db = await readDb();
        const session: BackendSession = {
          id: newId('ses'),
          name: parsed.session.name.trim() || 'Imported session',
          updatedAt: Date.now(),
          groups,
        };
        db.sessions.unshift(session);
        await writeDb(db);
        return { id: session.id, name: session.name, groupCount: groups.length, tabCount };
      }),

    postSavings: (_token, events) =>
      withLock(async () => {
        const db = await readDb();
        const known = new Set(db.savingsEvents.map((e) => e.id));
        let accepted = 0;
        let duplicates = 0;
        let reversed = 0;

        const ordered = [...events].sort((a, b) => a.occurredAt - b.occurredAt);
        for (const ev of ordered) {
          if (known.has(ev.id)) {
            duplicates += 1;
            continue;
          }
          known.add(ev.id);
          if (ev.kind === 'reopen') {
            let latestIdx = -1;
            let latestAt = -Infinity;
            for (let i = 0; i < db.savingsEvents.length; i++) {
              const row = db.savingsEvents[i];
              if (
                row.url === ev.url &&
                !row.reversed &&
                (row.kind === 'close' || row.kind === 'suspend') &&
                row.occurredAt <= ev.occurredAt &&
                row.occurredAt >= latestAt
              ) {
                latestAt = row.occurredAt;
                latestIdx = i;
              }
            }
            if (latestIdx !== -1) {
              db.savingsEvents[latestIdx].reversed = true;
              reversed += 1;
            }
            db.savingsEvents.push({ ...ev, mb: 0, reversed: false });
          } else {
            db.savingsEvents.push({ ...ev, reversed: false });
          }
          accepted += 1;
        }

        if (db.savingsEvents.length > MAX_SAVINGS_EVENTS) {
          db.savingsEvents = db.savingsEvents.slice(-MAX_SAVINGS_EVENTS);
        }
        await writeDb(db);
        return { accepted, duplicates, reversed };
      }),

    getSavingsSummary: (_token, days, tzOffsetMinutes) =>
      withLock(async (): Promise<SavingsSummary> => {
        const db = await readDb();
        const clampedDays = Math.max(1, Math.min(365, Math.floor(days || 30)));
        const now = Date.now();
        const todayKey = dateBucket(now, tzOffsetMinutes);
        const dailyMap = new Map<string, SavingsDaily>();
        const orderedKeys: string[] = [];
        for (let i = clampedDays - 1; i >= 0; i--) {
          const key = dateBucket(now - i * 86_400_000, tzOffsetMinutes);
          orderedKeys.push(key);
          dailyMap.set(key, {
            date: key,
            savedMb: 0,
            closedMb: 0,
            suspendedMb: 0,
            closed: 0,
            suspended: 0,
            reversed: 0,
          });
        }
        const last7Set = new Set(orderedKeys.slice(-7));
        const domainMap = new Map<string, { savedMb: number; tabs: number }>();
        let totalMb = 0;
        let todayMb = 0;
        let last7Mb = 0;
        let firstEventAt: number | null = null;

        for (const ev of db.savingsEvents) {
          if (ev.kind === 'reopen') continue;
          if (firstEventAt === null || ev.occurredAt < firstEventAt) {
            firstEventAt = ev.occurredAt;
          }
          const key = dateBucket(ev.occurredAt, tzOffsetMinutes);
          const bucket = dailyMap.get(key);
          if (ev.reversed) {
            if (bucket) bucket.reversed += 1;
            continue;
          }
          totalMb += ev.mb;
          if (key === todayKey) todayMb += ev.mb;
          if (last7Set.has(key)) last7Mb += ev.mb;
          if (bucket) {
            bucket.savedMb += ev.mb;
            if (ev.kind === 'close') {
              bucket.closedMb += ev.mb;
              bucket.closed += 1;
            } else {
              bucket.suspendedMb += ev.mb;
              bucket.suspended += 1;
            }
          }
          const prev = domainMap.get(ev.domain) ?? { savedMb: 0, tabs: 0 };
          domainMap.set(ev.domain, { savedMb: prev.savedMb + ev.mb, tabs: prev.tabs + 1 });
        }

        const topDomains = [...domainMap.entries()]
          .map(([domain, stats]) => ({ domain, ...stats }))
          .sort((a, b) => b.savedMb - a.savedMb)
          .slice(0, 10);

        return {
          totalMb,
          todayMb,
          last7Mb,
          firstEventAt: firstEventAt === null ? null : new Date(firstEventAt).toISOString(),
          daily: orderedKeys.map((k) => dailyMap.get(k)!),
          topDomains,
        };
      }),
  };
}

export const localApiClient = createLocalApiClient();

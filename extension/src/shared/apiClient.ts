import { BackendSession, BackendTab, CapturedTab, OperationRecord, SearchHit, SavingsEvent, SavingsSummary } from './types';
import type { SessionMeta } from './protocol';

export interface ApiError {
  kind: 'network' | 'auth' | 'server';
  /** The HTTP status, when the failure came from a response (absent for network errors). */
  status?: number;
  message?: string;
}

export interface SyncMergeResult {
  added: number;
  duplicates: number;
  total: number;
}

export interface SplitResult {
  session: BackendSession;
  mode: 'ai' | 'keyword';
  groupsCreated: number;
}

export interface ApiClient {
  login(email: string, password: string): Promise<string>;
  register(email: string, password: string): Promise<string>;
  getSessions(token: string): Promise<SessionMeta[]>;
  getSession(token: string, id: string): Promise<BackendSession>;
  createSession(token: string, name: string): Promise<{ id: string }>;
  renameSession(token: string, id: string, name: string): Promise<BackendSession>;
  deleteSession(token: string, id: string): Promise<void>;
  syncMerge(token: string, sessionId: string, tabs: CapturedTab[]): Promise<SyncMergeResult>;
  search(token: string, params: { q: string; sessionId?: string; since?: string; until?: string }): Promise<SearchHit[]>;
  createGroup(token: string, sessionId: string, name: string): Promise<{ id: string }>;
  renameGroup(token: string, id: string, name: string): Promise<void>;
  deleteGroup(token: string, id: string): Promise<void>;
  createTab(token: string, groupId: string, title: string, url: string): Promise<{ id: string }>;
  deleteTab(token: string, id: string, source?: 'user' | 'cleanup'): Promise<void>;
  moveTab(token: string, id: string, groupId: string, position?: number): Promise<BackendTab>;
  reorderGroup(token: string, groupId: string, tabIds: string[]): Promise<void>;
  splitGroup(token: string, sessionId: string, groupId: string): Promise<SplitResult>;
  getOperations(token: string, limit?: number): Promise<OperationRecord[]>;
  undoOperation(token: string, id: string): Promise<{ ok: boolean; kind?: string }>;
  exportSession(token: string, id: string): Promise<Record<string, unknown>>;
  importSession(
    token: string,
    text: string,
  ): Promise<{ id: string; name: string; groupCount: number; tabCount: number }>;
  postSavings(
    token: string,
    events: SavingsEvent[],
  ): Promise<{ accepted: number; duplicates: number; reversed: number }>;
  getSavingsSummary(
    token: string,
    days: number,
    tzOffsetMinutes: number,
  ): Promise<SavingsSummary>;
}

function err(kind: ApiError['kind'], message?: string): ApiError {
  const e = new Error(message ?? kind) as ApiError & Error;
  e.kind = kind;
  return e;
}

export function createApiClient(
  baseUrl: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): ApiClient {
  const req = async <T>(path: string, init: RequestInit): Promise<T> => {
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, init);
    } catch (e) {
      throw err('network', e instanceof Error ? e.message : String(e));
    }
    if (res.ok) {
      if (res.status === 204) return undefined as T;
      return (await res.json()) as T;
    }
    const body = await res.json().catch(() => null) as
      | { message?: string | string[] }
      | null;
    const detail =
      body && body.message
        ? (Array.isArray(body.message) ? body.message.join(', ') : body.message)
        : undefined;
    if (res.status === 401 || res.status === 403) throw err('auth', detail ?? `HTTP ${res.status}`);
    const failure = err('server', detail ?? `HTTP ${res.status}`);
    failure.status = res.status;
    throw failure;
  };

  const authHeaders = (token: string): Record<string, string> =>
    token
      ? {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        }
      : { 'Content-Type': 'application/json' };

  return {
    async login(email, password) {
      const r = await req<{ accessToken: string }>('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      return r.accessToken;
    },
    async register(email, password) {
      const r = await req<{ accessToken: string }>('/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      return r.accessToken;
    },
    getSessions: (token) =>
      req<SessionMeta[]>('/sessions', {
        headers: authHeaders(token),
      }),
    getSession: (token, id) =>
      req<BackendSession>(`/sessions/${id}`, { headers: authHeaders(token) }),
    exportSession: (token, id) =>
      req<Record<string, unknown>>(`/sessions/${id}/export`, {
        headers: authHeaders(token),
      }),
    importSession: (token, text) =>
      req<{ id: string; name: string; groupCount: number; tabCount: number }>(
        '/sessions/import',
        {
          method: 'POST',
          headers: authHeaders(token),
          // Posted unchanged (IE9): no re-serialisation of a hand-edited file.
          body: text,
        },
      ),
    createSession: (token, name) =>
      req<{ id: string }>('/sessions', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ name }),
      }),
    deleteSession: async (token, id) => {
      await req<unknown>(`/sessions/${id}`, { method: 'DELETE', headers: authHeaders(token) });
    },
    renameSession: (token, id, name) =>
      req<BackendSession>(`/sessions/${id}`, {
        method: 'PATCH',
        headers: authHeaders(token),
        body: JSON.stringify({ name }),
      }),
    syncMerge: (token, sessionId, tabs) =>
      req<SyncMergeResult>(`/sessions/${sessionId}/sync`, {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ tabs }),
      }),
    search: (token, { q, sessionId, since, until }) => {
      const sp = new URLSearchParams({ q });
      if (sessionId) sp.set('sessionId', sessionId);
      if (since) sp.set('since', since);
      if (until) sp.set('until', until);
      return req<SearchHit[]>(`/search?${sp.toString()}`, { headers: authHeaders(token) });
    },
    createGroup: (token, sessionId, name) =>
      req<{ id: string }>(`/sessions/${sessionId}/groups`, {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ name }),
      }),
    renameGroup: async (token, id, name) => {
      await req<unknown>(`/groups/${id}`, {
        method: 'PUT',
        headers: authHeaders(token),
        body: JSON.stringify({ name }),
      });
    },
    deleteGroup: async (token, id) => {
      await req<unknown>(`/groups/${id}`, { method: 'DELETE', headers: authHeaders(token) });
    },
    createTab: (token, groupId, title, url) =>
      req<{ id: string }>(`/groups/${groupId}/tabs`, {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ title, url }),
      }),
    deleteTab: async (token, id, source) => {
      const q = source === 'cleanup' ? '?source=cleanup' : '';
      await req<unknown>(`/tabs/${id}${q}`, { method: 'DELETE', headers: authHeaders(token) });
    },
    moveTab: async (token, id, groupId, position) =>
      req<BackendTab>(`/tabs/${id}`, {
        method: 'PATCH',
        headers: authHeaders(token),
        body: JSON.stringify(position == null ? { groupId } : { groupId, position }),
      }),
    reorderGroup: async (token, groupId, tabIds) => {
      await req<unknown>(`/groups/${groupId}/order`, {
        method: 'PATCH',
        headers: authHeaders(token),
        body: JSON.stringify({ tabIds }),
      });
    },
    splitGroup: (token, _sessionId, groupId) =>
      req<SplitResult>(`/groups/${groupId}/split`, {
        method: 'POST',
        headers: authHeaders(token),
      }),
    getOperations: (token, limit) => {
      const q = limit != null ? `?limit=${encodeURIComponent(String(limit))}` : '';
      return req<OperationRecord[]>(`/operations${q}`, { headers: authHeaders(token) });
    },
    undoOperation: (token, id) =>
      req<{ ok: boolean; kind?: string }>(`/operations/${id}/undo`, {
        method: 'POST',
        headers: authHeaders(token),
      }),
    postSavings: (token, events) =>
      req<{ accepted: number; duplicates: number; reversed: number }>('/savings/events', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({
          events: events.map((e) => ({
            ...e,
            occurredAt: new Date(e.occurredAt).toISOString(),
          })),
        }),
      }),
    getSavingsSummary: (token, days, tzOffsetMinutes) =>
      req<SavingsSummary>(
        `/savings/summary?days=${days}&tzOffsetMinutes=${tzOffsetMinutes}`,
        { headers: authHeaders(token) },
      ),
  };
}

export const apiClient = createApiClient('');
export const apiClientFor = (baseUrl: string): ApiClient => createApiClient(baseUrl);

export async function probeServerHealth(
  baseUrl: string,
  timeoutMs = 75_000,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<
  | { ok: true; authRequired: boolean; aiEnabled: boolean }
  | { ok: false; error: string }
> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${baseUrl}/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const body = (await res.json().catch(() => null)) as {
      ok?: unknown;
      authRequired?: unknown;
      aiEnabled?: unknown;
    } | null;
    if (!body || body.ok !== true) return { ok: false, error: 'invalid-health-response' };
    return {
      ok: true,
      authRequired: body.authRequired !== false,
      aiEnabled: body.aiEnabled === true,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
  }
}
import { BackendSession, BackendTab, CapturedTab } from './types';

export interface ApiError {
  kind: 'network' | 'auth' | 'server';
  message?: string;
}

export interface SyncMergeResult {
  added: number;
  duplicates: number;
  total: number;
}

export interface ApiClient {
  login(email: string, password: string): Promise<string>;
  register(email: string, password: string): Promise<string>;
  getSessions(token: string): Promise<{ id: string; name: string; updatedAt: number }[]>;
  getSession(token: string, id: string): Promise<BackendSession>;
  syncMerge(token: string, sessionId: string, tabs: CapturedTab[]): Promise<SyncMergeResult>;
  search(token: string, sessionId: string, q: string): Promise<BackendTab[]>;
}

function err(kind: ApiError['kind'], message?: string): ApiError {
  return { kind, message };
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
    if (res.ok) return (await res.json()) as T;
    if (res.status === 401 || res.status === 403) throw err('auth', `HTTP ${res.status}`);
    throw err('server', `HTTP ${res.status}`);
  };

  const authHeaders = (token: string) => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  });

  return {
    async login(email, password) {
      const r = await req<{ token: string }>('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      return r.token;
    },
    async register(email, password) {
      const r = await req<{ token: string }>('/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      return r.token;
    },
    getSessions: (token) =>
      req<{ id: string; name: string; updatedAt: number }[]>('/sessions', {
        headers: authHeaders(token),
      }),
    getSession: (token, id) =>
      req<BackendSession>(`/sessions/${id}`, { headers: authHeaders(token) }),
    syncMerge: (token, sessionId, tabs) =>
      req<SyncMergeResult>(`/sessions/${sessionId}/sync`, {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ tabs }),
      }),
    search: async (token, sessionId, q) =>
      req<BackendTab[]>(`/sessions/${sessionId}/search?q=${encodeURIComponent(q)}`, {
        headers: authHeaders(token),
      }),
  };
}

export const apiClient = createApiClient('');
export const apiClientFor = (baseUrl: string): ApiClient => createApiClient(baseUrl);
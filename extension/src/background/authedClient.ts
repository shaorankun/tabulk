import { apiClientFor, type ApiClient } from '../shared/apiClient';
import { getSettings, getToken, normalizeApiBaseUrl } from '../shared/storage';
import type { Settings } from '../shared/types';

export async function requireAuthedClient(): Promise<
  | { ok: true; token: string; settings: Settings; client: ApiClient }
  | { ok: false; error: string }
> {
  const token = await getToken();
  if (!token) return { ok: false, error: 'not-authenticated' };
  const settings = await getSettings();
  const safeBaseUrl = normalizeApiBaseUrl(settings.apiBaseUrl);
  if (!safeBaseUrl) return { ok: false, error: 'invalid-api-url' };
  return { ok: true, token, settings, client: apiClientFor(safeBaseUrl) };
}

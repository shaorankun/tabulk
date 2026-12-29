import { apiClientFor, type ApiClient } from '../shared/apiClient';
import { localApiClient } from '../shared/localApiClient';
import {
  getNoAuthOrigin,
  getSettings,
  getToken,
  normalizeApiBaseUrl,
} from '../shared/storage';
import type { Settings } from '../shared/types';

export async function requireAuthedClient(): Promise<
  | { ok: true; token: string; settings: Settings; client: ApiClient }
  | { ok: false; error: string }
> {
  const settings = await getSettings();
  if (settings.storageMode === 'local') {
    return { ok: true, token: 'local', settings, client: localApiClient };
  }
  const safeBaseUrl = normalizeApiBaseUrl(settings.apiBaseUrl);
  if (!safeBaseUrl) return { ok: false, error: 'invalid-api-url' };
  const token = await getToken();
  if (token) return { ok: true, token, settings, client: apiClientFor(safeBaseUrl) };
  const noAuthOrigin = await getNoAuthOrigin();
  if (noAuthOrigin && noAuthOrigin === new URL(safeBaseUrl).origin) {
    return { ok: true, token: '', settings, client: apiClientFor(safeBaseUrl) };
  }
  return { ok: false, error: 'not-authenticated' };
}

import type { MessageKey } from './messages';
import type { Params } from './translate';

/**
 * Every code the background can put in `SwResponse.error` (`src/background/handlers.ts`),
 * plus the two the manager invents locally for its own rejected promises
 * (`App.tsx` session load, `SearchBar.tsx` search). The background's catch-all returns a
 * thrown `Error`'s message verbatim, which is prose rather than a code, so the lookup is
 * allowed to miss and the caller shows the raw text.
 *
 * `split-failed` has no producer today: nothing emits that code, and the split failure toast
 * reaches `error.splitFailed` directly as its fallback. The row is kept so a producer can be
 * added without touching this map.
 */
const ERROR_KEYS: Record<string, MessageKey> = {
  'not-authenticated': 'error.notAuthenticated',
  'no-session-binding': 'error.noSessionBinding',
  'session-expired': 'error.sessionExpired',
  'queued-offline': 'error.queuedOffline',
  'session-load-failed': 'error.sessionLoadFailed',
  'search-failed': 'error.searchFailed',
  'split-failed': 'error.splitFailed',
  'unknown message': 'error.unknownMessage',
};

export function errorKeyFor(code: string): MessageKey | undefined {
  return ERROR_KEYS[code];
}

export function errorMessage(
  code: string,
  t: (key: MessageKey, params?: Params) => string,
  params?: Params,
): string {
  const key = errorKeyFor(code);
  return key ? t(key, params) : code;
}

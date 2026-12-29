import type { MessageKey } from './messages';
import type { Params } from './translate';

/**
 * Every code the background can put in `SwResponse.error` (`src/background/handlers.ts`),
 * plus the three the manager invents locally for its own rejected promises
 * (`App.tsx` session load, `SearchBar.tsx` search, `HistoryPanel.tsx` undo). The background's catch-all returns a
 * thrown `Error`'s message verbatim, which is prose rather than a code, so the lookup is
 * allowed to miss and the caller shows the raw text.
 *
 * `split-failed` has no producer today: nothing emits that code, and the split failure toast
 * reaches `error.splitFailed` directly as its fallback. The row is kept so a producer can be
 * added without touching this map.
 */
const ERROR_KEYS: Record<string, MessageKey | undefined> = {
  'not-authenticated': 'error.notAuthenticated',
  'no-session-binding': 'error.noSessionBinding',
  'session-expired': 'error.sessionExpired',
  'queued-offline': 'error.queuedOffline',
  'session-load-failed': 'error.sessionLoadFailed',
  'undo-failed': 'error.undoFailed',
  'search-failed': 'error.searchFailed',
  'split-failed': 'error.splitFailed',
  'tab-not-open': 'error.tabNotOpen',
  'group-not-found': 'error.groupNotFound',
  'session-not-loaded': 'error.sessionNotLoaded',
  'session-not-found': 'error.sessionNotFound',
  'order-mismatch': 'error.orderMismatch',
  'order-failed': 'error.orderFailed',
  'invalid-export': 'error.invalidExport',
  'export-too-large': 'error.exportTooLarge',
  'window-gone': 'error.windowGone',
  'sort-failed': 'error.sortFailed',
  'grouping-failed': 'error.groupingFailed',
  'savings-load-failed': 'error.savingsLoadFailed',
  'invalid-api-url': 'error.invalidApiUrl',
  'background-unavailable': 'error.backgroundUnavailable',
  'load-capture-failed': 'error.loadCaptureFailed',
  'no-tabs': 'error.noTabs',
  'unknown message': 'error.unknownMessage',
};

export function errorKeyFor(code: string): MessageKey | undefined {
  const key = ERROR_KEYS[code];
  // ERROR_KEYS is a plain object literal, so indexing it with `code` also reaches
  // Object.prototype: 'constructor' would yield a function and '__proto__' would yield
  // Object.prototype, both of which `errorMessage` would then pass to `t` and get handed back
  // verbatim, breaking the string this module promises to return. Codes arrive from the backend,
  // so only an own string entry counts as a match and anything else falls through to the raw code.
  return typeof key === 'string' ? key : undefined;
}

export function errorMessage(
  code: string,
  t: (key: MessageKey, params?: Params) => string,
  params?: Params,
): string {
  const key = errorKeyFor(code);
  return key ? t(key, params) : code;
}

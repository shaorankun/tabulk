import type { MessageKey } from './i18n/messages';
import { errorMessage } from './i18n/errors';
import { toast } from './toast';

/** What a `send(...)` callback can hand back; `null` means the background never answered. */
type Response = { ok: boolean; error?: string } | null | undefined;

type T = (key: MessageKey) => string;

/**
 * The one error surface for a request that carried a fallback of its own. The background's code
 * decides the sentence, so the user learns *why* the action failed; only a response without a
 * code falls back to the caller's wording. A missing response means the service worker died
 * mid-call, which is a different problem from a refused action, so it is named as such.
 */
export function reportFailure(res: Response, fallback: MessageKey, t: T): void {
  if (res == null) {
    reportCrash(t);
    return;
  }
  if (res.ok) return;
  const code = res.error;
  toast(code ? errorMessage(code, t) : t(fallback), code === 'queued-offline' ? 'info' : 'error');
}

/** A rejected send (extension context invalidated / worker gone) has no code to translate. */
export function reportCrash(t: T): void {
  toast(errorMessage('background-unavailable', t), 'error');
}

import { toast } from './toast';
import { errorMessage } from './i18n/errors';
import type { Translator } from './history';

/** Resolves the CLIENT_UNDO response (or null when the send could not reach the worker). */
export type ClientUndoSend = () => Promise<{ ok: boolean; error?: string } | null>;

/**
 * The one place that builds a client-side Undo toast. The send lives on the calling surface
 * (manager service or popup sendP), so this stays pure and both surfaces share one shape.
 */
export function showClientUndoToast(message: string, sendUndo: ClientUndoSend, t: Translator): void {
  toast(message, {
    action: {
      label: t('history.undo'),
      onClick: () => {
        void sendUndo()
          .then((res) => {
            if (!res || !res.ok) toast(errorMessage(res?.error ?? 'undo-failed', t), 'error');
          })
          .catch((e) => {
            toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error');
          });
      },
    },
    duration: 5000,
  });
}

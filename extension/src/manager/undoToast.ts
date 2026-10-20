import { toast } from '../shared/toast';
import { errorMessage } from '../shared/i18n/errors';
import type { Translator } from '../shared/history';
import { send } from './service';

/**
 * The one place that builds an Undo toast. With no operationId (the log row could not be
 * borrowed) it degrades to a plain success toast, so the caller never has to branch.
 * `onUndone` runs only after the backend accepted the undo - used to put back what the
 * action closed (W18).
 */
export function showUndoToast(
  message: string,
  operationId: string | undefined,
  t: Translator,
  onUndone?: () => void,
): void {
  if (!operationId) {
    toast(message, 'success');
    return;
  }
  toast(message, {
    action: {
      label: t('history.undo'),
      onClick: () => {
        void send({ type: 'OPERATION_UNDO', id: operationId })
          .then((res) => {
            if (!res.ok) {
              toast(errorMessage(res.error, t), 'error');
              return;
            }
            onUndone?.();
          })
          .catch((e) => {
            toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error');
          });
      },
    },
    duration: 5000,
  });
}

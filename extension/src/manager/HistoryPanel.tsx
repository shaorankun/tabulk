import { useCallback, useEffect, useState } from 'react';
import type { OperationRecord } from '../shared/types';
import { useI18n } from '../shared/i18n/I18nProvider';
import { errorMessage } from '../shared/i18n/errors';
import { relativeTime } from '../shared/relativeTime';
import { describeOperation, kindKey } from '../shared/history';
import { toast } from '../shared/toast';
import { send } from './service';

type LoadState = 'loading' | 'ready' | 'error';

export function HistoryPanel({ onUndone }: { onUndone?: () => void }) {
  const { t } = useI18n();
  const [operations, setOperations] = useState<OperationRecord[]>([]);
  const [state, setState] = useState<LoadState>('loading');

  const load = useCallback(() => {
    setState('loading');
    return send({ type: 'OPERATIONS_LIST', limit: 20 })
      .then((res) => {
        if (res.ok) {
          setOperations((res.data as OperationRecord[]) ?? []);
          setState('ready');
        } else {
          setState('error');
        }
      })
      .catch(() => setState('error'));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const undo = (id: string) => {
    void send({ type: 'OPERATION_UNDO', id })
      .then((res) => {
        if (!res.ok) toast(errorMessage(res.error, t), 'error');
      })
      .catch(() => {
        toast(errorMessage('undo-failed', t), 'error');
      })
      .finally(() => {
        void load();
        onUndone?.();
      });
  };

  const actionable = (op: OperationRecord) => op.kind !== 'undo' && !op.undone;

  if (state === 'loading') return <p className="history-empty">{t('common.loading')}</p>;
  if (state === 'error') return <p className="history-empty">{t('history.loadFailed')}</p>;
  if (operations.length === 0) return <p className="history-empty">{t('history.empty')}</p>;

  return (
    <ul className="history-list">
      {operations.map((op) => {
        const ms = Date.parse(op.createdAt);
        const time = Number.isFinite(ms) ? relativeTime(ms, Date.now()) : null;
        return (
          <li key={op.id} className={`history-row${op.undone ? ' history-row--undone' : ''}`}>
            <span className="history-kind">{t(kindKey(op.kind))}</span>
            <span className="history-desc">{describeOperation(op, t)}</span>
            {time && (
              <span className="history-time">{t(time.key, { count: time.count })}</span>
            )}
            {op.undone && <span className="history-badge">{t('history.undone')}</span>}
            {actionable(op) && (
              <button type="button" className="history-undo" onClick={() => undo(op.id)}>
                {t('history.undo')}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

import { useCallback, useEffect, useState } from 'react';
import type { ClientHistoryEntry, ClientHistoryListResult, OperationRecord } from '../shared/types';
import { useI18n } from '../shared/i18n/I18nProvider';
import { errorMessage } from '../shared/i18n/errors';
import { relativeTime } from '../shared/relativeTime';
import { describeOperation, kindKey } from '../shared/history';
import { canStep } from '../shared/engine/clientHistory';
import { toast } from '../shared/toast';
import { send } from './service';

type LoadState = 'loading' | 'ready' | 'error';

// One merged timeline of backend operation rows and client-side history entries. The client
// rows carry their own action flags because only the entry at cursor-1 can be undone and only
// the entry at cursor can be redone.
type Row =
  | { key: string; sort: number; op: OperationRecord; client?: undefined }
  | {
      key: string;
      sort: number;
      client: ClientHistoryEntry;
      op?: undefined;
      /** The entry at `cursor - 1`; the only row that can be undone. */
      canUndo: boolean;
      /** The entry at `cursor`; the only row that can be redone. */
      canRedo: boolean;
      /** `entries[0..cursor)` are applied; every row at or past the cursor is undone. */
      applied: boolean;
      /** The entry's session is not loaded in any window, so it cannot be stepped (W11). */
      needsLoad: boolean;
    };

export function HistoryPanel({ onUndone }: { onUndone?: () => void }) {
  const { t } = useI18n();
  const [ops, setOps] = useState<OperationRecord[]>([]);
  const [clientHistory, setClientHistory] = useState<ClientHistoryListResult>({
    entries: [],
    cursor: 0,
    found: {},
    needsLoad: {},
  });
  const [state, setState] = useState<LoadState>('loading');

  const load = useCallback(() => {
    setState('loading');
    return Promise.all([
      send({ type: 'OPERATIONS_LIST', limit: 20 }),
      send({ type: 'CLIENT_HISTORY_LIST' }),
    ])
      .then(([opsRes, clientRes]) => {
        if (!opsRes.ok) return setState('error');
        setOps((opsRes.data as OperationRecord[]) ?? []);
        const view = clientRes.ok ? (clientRes.data as ClientHistoryListResult) : null;
        setClientHistory({
          entries: view?.entries ?? [],
          cursor: view?.cursor ?? 0,
          found: view?.found ?? {},
          needsLoad: view?.needsLoad ?? {},
        });
        setState('ready');
      })
      .catch(() => setState('error'));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const after = (res: { ok: boolean; error?: string }) => {
    if (!res.ok) toast(errorMessage(res.error ?? 'undo-failed', t), 'error');
  };

  const backendUndo = (id: string) => {
    void send({ type: 'OPERATION_UNDO', id })
      .then(after)
      .catch(() => toast(errorMessage('undo-failed', t), 'error'))
      .finally(() => {
        void load();
        onUndone?.();
      });
  };

  const step = (message: { type: 'CLIENT_UNDO' } | { type: 'CLIENT_HISTORY_STEP'; direction: 'redo' }) => {
    void send(message)
      .then(after)
      .catch(() => toast(errorMessage('undo-failed', t), 'error'))
      .finally(() => {
        void load();
        onUndone?.();
      });
  };

  const rows: Row[] = [
    ...ops.map((op): Row => ({ key: op.id, sort: Date.parse(op.createdAt), op })),
    ...clientHistory.entries.map((entry, i): Row => ({
      key: entry.id,
      sort: entry.createdAt,
      client: entry,
      canUndo: i === clientHistory.cursor - 1,
      canRedo: i === clientHistory.cursor,
      applied: i < clientHistory.cursor,
      needsLoad: clientHistory.needsLoad[entry.id] ?? false,
    })),
  ].sort((a, b) => {
    if (b.sort !== a.sort) return b.sort - a.sort;
    // P5d-D5: equal timestamps put the client row first so a just-performed client action
    // reads at the top (the backend `createdAt` strings share a millisecond often enough).
    return (a.op ? 1 : 0) - (b.op ? 1 : 0);
  });

  if (state === 'loading') return <p className="history-empty">{t('common.loading')}</p>;
  if (state === 'error') return <p className="history-empty">{t('history.loadFailed')}</p>;
  if (rows.length === 0) return <p className="history-empty">{t('history.empty')}</p>;

  const desc = (r: Row) =>
    r.op ? describeOperation(r.op, t) : r.client.tabs?.[0]?.url ?? t(kindKey(r.client.kind));

  return (
    <ul className="history-list">
      {rows.map((r) => {
        const ms = r.sort;
        const time = Number.isFinite(ms) ? relativeTime(ms, Date.now()) : null;
        // Every entry at or past the cursor is undone (P5d-D1), so the badge follows the
        // index, not the pair of buttons: after two undos the older undone rows would
        // otherwise render as applied. Backend rows still read their own `undone` flag.
        const undone = r.op ? r.op.undone : !r.applied;
        return (
          <li key={r.key} className={`history-row${undone ? ' history-row--undone' : ''}`}>
            <span className="history-kind">{t(kindKey(r.op ? r.op.kind : r.client.kind))}</span>
            <span className="history-desc">{desc(r)}</span>
            {time && <span className="history-time">{t(time.key, { count: time.count })}</span>}
            {undone && <span className="history-badge">{t('history.undone')}</span>}
            {!r.op && r.needsLoad && (
              <span className="history-badge">{t('history.needsLoad')}</span>
            )}
            {r.op && r.op.kind !== 'undo' && !r.op.undone && (
              <button type="button" className="history-undo" onClick={() => backendUndo(r.op.id)}>
                {t('history.undo')}
              </button>
            )}
            {r.op && r.op.kind === 'undo' && !r.op.undone && (
              <button type="button" className="history-undo" onClick={() => backendUndo(r.op.id)}>
                {t('history.redo')}
              </button>
            )}
            {!r.op && !r.needsLoad && r.canUndo && canStep(r.client, 'undo', clientHistory.found[r.client.id] ?? 0) && (
              <button type="button" className="history-undo" onClick={() => step({ type: 'CLIENT_UNDO' })}>
                {t('history.undo')}
              </button>
            )}
            {!r.op && !r.needsLoad && r.canRedo && canStep(r.client, 'redo', clientHistory.found[r.client.id] ?? 0) && (
              <button type="button" className="history-undo" onClick={() => step({ type: 'CLIENT_HISTORY_STEP', direction: 'redo' })}>
                {t('history.redo')}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

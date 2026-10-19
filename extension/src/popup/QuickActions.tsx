import { useState } from 'react';
import type { StatePayload } from '../shared/protocol';
import type { UiToSw } from '../shared/protocol';
import { toast } from '../shared/toast';
import { showClientUndoToast } from '../shared/clientUndoToast';
import { useI18n } from '../shared/i18n/I18nProvider';

export function QuickActions({
  state,
  bound,
  onSaveWindow,
}: {
  state: StatePayload;
  bound: boolean;
  onSaveWindow: () => void;
}) {
  const { t } = useI18n();
  const [syncing, setSyncing] = useState(false);
  const dirtyBinding = state.bindings.find((b) => b.dirty) ?? state.bindings[0];
  const lastSyncAt = dirtyBinding?.lastSyncAt ?? null;
  const binding = state.bindings.find((b) => b.windowId === state.currentWindowId);
  const loadFirst = t('popup.loadFirst');

  function send(msg: UiToSw) {
    chrome.runtime.sendMessage?.(msg, (r) => undefined);
  }

  const sendP = <T,>(msg: UiToSw) =>
    new Promise<{ ok: boolean; data?: T } | null>((resolve) => {
      chrome.runtime.sendMessage?.(msg, (r: { ok: boolean; data?: T } | undefined) =>
        resolve(r ?? null),
      );
    });

  const handleSyncNow = async () => {
    if (syncing || !bound) return;
    setSyncing(true);
    const r = await sendP({ type: 'CAPTURE_NOW' });
    setSyncing(false);
    if (r?.ok) toast(t('popup.syncDone'), 'success');
    else toast(t('popup.syncFailed'), 'error');
  };

  const handleRestore = async () => {
    const sessionId = binding?.sessionId;
    if (!bound || !sessionId) return;
    const r = await sendP<{ created?: number }>({ type: 'RESTORE', sessionId, mode: 'missing' });
    if (r?.ok && (r.data?.created ?? 0) > 0) {
      showClientUndoToast(t('undo.toast.restored'), () => sendP({ type: 'CLIENT_UNDO' }), t);
    }
  };

  const handleCloseToSave = async () => {
    if (!bound) return;
    const r = await sendP<{ closed?: number }>({ type: 'CLOSE_TO_SAVE' });
    if (r?.ok && (r.data?.closed ?? 0) > 0) {
      showClientUndoToast(t('undo.toast.closedToSave'), () => sendP({ type: 'CLIENT_UNDO' }), t);
    }
  };

  const handleSaveWindow = async () => {
    const r = await sendP<{ sessionId?: string }>({ type: 'SESSION_SAVE_WINDOW' });
    if (r?.ok) onSaveWindow();
    else toast(t('popup.syncFailed'), 'error');
  };

  return (
    <div className="quick-actions">
      {lastSyncAt === null && <span className="badge bad">{t('popup.notSynced')}</span>}
      <button
        className="primary"
        disabled={syncing || !bound}
        title={bound ? undefined : loadFirst}
        onClick={() => void handleSyncNow()}
      >
        {syncing ? t('popup.syncing') : t('popup.syncNow')}
      </button>
      <button disabled={!bound} title={bound ? undefined : loadFirst} onClick={() => void handleRestore()}>
        {t('popup.restoreMissing')}
      </button>
      <button disabled={!bound} title={bound ? undefined : loadFirst} onClick={() => void handleCloseToSave()}>
        {t('popup.closeToSave')}
      </button>
      {!bound && <button className="primary" onClick={() => void handleSaveWindow()}>{t('popup.saveWindow')}</button>}
      <button onClick={() => send({ type: 'OPEN_MANAGER' })}>{t('popup.openManager')}</button>
    </div>
  );
}
import { useState } from 'react';
import type { StatePayload } from '../shared/protocol';
import type { UiToSw } from '../shared/protocol';
import { toast } from '../shared/toast';
import { showClientUndoToast } from '../shared/clientUndoToast';
import { useI18n } from '../shared/i18n/I18nProvider';

export function QuickActions({ state }: { state: StatePayload }) {
  const { t } = useI18n();
  const [syncing, setSyncing] = useState(false);
  const dirtyBinding = state.bindings.find((b) => b.dirty) ?? state.bindings[0];
  const lastSyncAt = dirtyBinding?.lastSyncAt ?? null;

  function send(msg: UiToSw) {
    chrome.runtime.sendMessage?.(msg, (r) => undefined);
  }

  const sendP = <T,>(msg: UiToSw) =>
    new Promise<{ ok: boolean; data?: T } | null>((resolve) => {
      chrome.runtime.sendMessage?.(msg, (r: { ok: boolean; data?: T } | undefined) =>
        resolve(r ?? null),
      );
    });

  const ensureBinding = async (): Promise<string | null> => {
    const binding = state.bindings.find((b) => b.windowId === state.currentWindowId);
    if (binding?.sessionId) return binding.sessionId;
    if (state.sessions[0]) {
      const r = await sendP<{ sessionId?: string }>({
        type: 'BIND_SESSION',
        sessionId: state.sessions[0].id,
      });
      return r?.ok ? state.sessions[0].id : null;
    }
    const created = await sendP<{ id?: string }>({
      type: 'SESSION_CREATE',
      name: 'Session 1',
    });
    const id = created?.data?.id;
    if (!id) return null;
    const r = await sendP({ type: 'BIND_SESSION', sessionId: id });
    return r?.ok ? id : null;
  };

  const handleSyncNow = async () => {
    if (syncing) return;
    if (!(await ensureBinding())) return;
    setSyncing(true);
    const r = await sendP({ type: 'CAPTURE_NOW' });
    setSyncing(false);
    if (r?.ok) toast(t('popup.syncDone'), 'success');
    else toast(t('popup.syncFailed'), 'error');
  };

  const handleRestore = async () => {
    const binding = state.bindings.find((b) => b.windowId === state.currentWindowId);
    const sessionId = binding?.sessionId ?? state.sessions[0]?.id;
    if (!sessionId) return;
    if (!binding && !(await ensureBinding())) return;
    const r = await sendP<{ created?: number }>({ type: 'RESTORE', sessionId, mode: 'missing' });
    if (r?.ok && (r.data?.created ?? 0) > 0) {
      showClientUndoToast(t('undo.toast.restored'), () => sendP({ type: 'CLIENT_UNDO' }), t);
    }
  };

  const handleCloseToSave = async () => {
    const binding = state.bindings.find((b) => b.windowId === state.currentWindowId);
    const sessionId = binding?.sessionId ?? state.sessions[0]?.id;
    if (!sessionId) return;
    if (!binding && !(await ensureBinding())) return;
    const r = await sendP<{ closed?: number }>({ type: 'CLOSE_TO_SAVE', sessionId });
    if (r?.ok && (r.data?.closed ?? 0) > 0) {
      showClientUndoToast(t('undo.toast.closedToSave'), () => sendP({ type: 'CLIENT_UNDO' }), t);
    }
  };

  return (
    <div className="quick-actions">
      {lastSyncAt === null && <span className="badge bad">{t('popup.notSynced')}</span>}
      <button className="primary" disabled={syncing} onClick={() => void handleSyncNow()}>{syncing ? t('popup.syncing') : t('popup.syncNow')}</button>
      <button onClick={() => void handleRestore()}>{t('popup.restoreMissing')}</button>
      <button onClick={() => void handleCloseToSave()}>{t('popup.closeToSave')}</button>
      <button onClick={() => send({ type: 'OPEN_MANAGER' })}>{t('popup.openManager')}</button>
    </div>
  );
}
import type { StatePayload } from '../shared/protocol';
import type { UiToSw } from '../shared/protocol';

export function QuickActions({ state }: { state: StatePayload }) {
  const dirtyBinding = state.bindings.find((b) => b.dirty) ?? state.bindings[0];
  const lastSyncAt = dirtyBinding?.lastSyncAt ?? null;

  function send(msg: UiToSw) {
    chrome.runtime.sendMessage?.(msg, (r) => undefined);
  }

  const sendP = (msg: UiToSw) =>
    new Promise<boolean>((resolve) => {
      chrome.runtime.sendMessage?.(msg, (r: { ok?: boolean } | undefined) =>
        resolve(Boolean(r?.ok)),
      );
    });

  const handleSyncNow = async () => {
    const hasBinding = state.bindings.some((b) => b.windowId === state.currentWindowId);
    if (!hasBinding && state.sessions[0]) {
      const ok = await sendP({ type: 'BIND_SESSION', sessionId: state.sessions[0].id });
      if (!ok) return;
    }
    send({ type: 'CAPTURE_NOW' });
  };

  const handleRestore = async () => {
    const binding = state.bindings.find((b) => b.windowId === state.currentWindowId);
    const sessionId = binding?.sessionId ?? state.sessions[0]?.id;
    if (!sessionId) return;
    if (!binding && state.sessions[0]) {
      const ok = await sendP({ type: 'BIND_SESSION', sessionId });
      if (!ok) return;
    }
    send({ type: 'RESTORE', sessionId, mode: 'missing' });
  };

  const handleCloseToSave = async () => {
    const binding = state.bindings.find((b) => b.windowId === state.currentWindowId);
    const sessionId = binding?.sessionId ?? state.sessions[0]?.id;
    if (!sessionId) return;
    if (!binding && state.sessions[0]) {
      const ok = await sendP({ type: 'BIND_SESSION', sessionId });
      if (!ok) return;
    }
    send({ type: 'CLOSE_TO_SAVE', sessionId });
  };

  return (
    <div className="quick-actions">
      {lastSyncAt === null && <span className="badge bad">chưa sync</span>}
      <button onClick={() => void handleSyncNow()}>Sync now</button>
      <button onClick={() => void handleRestore()}>Restore missing</button>
      <button onClick={() => void handleCloseToSave()}>Close-to-save</button>
    </div>
  );
}
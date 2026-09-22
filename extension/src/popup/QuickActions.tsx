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

  return (
    <div className="quick-actions">
      {lastSyncAt === null && <span className="badge bad">chưa sync</span>}
      <button onClick={() => void handleSyncNow()}>Sync now</button>
      <button onClick={() => send({ type: 'RESTORE', sessionId: state.bindings[0]?.sessionId ?? '', mode: 'missing' })}>
        Restore missing
      </button>
      <button onClick={() => send({ type: 'CLOSE_TO_SAVE', sessionId: state.bindings[0]?.sessionId ?? '' })}>
        Close-to-save
      </button>
    </div>
  );
}
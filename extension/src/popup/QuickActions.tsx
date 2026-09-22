import type { StatePayload } from '../shared/protocol';
import type { UiToSw } from '../shared/protocol';

export function QuickActions({ state }: { state: StatePayload }) {
  const dirtyBinding = state.bindings.find((b) => b.dirty) ?? state.bindings[0];
  const lastSyncAt = dirtyBinding?.lastSyncAt ?? null;

  function send(msg: UiToSw) {
    chrome.runtime.sendMessage?.(msg, () => undefined);
  }

  const sendP = (msg: UiToSw) =>
    new Promise<void>((resolve) => {
      chrome.runtime.sendMessage?.(msg, () => resolve());
    });

  const handleSyncNow = async () => {
    if (state.bindings.length === 0 && state.sessions[0]) {
      await sendP({ type: 'BIND_SESSION', sessionId: state.sessions[0].id });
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
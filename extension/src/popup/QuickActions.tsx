import type { StatePayload } from '../shared/protocol';
import type { UiToSw } from '../shared/protocol';

export function QuickActions({ state }: { state: StatePayload }) {
  const dirtyBinding = state.bindings.find((b) => b.dirty) ?? state.bindings[0];
  const lastSyncAt = dirtyBinding?.lastSyncAt ?? null;

  function send(msg: UiToSw) {
    chrome.runtime.sendMessage?.(msg, () => undefined);
  }

  return (
    <div className="quick-actions">
      {lastSyncAt === null && <span className="badge bad">chưa sync</span>}
      <button onClick={() => send({ type: 'CAPTURE_NOW' })}>Sync now</button>
      <button onClick={() => send({ type: 'RESTORE', sessionId: state.bindings[0]?.sessionId ?? '', mode: 'missing' })}>
        Restore missing
      </button>
      <button onClick={() => send({ type: 'CLOSE_TO_SAVE', sessionId: state.bindings[0]?.sessionId ?? '' })}>
        Close-to-save
      </button>
    </div>
  );
}
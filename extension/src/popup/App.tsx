import { useCallback, useEffect, useState } from 'react';
import type { UiToSw, StatePayload } from '../shared/protocol';
import { AuthForm } from './AuthForm';
import { QuickActions } from './QuickActions';
import { SessionList } from './SessionList';
import { RestoreProgress } from './RestoreProgress';

function send<T>(msg: UiToSw): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (res: T) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(res);
    });
  });
}

export function App() {
  const [state, setState] = useState<StatePayload | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await send<{ ok: boolean; data?: StatePayload; error?: string }>({ type: 'GET_STATE' });
      if (res.ok && res.data) setState(res.data);
    } catch {
      // SW restart giữa chừng khiến sendMessage reject — giữ nguyên state cũ
    }
  }, []);

  useEffect(() => {
    void refresh();
    chrome.storage.onChanged.addListener(refresh);
    return () => chrome.storage.onChanged.removeListener(refresh);
  }, [refresh]);

  if (!state) return <div className="popup" data-testid="loading">…</div>;

  return (
    <div className="popup">
      <RestoreProgress />
      {state.tokenPresent ? (
        <QuickActions state={state} />
      ) : (
        <AuthForm />
      )}
      <SessionList sessions={state.sessions} />
    </div>
  );
}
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
  const liveSessionId = state.bindings.find((b) => b.windowId === state.currentWindowId)?.sessionId;
  const liveSession = state.sessions.find((s) => s.id === liveSessionId);

  return (
    <div className="popup">
      <header className="popup-head">
        <span className="logo">
          <span className="logo-mark">T</span> Tabulk
        </span>
        <div className="head-right">
          <span className={`chip${liveSession ? ' chip--live' : ''}`}>
            <span className={`dot pulse${liveSession ? ' live' : ''}`} style={!liveSession ? { color: 'var(--muted)' } : undefined} />
            {liveSession ? 'live' : 'chưa bind'}
          </span>
        </div>
      </header>
      <RestoreProgress />
      {state.tokenPresent ? (
        <QuickActions state={state} />
      ) : (
        <AuthForm />
      )}
      <SessionList sessions={state.sessions} />
      <footer className="popup-foot">
        <span>v0.1.0</span>
      </footer>
    </div>
  );
}
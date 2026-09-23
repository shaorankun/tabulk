import { useCallback, useEffect, useState } from 'react';
import type { StatePayload } from '../shared/protocol';
import type { BackendSession } from '../shared/types';
import { send } from './service';
import { SessionRail } from './SessionRail';
import { SessionDetail } from './SessionDetail';
import { SettingsPanel } from './SettingsPanel';
import { LoadingSkeleton } from './states/LoadingSkeleton';
import { EmptyState } from './states/EmptyState';
import { ErrorState } from './states/ErrorState';
import { LoggedOut } from './states/LoggedOut';

export function App() {
  const [state, setState] = useState<StatePayload | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [session, setSession] = useState<BackendSession | null>(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [error, setError] = useState('');

  const refreshState = useCallback(async () => {
    const res = await send({ type: 'GET_STATE' });
    if (res.ok && res.data) {
      const s = res.data as StatePayload;
      setState(s);
      setActiveId((cur) => cur ?? s.sessions[0]?.id ?? null);
    }
  }, []);

  useEffect(() => {
    void refreshState();
  }, [refreshState]);

  useEffect(() => {
    chrome.storage.onChanged.addListener(refreshState);
    return () => chrome.storage.onChanged.removeListener(refreshState);
  }, [refreshState]);

  useEffect(() => {
    if (!activeId || !state?.tokenPresent) return;
    let cancelled = false;
    setSessionLoading(true);
    send({ type: 'GET_SESSION', sessionId: activeId })
      .then((res) => {
        if (cancelled) return;
        if (res.ok && res.data) setSession(res.data as BackendSession);
        else setError(res.ok ? '' : res.error);
      })
      .catch(() => !cancelled && setError('session-load-failed'))
      .finally(() => !cancelled && setSessionLoading(false));
    return () => {
      cancelled = true;
    };
  }, [activeId, state?.tokenPresent]);

  if (!state) return <LoadingSkeleton />;
  if (!state.tokenPresent) return <LoggedOut />;
  if (error)
    return (
      <ErrorState
        message={error}
        onRetry={() => {
          setError('');
          void refreshState();
        }}
      />
    );
  if (state.sessions.length === 0) return <EmptyState />;

  const liveBinding = state.bindings.find((b) => b.windowId === state.currentWindowId);
  const liveSessionId = liveBinding?.sessionId ?? null;

  return (
    <div className="manager">
      <SessionRail
        sessions={state.sessions}
        activeId={activeId}
        liveSessionId={liveSessionId}
        dirty={state.dirty}
        onSelect={(id) => setActiveId(id)}
        onCreated={(id) => {
          setActiveId(id);
          void refreshState();
        }}
      />
      <main className="manager-main">
        <SettingsPanel settings={state.settings} />
        {sessionLoading && !session ? (
          <LoadingSkeleton />
        ) : session ? (
          <SessionDetail key={session.id} session={session} openUrls={state.openUrls} />
        ) : (
          <EmptyState />
        )}
      </main>
    </div>
  );
}
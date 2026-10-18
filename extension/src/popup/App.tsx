import { useCallback, useEffect, useState } from 'react';
import type { UiToSw, StatePayload } from '../shared/protocol';
import { AuthForm } from './AuthForm';
import { QuickActions } from './QuickActions';
import { SessionList } from './SessionList';
import { RestoreProgress } from './RestoreProgress';
import { useTheme } from '../shared/useTheme';
import { LogoMark } from '../shared/Logo';
import { useI18n } from '../shared/i18n/I18nProvider';

function send<T>(msg: UiToSw): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (res: T) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(res);
    });
  });
}

// Shared by App's own loading state and by the i18n gate's fallback, so the first frame is
// the same shell whether the language or the state is the thing still resolving.
export function PopupLoading() {
  return <div className="popup" data-testid="loading">…</div>;
}

export function App() {
  const [state, setState] = useState<StatePayload | null>(null);
  const { t } = useI18n();

  useTheme(state?.settings.theme ?? 'system');

  const refresh = useCallback(async () => {
    try {
      const res = await send<{ ok: boolean; data?: StatePayload; error?: string }>({ type: 'GET_STATE' });
      if (res.ok && res.data) setState(res.data);
    } catch {
      // The SW can restart mid-call, which rejects sendMessage — keep the previous state
    }
  }, []);

  useEffect(() => {
    void refresh();
    chrome.storage.onChanged.addListener(refresh);
    return () => chrome.storage.onChanged.removeListener(refresh);
  }, [refresh]);

  if (!state) return <PopupLoading />;
  const liveSessionId = state.bindings.find((b) => b.windowId === state.currentWindowId)?.sessionId;
  const liveSession = state.sessions.find((s) => s.id === liveSessionId);

  const changeBound = (sessionId: string) => {
    if (!sessionId) return;
    void send({ type: 'BIND_SESSION', sessionId }).then(() => void refresh());
  };

  return (
    <div className="popup">
      <header className="popup-head">
        <span className="logo">
          <LogoMark /> Tabulk
        </span>
        <div className="head-right">
          <span className={`chip${liveSession ? ' chip--live' : ''}`}>
            <span className={`dot pulse${liveSession ? ' live' : ''}`} style={!liveSession ? { color: 'var(--muted)' } : undefined} />
            {liveSession ? 'live' : t('popup.notBound')}
          </span>
        </div>
      </header>
      <RestoreProgress />
      {state.tokenPresent && (
        <div className="binding">
          <span className="overline">{t('popup.boundSession')}</span>
          <div className="bound">
            <span className="name">{liveSession ? liveSession.name : state.bindings.length ? t('popup.unbound') : t('popup.noSession')}</span>
            {liveSession && <span className="count">{t('popup.tabsCount', { count: liveSession.tabCount })}</span>}
            <select aria-label={t('popup.changeBoundAria')} value={liveSessionId ?? ''} onChange={(e) => changeBound(e.target.value)}>
              <option value="" disabled>
                {liveSession ? t('popup.changePlaceholder') : t('popup.chooseSession')}
              </option>
              {state.sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
      {state.tokenPresent ? (
        <QuickActions state={state} />
      ) : (
        <AuthForm />
      )}
      <SessionList sessions={state.sessions} liveSessionId={liveSessionId} />
      <footer className="popup-foot">
        <span>v0.3.0</span>
      </footer>
    </div>
  );
}
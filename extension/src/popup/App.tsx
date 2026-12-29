import { useCallback, useEffect, useState } from 'react';
import type { StatePayload, LoadPreview } from '../shared/protocol';
import { AuthForm } from './AuthForm';
import { QuickActions } from './QuickActions';
import { SessionList } from './SessionList';
import { RestoreProgress } from './RestoreProgress';
import { useTheme } from '../shared/useTheme';
import { useServerStatus } from '../shared/useServerStatus';
import { LogoMark } from '../shared/Logo';
import { isStateRefreshChange } from '../shared/storage';
import { useI18n } from '../shared/i18n/I18nProvider';
import { reportCrash, reportFailure } from '../shared/failures';
import { send } from '../shared/send';

// Shared by App's own loading state and by the i18n gate's fallback, so the first frame is
// the same shell whether the language or the state is the thing still resolving.
export function PopupLoading() {
  return <div className="popup" data-testid="loading">…</div>;
}

export function App() {
  const [state, setState] = useState<StatePayload | null>(null);
  const [pending, setPending] = useState<{ sessionId: string; preview: LoadPreview } | null>(null);
  const [strays, setStrays] = useState<'new' | 'merge' | 'discard'>('new');
  const { t } = useI18n();

  useTheme(state?.settings.theme ?? 'system');
  const server = useServerStatus(state?.settings.storageMode, state?.settings.apiBaseUrl);

  const refresh = useCallback(async () => {
    try {
      const res = await send<StatePayload>({ type: 'GET_STATE' });
      if (res.ok && res.data) setState(res.data);
    } catch {
      // The SW can restart mid-call, which rejects sendMessage — keep the previous state
    }
  }, []);

  useEffect(() => {
    void refresh();
    const listener = (changes: Record<string, chrome.storage.StorageChange>, areaName?: string) => {
      if (isStateRefreshChange(changes, areaName)) void refresh();
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, [refresh]);

  useEffect(() => {
    if (
      state &&
      !state.tokenPresent &&
      state.settings.storageMode !== 'local' &&
      server.status === 'online' &&
      !server.authRequired
    ) {
      void refresh();
    }
  }, [state, server.status, server.authRequired, refresh]);

  const switchToLocal = () => {
    void send({ type: 'SET_SETTING', key: 'storageMode', value: 'local' })
      .then((res) => {
        if (res.ok) void refresh();
        else reportFailure(res, 'settings.saveFailed', t);
      })
      .catch(() => reportCrash(t));
  };

  if (!state) return <PopupLoading />;
  const liveSessionId = state.bindings.find((b) => b.windowId === state.currentWindowId)?.sessionId;
  const liveSession = state.sessions.find((s) => s.id === liveSessionId);

  // The popup has no sender.tab, so the worker resolves this window with getCurrent (see the
  // SESSION_SAVE_WINDOW / LOAD_SESSION comments in handlers.ts).
  const previewLoad = (sessionId: string) => {
    if (!sessionId) return;
    send<LoadPreview>({ type: 'LOAD_PREVIEW', sessionId })
      .then((res) => {
        if (!res.ok || !res.data) {
          reportFailure(res, 'error.sessionLoadFailed', t);
          return;
        }
        if (res.data.alreadyLoaded) return;
        setStrays(res.data.targetEmpty ? 'merge' : 'new');
        setPending({ sessionId, preview: res.data });
      })
      .catch(() => reportCrash(t));
  };

  const confirmLoad = () => {
    if (!pending) return;
    send({
      type: 'LOAD_SESSION',
      sessionId: pending.sessionId,
      strays,
    })
      .then((res) => {
        if (!res.ok) reportFailure(res, 'error.sessionLoadFailed', t);
        else setPending(null);
      })
      .catch(() => reportCrash(t));
  };

  const saveWindow = () => {
    void refresh();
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
            <select aria-label={t('popup.changeBoundAria')} value={liveSessionId ?? ''} onChange={(e) => previewLoad(e.target.value)}>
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
          {pending && (
            <div className="popup-load">
              {pending.preview.loadedInWindowId !== undefined ? (
                <>
                  <p>{t('load.loadedElsewhere')}</p>
                  <div className="dialog-actions">
                    <button
                      onClick={() =>
                        void send({ type: 'FOCUS_WINDOW', windowId: pending.preview.loadedInWindowId! }).then((res) =>
                          reportFailure(res, 'error.windowGone', t),
                        )
                      }
                    >
                      {t('load.showWindow')}
                    </button>
                    <button onClick={() => setPending(null)}>{t('common.cancel')}</button>
                  </div>
                </>
              ) : (
                <>
                  {pending.preview.close > 0 && <p>{t('load.countClose', { count: pending.preview.close })}</p>}
                  {pending.preview.open > 0 && <p>{t('load.countOpen', { count: pending.preview.open })}</p>}
                  {pending.preview.strays > 0 && (
                    <fieldset>
                      <legend>{t('load.countStrays', { count: pending.preview.strays })}</legend>
                      {(['new', 'merge', 'discard'] as const).map((choice) => (
                        <label key={choice}>
                          <input
                            type="radio"
                            name="strays"
                            checked={strays === choice}
                            onChange={() => setStrays(choice)}
                          />
                          {t(
                            choice === 'new'
                              ? 'load.straysNew'
                              : choice === 'merge'
                                ? 'load.straysMerge'
                                : 'load.straysDiscard',
                          )}
                        </label>
                      ))}
                    </fieldset>
                  )}
                  <div className="dialog-actions">
                    <button className="primary" onClick={confirmLoad}>
                      {t('load.confirm')}
                    </button>
                    <button onClick={() => setPending(null)}>{t('common.cancel')}</button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {state.settings.storageMode !== 'local' && server.status === 'waking' && (
        <div className="popup-waking" role="status">
          <span className="skeleton-row" />
          <p>{t('auth.wakingNotice', { seconds: server.elapsedSec })}</p>
        </div>
      )}
      {state.tokenPresent ? (
        <QuickActions state={state} bound={Boolean(liveSession)} onSaveWindow={saveWindow} />
      ) : (
        <AuthForm onUseLocal={switchToLocal} />
      )}
      <SessionList sessions={state.sessions} liveSessionId={liveSessionId} />
      <footer className="popup-foot">
        <span className={`server-status server-status--${server.status}`}>
          <span className="dot" aria-hidden="true" />
          {t(
            server.status === 'local'
              ? 'server.statusLocal'
              : server.status === 'online'
                ? 'server.statusOnline'
                : server.status === 'waking'
                  ? 'server.statusWaking'
                  : server.status === 'offline'
                    ? 'server.statusOffline'
                    : 'server.statusChecking',
          )}
        </span>
        <span>v0.4.0</span>
      </footer>
    </div>
  );
}
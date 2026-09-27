import { useCallback, useEffect, useState } from 'react';
import type { StatePayload } from '../shared/protocol';
import type { BackendSession } from '../shared/types';
import { useI18n } from '../shared/i18n/I18nProvider';
import { send } from './service';
import { useTheme } from '../shared/useTheme';
import { SessionRail } from './SessionRail';
import { SessionDetail } from './SessionDetail';
import { ConfirmDialog, type ConfirmSpec } from './ConfirmDialog';
import { SearchBar } from './SearchBar';
import { SettingsPanel } from './SettingsPanel';
import { HelpPanel } from './HelpPanel';
import { LoadingSkeleton } from './states/LoadingSkeleton';
import { EmptyState } from './states/EmptyState';
import { ErrorState } from './states/ErrorState';
import { LoggedOut } from './states/LoggedOut';
import { toast } from '../shared/toast';

export function App() {
  const [state, setState] = useState<StatePayload | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [session, setSession] = useState<BackendSession | null>(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [sessionTick, setSessionTick] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [reveal, setReveal] = useState<{ tabId: string; at: number } | null>(null);
  const { t } = useI18n();

  useTheme(state?.settings.theme ?? 'system');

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
    const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
      void refreshState();
      if (changes.sessionTouchedAt) setSessionTick((n) => n + 1);
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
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
  }, [activeId, state?.tokenPresent, sessionTick]);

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
  if (state.sessions.length === 0)
    return (
      <EmptyState
        onCreated={(id) => {
          setActiveId(id);
          void refreshState();
        }}
      />
    );

  const liveBinding = state.bindings.find((b) => b.windowId === state.currentWindowId);
  const liveSessionId = liveBinding?.sessionId ?? null;
  const activeMeta = state.sessions.find((s) => s.id === activeId);

  // Derived here, not in the click handler: state holds only which session is pending, so a
  // language change re-derives the strings while the dialog is open instead of leaving the
  // title, the message and the confirm label in the language it was opened in.
  const deleteTarget = state.sessions.find((s) => s.id === deleteConfirmId);
  const deleteConfirm: ConfirmSpec | null = deleteConfirmId
    ? {
        title: t('manager.deleteSessionConfirmTitle'),
        // A session that vanished from state.sessions while the dialog was open degrades to
        // the generic wording rather than a name that no longer exists.
        message: deleteTarget
          ? t('manager.deleteSessionConfirmMessage', {
              name: deleteTarget.name,
              tabs: deleteTarget.tabCount,
              groups: deleteTarget.groupCount,
            })
          : t('manager.deleteSessionConfirmGeneric'),
        confirmLabel: t('common.delete'),
        danger: true,
        onConfirm: () => {
          setDeleteConfirmId(null);
          void send({ type: 'SESSION_DELETE', id: deleteConfirmId }).then(() => {
            void refreshState();
            setActiveId((cur) => {
              if (cur !== deleteConfirmId) return cur;
              const rest = state.sessions.filter((s) => s.id !== deleteConfirmId);
              return rest[0]?.id ?? null;
            });
          });
        },
      }
    : null;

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
        onDelete={(id) => setDeleteConfirmId(id)}
        onBind={(id) => {
          void send({ type: 'BIND_SESSION', sessionId: id }).then(() => void refreshState());
        }}
      />
      <main className="manager-main">
        <div className="topbar">
          <div className="search">
            <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
              <circle cx="112" cy="112" r="72" />
              <path d="M168 168l58 58" />
            </svg>
            {activeId ? (
              <SearchBar
                sessionId={activeId}
                session={session}
                onReveal={(tabId) => setReveal({ tabId, at: Date.now() })}
              />
            ) : null}
          </div>
          <span className="kbd">Ctrl K</span>
          <div className="meta">
            <span className="count">
              {activeMeta?.tabCount != null && activeMeta.groupCount != null
                ? t('manager.tabsGroupsCount', {
                    tabs: activeMeta.tabCount,
                    groups: activeMeta.groupCount,
                  })
                : ''}
            </span>
            <button
              type="button"
              className="primary"
              disabled={syncing}
              style={{ width: 'auto' }}
              onClick={() => {
                setSyncing(true);
                void send({ type: 'CAPTURE_NOW' })
                  .then((res) => {
                    if (res?.ok) toast(t('popup.syncDone'), 'success');
                    else toast(t('popup.syncFailed'), 'error');
                  })
                  .catch(() => toast(t('popup.syncFailed'), 'error'))
                  .finally(() => {
                    setSyncing(false);
                    void refreshState();
                  });
              }}
            >
              {syncing ? t('popup.syncing') : t('popup.syncNow')}
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={t('manager.helpAria')}
              title={t('manager.helpTitle')}
              onClick={() => setHelpOpen((o) => !o)}
            >
              <span aria-hidden="true" style={{ fontWeight: 700 }}>?</span>
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={t('manager.settings')}
              title={t('manager.settings')}
              onClick={() => setSettingsOpen((o) => !o)}
            >
              <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
                <circle cx="128" cy="128" r="40" />
                <path d="M128 24v24M128 208v24M24 128h24M208 128h24" />
                <path d="M53 53l17 17M186 186l17 17M203 53l-17 17M70 186l-17 17" />
              </svg>
            </button>
          </div>
        </div>
        {settingsOpen && <SettingsPanel settings={state.settings} />}
        {helpOpen && <HelpPanel />}
        {sessionLoading && !session ? (
          <LoadingSkeleton />
        ) : session ? (
          <SessionDetail
            key={session.id}
            session={session}
            openUrls={state.openUrls}
            keepUrls={state.keepUrls ?? []}
            revealTabId={reveal?.tabId ?? ''}
            revealNonce={reveal?.at ?? 0}
          />
        ) : (
          <EmptyState />
        )}
      </main>
      {deleteConfirm && <ConfirmDialog spec={deleteConfirm} onCancel={() => setDeleteConfirmId(null)} />}
    </div>
  );
}
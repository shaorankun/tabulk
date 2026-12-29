import { useState } from 'react';
import type { MessageKey } from '../i18n/messages';
import {
  closeToSaveSession,
  computeTopDomains,
  countSessionTabs,
  createInitialPreviewState,
  loadPreviewSession,
  restoreMissingTabs,
  toggleTabKeep,
  undoLastPreviewAction,
  type PreviewState,
} from '../data/previewData';
import { LogoMark } from './LogoMark';
import { Reveal } from './Reveal';

type PreviewMode = 'manager' | 'popup' | 'console';

interface ToastState {
  message: string;
  canUndo: boolean;
}

interface InteractivePreviewProps {
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
}

export function InteractivePreview({ t }: InteractivePreviewProps) {
  const [mode, setMode] = useState<PreviewMode>('manager');
  const [state, setState] = useState<PreviewState>(() => createInitialPreviewState());
  const [query, setQuery] = useState('');
  const [toast, setToast] = useState<ToastState | null>(null);
  const [syncedFlash, setSyncedFlash] = useState(false);

  const selectedSession =
    state.sessions.find((s) => s.id === state.selectedSessionId) ?? state.sessions[0];
  const loadedSession =
    state.sessions.find((s) => s.id === state.loadedSessionId) ?? state.sessions[0];
  const loadedCounts = countSessionTabs(loadedSession);
  const totalOpenNow = state.sessions.reduce((sum, s) => sum + countSessionTabs(s).open, 0);
  const todayPoint = state.daily[state.daily.length - 1];
  const todayTotal = todayPoint.closedMb + todayPoint.suspendedMb;
  const maxDayMb = Math.max(
    1,
    ...state.daily.map((d) => d.closedMb + d.suspendedMb),
  );
  const topDomains = computeTopDomains(state.sessions);

  const trimmed = query.trim().toLowerCase();
  const filteredGroups = selectedSession.groups
    .map((g) => ({
      ...g,
      tabs: trimmed
        ? g.tabs.filter(
            (tab) =>
              tab.title.toLowerCase().includes(trimmed) ||
              tab.domain.toLowerCase().includes(trimmed),
          )
        : g.tabs,
    }))
    .filter((g) => g.tabs.length > 0);

  const handleCloseToSave = (sessionId: string) => {
    const { next, closedCount, savedMb } = closeToSaveSession(state, sessionId);
    if (closedCount === 0) {
      setToast({ message: t('preview.toastNothingClose'), canUndo: false });
      return;
    }
    setState(next);
    setToast({
      message: t('preview.toastClosed', { count: closedCount, mb: savedMb }),
      canUndo: true,
    });
  };

  const handleRestoreMissing = (sessionId: string) => {
    const { next, restoredCount } = restoreMissingTabs(state, sessionId);
    if (restoredCount === 0) {
      setToast({ message: t('preview.toastNothingRestore'), canUndo: false });
      return;
    }
    setState(next);
    setToast({
      message: t('preview.toastRestored', { count: restoredCount }),
      canUndo: true,
    });
  };

  const handleLoadSession = (sessionId: string, name: string) => {
    setState(loadPreviewSession(state, sessionId));
    setToast({
      message: t('preview.toastLoaded', { name }),
      canUndo: true,
    });
  };

  const handleUndo = () => {
    setState(undoLastPreviewAction(state));
    setToast(null);
  };

  const handleSync = () => {
    setSyncedFlash(true);
    setToast({ message: t('preview.toastSynced'), canUndo: false });
    window.setTimeout(() => setSyncedFlash(false), 1200);
  };

  return (
    <section className="section">
      <div className="section-label">
        <span>{t('preview.sectionLabel')}</span>
        <span className="mono-hint">{t('preview.hint')}</span>
      </div>
      <div className="preview-wrap">
        <Reveal>
          <div className="preview-frame">
          <div className="preview-chrome">
            <div className="preview-tabs" role="tablist" aria-label={t('preview.sectionLabel')}>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'manager'}
                className={`preview-tab${mode === 'manager' ? ' active' : ''}`}
                onClick={() => setMode('manager')}
              >
                {t('preview.tabManager')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'popup'}
                className={`preview-tab${mode === 'popup' ? ' active' : ''}`}
                onClick={() => setMode('popup')}
              >
                {t('preview.tabPopup')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'console'}
                className={`preview-tab${mode === 'console' ? ' active' : ''}`}
                onClick={() => setMode('console')}
              >
                {t('preview.tabConsole')}
              </button>
            </div>
            <div className="preview-status">
              {t('preview.consoleTotal')}: <strong className="mono">{state.totalSavedMb} MB</strong>
            </div>
          </div>

          {mode === 'manager' && (
            <div className="mock-manager">
              <aside className="mock-rail" aria-label={t('preview.railHeader')}>
                <div className="mock-rail-head">{t('preview.railHeader')}</div>
                {state.sessions.map((s) => {
                  const counts = countSessionTabs(s);
                  const isLoaded = s.id === state.loadedSessionId;
                  const isSelected = s.id === state.selectedSessionId;
                  return (
                    <div
                      key={s.id}
                      role="button"
                      tabIndex={0}
                      className={`mock-session-row${isSelected ? ' selected' : ''}${isLoaded ? ' loaded' : ''}`}
                      onClick={() => setState({ ...state, selectedSessionId: s.id })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setState({ ...state, selectedSessionId: s.id });
                        }
                      }}
                    >
                      <span className="mock-session-meta">
                        <span className="mock-session-name">
                          {s.bin} {s.name}
                        </span>
                        <span className="mock-session-sub">
                          {isLoaded ? t('preview.railLoaded') : t('preview.railDormant')} ·{' '}
                          {t('preview.tabsCount', { count: counts.total })}
                        </span>
                      </span>
                      {!isLoaded && (
                        <button
                          type="button"
                          className="mock-load-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleLoadSession(s.id, s.name);
                          }}
                        >
                          {t('preview.loadBtn')}
                        </button>
                      )}
                    </div>
                  );
                })}
              </aside>

              <div className="mock-main">
                <div className="mock-topbar">
                  <input
                    type="search"
                    className="mock-search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t('preview.searchPlaceholder')}
                    aria-label={t('preview.searchAria')}
                  />
                  <button
                    type="button"
                    className="mock-action-btn"
                    onClick={() => handleRestoreMissing(selectedSession.id)}
                  >
                    {t('preview.actionRestoreMissing')}
                  </button>
                  <button
                    type="button"
                    className="mock-action-btn primary"
                    onClick={() => handleCloseToSave(selectedSession.id)}
                  >
                    {t('preview.actionCloseToSave')}
                  </button>
                </div>

                <div className="mock-shelf">
                  {filteredGroups.length === 0 ? (
                    <p className="mock-empty">
                      {t('preview.noSearchMatches', { query: query.trim() })}
                    </p>
                  ) : (
                    filteredGroups.map((g) => (
                      <div key={g.id} className="mock-group">
                        <div className="mock-group-head">
                          <span className={`swatch-bar swatch-${g.color}`} aria-hidden="true" />
                          <span>{g.name}</span>
                          <span className="mock-group-count">{g.tabs.length}</span>
                        </div>
                        {g.tabs.map((tab) => {
                          const dotClass = tab.open
                            ? 'open'
                            : tab.keep
                              ? 'keep'
                              : 'closed';
                          const statusLabel = tab.open
                            ? t('preview.statusOpen')
                            : tab.keep
                              ? t('preview.statusKept')
                              : t('preview.statusClosed');
                          return (
                            <div key={tab.id} className="mock-tab-row">
                              <span
                                className={`status-dot ${dotClass}`}
                                title={statusLabel}
                                aria-label={statusLabel}
                              />
                              <span className="mock-tab-title">{tab.title}</span>
                              <span className="mock-tab-domain">{tab.domain}</span>
                              <span className="mock-tab-mb">~{tab.mb}MB</span>
                              <button
                                type="button"
                                className={`mock-keep-btn${tab.keep ? ' on' : ''}`}
                                aria-pressed={tab.keep}
                                aria-label={
                                  tab.keep ? t('preview.keepOff') : t('preview.keepOn')
                                }
                                title={
                                  tab.keep ? t('preview.keepOff') : t('preview.keepOn')
                                }
                                onClick={() =>
                                  setState(toggleTabKeep(state, selectedSession.id, tab.id))
                                }
                              >
                                {tab.keep ? 'KEPT' : 'KEEP'}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {mode === 'popup' && (
            <div className="mock-popup-stage">
              <div className="mock-popup-ticket">
                <div className="popup-head">
                  <span className="popup-brand">
                    <LogoMark size={18} />
                    <span>Tabulk</span>
                  </span>
                  <span className="popup-live-chip">
                    <span className="status-dot open" aria-hidden="true" />
                    live
                  </span>
                </div>
                <div className="popup-binding">
                  <span className="popup-overline">{t('preview.popupBound')}</span>
                  <span className="popup-session-title">
                    {loadedSession.bin} {loadedSession.name}
                  </span>
                  <span className="mock-tab-domain">
                    {t('preview.openCount', { count: loadedCounts.open })} ·{' '}
                    {t('preview.tabsCount', { count: loadedCounts.total })}
                  </span>
                </div>
                <div className="popup-actions">
                  <button
                    type="button"
                    className="mock-action-btn primary"
                    onClick={handleSync}
                  >
                    {syncedFlash ? t('preview.actionSynced') : t('preview.actionSyncNow')}
                  </button>
                  <button
                    type="button"
                    className="mock-action-btn"
                    onClick={() => handleRestoreMissing(loadedSession.id)}
                  >
                    {t('preview.actionRestoreMissing')}
                  </button>
                  <button
                    type="button"
                    className="mock-action-btn"
                    onClick={() => handleCloseToSave(loadedSession.id)}
                  >
                    {t('preview.actionCloseToSave')}
                  </button>
                </div>
                <div className="popup-foot">
                  <span>{t('preview.popupFoot')}</span>
                  <span>{state.totalSavedMb} MB</span>
                </div>
              </div>
              <p className="popup-note">{t('preview.popupNote')}</p>
            </div>
          )}

          {mode === 'console' && (
            <div className="mock-console">
              <div className="console-head">
                <div>
                  <h3 className="console-title">{t('preview.consoleTitle')}</h3>
                  <p className="console-sub">{t('preview.consoleSubtitle')}</p>
                </div>
              </div>

              <div className="console-kpis">
                <div className="console-kpi">
                  <span className="console-kpi-label">{t('preview.consoleTotal')}</span>
                  <span className="console-kpi-value">{state.totalSavedMb} MB</span>
                </div>
                <div className="console-kpi">
                  <span className="console-kpi-label">{t('preview.consoleToday')}</span>
                  <span className="console-kpi-value">{todayTotal} MB</span>
                </div>
                <div className="console-kpi">
                  <span className="console-kpi-label">{t('preview.consoleOpenNow')}</span>
                  <span className="console-kpi-value">{totalOpenNow}</span>
                </div>
              </div>

              <div className="console-body">
                <div className="console-panel">
                  <div className="console-panel-head">
                    <span>{t('preview.consoleChartLabel')}</span>
                    <span className="console-legend">
                      <span className="legend-item">
                        <span className="legend-box" style={{ background: 'var(--accent)' }} />
                        {t('preview.consoleLegendClosed')}
                      </span>
                      <span className="legend-item">
                        <span className="legend-box" style={{ background: '#7cb0ea' }} />
                        {t('preview.consoleLegendSuspended')}
                      </span>
                    </span>
                  </div>
                  <div className="bar-chart" role="img" aria-label={t('preview.consoleChartLabel')}>
                    {state.daily.map((d) => {
                      const closedPct = Math.round((d.closedMb / maxDayMb) * 100);
                      const suspPct = Math.round((d.suspendedMb / maxDayMb) * 100);
                      return (
                        <div key={d.label} className="bar-col">
                          <div className="bar-stack" style={{ height: '100%' }}>
                            <div
                              className="bar-seg-suspended"
                              style={{ height: `${suspPct}%` }}
                              title={`${d.label} suspended: ${d.suspendedMb} MB`}
                            />
                            <div
                              className="bar-seg-closed"
                              style={{ height: `${closedPct}%` }}
                              title={`${d.label} closed: ${d.closedMb} MB`}
                            />
                          </div>
                          <span className="bar-label">{d.label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="console-panel">
                  <div className="console-panel-head">
                    <span>{t('preview.consoleTopDomains')}</span>
                  </div>
                  <ul className="domain-list">
                    {topDomains.map((row) => (
                      <li key={row.domain}>
                        <span>{row.domain}</span>
                        <span className="domain-mb">{row.mb} MB</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {toast && (
            <div className="preview-toast" role="status" aria-live="polite">
              <span>{toast.message}</span>
              {toast.canUndo && (
                <button type="button" className="toast-btn" onClick={handleUndo}>
                  {t('preview.undo')}
                </button>
              )}
              <button
                type="button"
                className="toast-dismiss"
                aria-label={t('preview.dismiss')}
                onClick={() => setToast(null)}
              >
                ×
              </button>
            </div>
          )}
        </div>
        </Reveal>
      </div>
    </section>
  );
}

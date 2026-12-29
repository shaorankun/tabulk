import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LoadPreview, StatePayload } from '../shared/protocol';
import type { BackendSession } from '../shared/types';
import { useI18n } from '../shared/i18n/I18nProvider';
import { createSession, send } from './service';
import { CommandPalette } from './CommandPalette';
import { buildCommands, type Command } from './commands';
import { useTheme } from '../shared/useTheme';
import { useServerStatus } from '../shared/useServerStatus';
import { MAX_IMPORT_BYTES } from '../shared/exportFile';
import { SessionRail } from './SessionRail';
import { SessionDetail } from './SessionDetail';
import { ConfirmDialog, type ConfirmSpec } from './ConfirmDialog';
import { Modal } from './Modal';
import { SearchBar } from './SearchBar';
import { SettingsPanel } from './SettingsPanel';
import { HelpPanel } from './HelpPanel';
import { MaintenancePanel } from './MaintenancePanel';
import { HistoryPanel } from './HistoryPanel';
import { SavingsDashboard } from './SavingsDashboard';
import { LoadDialog, type StrayChoice } from './LoadDialog';
import type { MaintenanceReport } from '../shared/engine/maintenance';
import { LoadingSkeleton } from './states/LoadingSkeleton';
import { EmptyState } from './states/EmptyState';
import { ErrorState } from './states/ErrorState';
import { LoggedOut } from './states/LoggedOut';
import { toast } from '../shared/toast';
import { showClientUndoToast } from '../shared/clientUndoToast';
import { isStateRefreshChange } from '../shared/storage';
import { showUndoToast } from './undoToast';
import { errorMessage } from '../shared/i18n/errors';
import { reportCrash, reportFailure } from '../shared/failures';
import { modifierKeyLabel } from '../shared/platform';

export function App() {
  const [state, setState] = useState<StatePayload | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [session, setSession] = useState<BackendSession | null>(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [sessionTick, setSessionTick] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [maintenanceOpen, setMaintenanceOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [view, setView] = useState<'sessions' | 'savings'>('sessions');
  const [maintenanceBySession, setMaintenanceBySession] = useState<Record<string, MaintenanceReport>>({});
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [loadPreview, setLoadPreview] = useState<{ sessionId: string; preview: LoadPreview } | null>(
    null,
  );
  const [reveal, setReveal] = useState<{ tabId: string; at: number } | null>(null);
  const [railOpen, setRailOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const layoutRef = useRef<HTMLDivElement>(null);
  // Set once the user picks a session by hand, so the auto-select below stops overriding them.
  const userPicked = useRef(false);
  // A reveal armed by a dormant search hit (W17): it runs only after the load succeeds.
  const pendingReveal = useRef<{ tabId: string; sessionId: string } | null>(null);
  const { t } = useI18n();

  useTheme(state?.settings.theme ?? 'system');
  const server = useServerStatus(state?.settings.storageMode, state?.settings.apiBaseUrl);

  // Backs the "Ctrl K" badge in the topbar, which had been advertising a shortcut that was
  // never wired up. Ctrl or Cmd, because they are the same physical chord. Skipped while a
  // modal is open: that dialog is a focus trap, and moving focus out of it would drop the
  // user on the page behind while the dialog still claims aria-modal.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'k' || !(e.ctrlKey || e.metaKey)) return;
      if (document.querySelector('.modal')) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Ctrl/Cmd+P opens the palette. Same shape as the Ctrl K handler above, and skipped for the
  // same reason: an open modal is the focus trap, so a second dialog on top of it is wrong.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'p' || !(e.ctrlKey || e.metaKey)) return;
      if (document.querySelector('.modal')) return;
      e.preventDefault();
      setPaletteOpen(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Escape closes the drawer, unless a modal is open: that dialog is the focus trap, and its
  // own Escape handler dismisses it. Letting the same keypress also toggle a drawer hidden
  // behind the dialog would be a second, invisible state change on one key.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.modal')) return;
      setRailOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const refreshState = useCallback(async () => {
    const res = await send({ type: 'GET_STATE' });
    if (res.ok && res.data) {
      const s = res.data as StatePayload;
      setState(s);
      setActiveId((cur) => {
        // The window's binding is the default selection (W10/W15). A manual pick wins, so a
        // user browsing a dormant session is not snapped back on every storage event.
        if (!userPicked.current) {
          const bound = s.bindings.find((b) => b.windowId === s.currentWindowId)?.sessionId;
          if (bound && s.sessions.some((x) => x.id === bound)) return bound;
        }
        // A selection is only kept while the session still exists: deleting the active session
        // (here or in another window) would otherwise leave the dead id selected, its detail
        // fetch would 404 and the ErrorState would replace the whole manager.
        if (cur && s.sessions.some((x) => x.id === cur)) return cur;
        return s.sessions[0]?.id ?? null;
      });
    }
  }, []);

  useEffect(() => {
    void refreshState();
  }, [refreshState]);

  useEffect(() => {
    if (
      state &&
      !state.tokenPresent &&
      state.settings.storageMode !== 'local' &&
      server.status === 'online' &&
      !server.authRequired
    ) {
      void refreshState();
    }
  }, [state, server.status, server.authRequired, refreshState]);

  useEffect(() => {
    const listener = (changes: Record<string, chrome.storage.StorageChange>, areaName?: string) => {
      if (isStateRefreshChange(changes, areaName)) void refreshState();
      // The binding describes which session is live here; a change re-selects it (above) and
      // re-fetches the detail, because the same session id now means a different workspace.
      if (changes.windowBindings) setSessionTick((n) => n + 1);
      if (changes.sessionTouchedAt) setSessionTick((n) => n + 1);
      if (changes.maintenanceBySession) {
        setMaintenanceBySession(
          (changes.maintenanceBySession.newValue as Record<string, MaintenanceReport>) ?? {},
        );
      }
      const nextHistory = changes.clientHistory?.newValue as
        | { entries?: { id: string; kind?: string }[]; cursor?: number }
        | undefined;
      const prevHistory = changes.clientHistory?.oldValue as
        | { entries?: { id: string }[] }
        | undefined;
      const last = nextHistory?.cursor && nextHistory.entries?.length
        ? nextHistory.entries[nextHistory.cursor - 1]
        : undefined;
      const known = new Set((prevHistory?.entries ?? []).map((e) => e.id));
      if (last?.kind === 'stale-archive' && !known.has(last.id)) {
        showClientUndoToast(t('undo.toast.archived'), () => send({ type: 'CLIENT_UNDO' }), t);
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, [refreshState, t]);

  // The reports are written by the background, so unlike the session they have no message to
  // answer with - seed them from storage once, then the listener above keeps them current.
  useEffect(() => {
    void chrome.storage.local.get('maintenanceBySession').then((stored) => {
      setMaintenanceBySession(
        (stored.maintenanceBySession as Record<string, MaintenanceReport>) ?? {},
      );
    });
  }, []);

  useEffect(() => {
    if (!activeId || !state?.tokenPresent) return;
    let cancelled = false;
    setSessionLoading(true);
    send({ type: 'GET_SESSION', sessionId: activeId })
      .then((res) => {
        if (cancelled) return;
        if (res.ok && res.data) setSession(res.data as BackendSession);
        else if (!res.ok && res.error === 'session-not-found') {
          // The session was deleted while it was selected (the delete refetch can race the
          // selection change). Drop the dead selection and re-derive instead of replacing the
          // manager with an error screen the user cannot act on.
          setSession(null);
          void refreshState();
        } else setError(res.ok ? '' : res.error);
      })
      .catch(() => !cancelled && setError('session-load-failed'))
      .finally(() => !cancelled && setSessionLoading(false));
    return () => {
      cancelled = true;
    };
  }, [activeId, state?.tokenPresent, sessionTick, refreshState]);

  // Derived above the early returns so the hook order never changes. The bound session is read
  // from state here, not from the shell's own `liveSessionId` below, which is computed after the
  // early returns this hook cannot sit past.
  const boundSessionId =
    state?.bindings.find((b) => b.windowId === state.currentWindowId)?.sessionId ?? null;

  const downloadSession = (id: string) => {
    void send({ type: 'EXPORT_SESSION', id })
      .then((res) => {
        if (!res.ok) {
          toast(errorMessage(res.error, t), 'error');
          return;
        }
        const { filename, text } = res.data as { filename: string; text: string };
        const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
      })
      .catch((e) => toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error'));
  };

  const importSessionFile = async (file: File) => {
    if (file.size > MAX_IMPORT_BYTES) {
      toast(t('error.exportTooLarge'), 'error');
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      toast(t('import.invalidFile'), 'error');
      return;
    }
    try {
      const res = await send({ type: 'IMPORT_SESSION', text });
      if (!res.ok) {
        toast(errorMessage(res.error, t), 'error');
        return;
      }
      const data = res.data as { tabCount: number };
      toast(t('import.done', { tabs: data.tabCount }), 'success');
      void refreshState();
    } catch (e) {
      toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error');
    }
  };

  useEffect(() => {
    if (!layoutOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!layoutRef.current?.contains(e.target as Node)) setLayoutOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLayoutOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [layoutOpen]);
  const sortActiveSession = () => {
    const target = boundSessionId ?? activeId;
    if (!target) return;
    void send({ type: 'SORT_SESSION', sessionId: target })
      .then((res) => {
        if (!res.ok) {
          toast(errorMessage(res.error, t), 'error');
          return;
        }
        const data = res.data as {
          moved: number;
          grouped: number;
          strays: number;
          style?: 'native' | 'flat';
        };
        toast(
          data.style === 'flat'
            ? t('sort.doneFlat', { tabs: data.moved })
            : t('sort.done', { tabs: data.moved, groups: data.grouped }),
          'success',
        );
      })
      .catch((e) => toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error'));
  };

  const setGrouping = (mode: 'group' | 'ungroup') => {
    const target = boundSessionId ?? activeId;
    if (!target) return;
    void send({ type: 'SET_WINDOW_GROUPING', sessionId: target, mode })
      .then((res) => {
        if (!res.ok) {
          reportFailure(res, 'error.groupingFailed', t);
          return;
        }
        const data = res.data as { ungrouped?: number; moved?: number; grouped?: number };
        toast(
          mode === 'ungroup'
            ? t('group.ungrouped', { tabs: data.ungrouped ?? 0 })
            : t('group.grouped', { tabs: data.moved ?? 0, groups: data.grouped ?? 0 }),
          'success',
        );
      })
      .catch(() => reportCrash(t));
  };

  const paletteCommands = useMemo<Command[]>(
    () =>
      state
        ? buildCommands(
            {
              sessions: state.sessions,
              activeSessionId: activeId,
              liveSessionId: boundSessionId,
              theme: state.settings.theme ?? 'system',
              actions: {
                sync: () => {
                  setSyncing(true);
                  void send({ type: 'CAPTURE_NOW' })
                    .then((res) => {
                      if (res?.ok) toast(t('popup.syncDone'), 'success');
                      else reportFailure(res, 'popup.syncFailed', t);
                    })
                    .catch(() => reportCrash(t))
                    .finally(() => {
                      setSyncing(false);
                      void refreshState();
                    });
                },
                closeToSave: () => {
                  const target = boundSessionId ?? activeId;
                  if (target)
                    void send({ type: 'CLOSE_TO_SAVE', sessionId: target })
                      .then((res) => reportFailure(res, 'popup.closeToSaveFailed', t))
                      .catch(() => reportCrash(t));
                },
                newSession: () => {
                  void createSession(t('manager.newSessionName'))
                    .then((res) => {
                      const id = res.ok ? (res.data as { id?: string } | undefined)?.id : undefined;
                      if (!id) {
                        reportFailure(res, 'error.createFailed', t);
                        return;
                      }
                      userPicked.current = true;
                      setActiveId(id);
                      void refreshState();
                    })
                    .catch(() => reportCrash(t));
                },
                deleteActiveSession: () => activeId && setDeleteConfirmId(activeId),
                exportSession: () => {
                  if (activeId) downloadSession(activeId);
                },
                importSession: () => importRef.current?.click(),
                sortSession: sortActiveSession,
                ungroupWindow: () => setGrouping('ungroup'),
                groupWindow: () => setGrouping('group'),
                openSavings: () => setView('savings'),
                switchSession: (id) => {
                  userPicked.current = true;
                  setActiveId(id);
                },
                setTheme: (theme) =>
                  void send({ type: 'SET_SETTING', key: 'theme', value: theme })
                    .then((res) => reportFailure(res, 'settings.saveFailed', t))
                    .catch(() => reportCrash(t)),
                openSettings: () => setSettingsOpen(true),
                openHelp: () => setHelpOpen(true),
                openMaintenance: () => setMaintenanceOpen(true),
                focusSearch: () => searchRef.current?.focus(),
              },
            },
            t,
          )
        : [],
    [state, activeId, boundSessionId, refreshState, t],
  );

  const switchToLocal = () => {
    void send({ type: 'SET_SETTING', key: 'storageMode', value: 'local' })
      .then((res) => {
        if (res.ok) void refreshState();
        else reportFailure(res, 'settings.saveFailed', t);
      })
      .catch(() => reportCrash(t));
  };

  if (!state) return <LoadingSkeleton />;
  if (!state.tokenPresent)
    return (
      <LoggedOut
        serverStatus={server.status}
        elapsedSec={server.elapsedSec}
        onUseLocal={switchToLocal}
        onRetry={server.retry}
      />
    );
  if (error)
    return (
      <ErrorState
        code={error}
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
          userPicked.current = true;
          setActiveId(id);
          void refreshState();
        }}
      />
    );

  const liveBinding = state.bindings.find((b) => b.windowId === state.currentWindowId);
  const liveSessionId = liveBinding?.sessionId ?? null;
  const activeMeta = state.sessions.find((s) => s.id === activeId);
  const maintenanceReport = activeId ? maintenanceBySession[activeId] ?? null : null;

  const beginLoad = (sessionId: string) => {
    void send({ type: 'LOAD_PREVIEW', sessionId })
      .then((res) => {
        if (!res.ok) {
          pendingReveal.current = null;
          setLoadPreview(null);
          toast(errorMessage(res.error, t), 'error');
          return;
        }
        const preview = res.data as LoadPreview | undefined;
        // Already live here: loading again is a no-op, so no dialog.
        if (!preview || preview.alreadyLoaded) return;
        setLoadPreview({ sessionId, preview });
      })
      .catch((e) => {
        pendingReveal.current = null;
        toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error');
      });
  };

  const confirmLoad = (strays: StrayChoice) => {
    if (!loadPreview) return;
    const { sessionId } = loadPreview;
    setLoadPreview(null);
    void send({ type: 'LOAD_SESSION', sessionId, strays })
      .then((res) => {
        if (!res.ok) {
          pendingReveal.current = null;
          toast(errorMessage(res.error, t), 'error');
          return;
        }
        // The binding now points at this session, so the auto-select may follow it again.
        userPicked.current = false;
        setActiveId(sessionId);
        setSessionTick((n) => n + 1);
        if (pendingReveal.current?.sessionId === sessionId) {
          const { tabId } = pendingReveal.current;
          pendingReveal.current = null;
          setReveal({ tabId, at: Date.now() });
        }
      })
      .catch((e) => {
        pendingReveal.current = null;
        toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error');
      });
  };

  const cancelLoad = () => {
    // W17: cancelling keeps the active session switched, but no tab is revealed.
    pendingReveal.current = null;
    setLoadPreview(null);
  };

  const revealHit = (tabId: string, fromSessionId: string) => {
    // A search result can outlive its session (deleted while the dropdown was open):
    // switching to a session that no longer exists makes GET_SESSION fail and `error`
    // replaces the whole manager. Only act when the target is still in the list.
    if (!state.sessions.some((s) => s.id === fromSessionId)) return;
    if (fromSessionId !== liveSessionId) {
      // W17: a dormant hit loads its session first; the confirm then arms the reveal.
      pendingReveal.current = { tabId, sessionId: fromSessionId };
      setActiveId(fromSessionId);
      beginLoad(fromSessionId);
      return;
    }
    setReveal({ tabId, at: Date.now() });
  };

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
          void send({ type: 'SESSION_DELETE', id: deleteConfirmId })
            .then((res) => {
              if (!res.ok) {
                // No session-delete-specific failure key exists, so a response with no `error`
                // code falls back to the generic message rather than `t(undefined)`.
                toast(res.error ? errorMessage(res.error, t) : t('error.unknownMessage'), 'error');
                return;
              }
              const operationId = (res.data as { operationId?: string } | undefined)?.operationId;
              showUndoToast(
                t('undo.toast.sessionDeleted', { name: deleteTarget?.name ?? '' }),
                operationId,
                t,
              );
              void refreshState();
              setActiveId((cur) => {
                if (cur !== deleteConfirmId) return cur;
                const rest = state.sessions.filter((s) => s.id !== deleteConfirmId);
                return rest[0]?.id ?? null;
              });
            })
            .catch((e) =>
              toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error'),
            );
        },
      }
    : null;

  return (
    <div className="manager">
      {/* Mounted only while open, and hidden by CSS above the breakpoint, so the scrim can
          never cover a wide window even if the state is somehow set there. */}
      {railOpen && <div className="rail-scrim" onClick={() => setRailOpen(false)} />}
      <SessionRail
        open={railOpen}
        sessions={state.sessions}
        activeId={activeId}
        liveSessionId={liveSessionId}
        dirty={state.dirty}
        serverStatus={server.status}
        onSelect={(id) => {
          userPicked.current = true;
          setActiveId(id);
          setView('sessions');
          setRailOpen(false);
        }}
        onCreated={(id) => {
          userPicked.current = true;
          setActiveId(id);
          void refreshState();
        }}
        onDelete={(id) => setDeleteConfirmId(id)}
        onLoad={beginLoad}
        onExport={downloadSession}
      />
      <main className="manager-main">
        <div className="topbar">
          <button
            type="button"
            className="icon-btn rail-toggle"
            aria-label={t('manager.railToggleAria')}
            title={t('manager.railToggleTitle')}
            aria-expanded={railOpen}
            onClick={() => setRailOpen((o) => !o)}
          >
            <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
              <path d="M32 64h192M32 128h192M32 192h192" />
            </svg>
          </button>
          <div className="search">
            <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
              <circle cx="112" cy="112" r="72" />
              <path d="M168 168l58 58" />
            </svg>
            {activeId ? (
              <SearchBar
                sessionId={activeId}
                session={session}
                inputRef={searchRef}
                onReveal={revealHit}
              />
            ) : null}
          </div>
          <span className="kbd">
            {modifierKeyLabel()} K
          </span>
          <div className="meta">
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
                    else reportFailure(res, 'popup.syncFailed', t);
                  })
                  .catch(() => reportCrash(t))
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
              aria-label={t('import.title')}
              title={t('import.title')}
              onClick={() => importRef.current?.click()}
            >
              <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round">
                <path d="M128 40v144" />
                <path d="M80 136l48 48 48-48" />
                <path d="M40 208h176" />
              </svg>
            </button>
            <div className="layout-menu" ref={layoutRef}>
              <button
                type="button"
                className="icon-btn"
                aria-label={t('layout.aria')}
                title={t('layout.aria')}
                aria-haspopup="menu"
                aria-expanded={layoutOpen}
                onClick={() => setLayoutOpen((v) => !v)}
              >
                <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M40 64h120" />
                  <path d="M40 128h88" />
                  <path d="M40 192h56" />
                  <path d="M200 96v112" />
                  <path d="M176 184l24 24 24-24" />
                </svg>
              </button>
              {layoutOpen && (
                <div className="layout-items" role="menu" aria-label={t('layout.aria')}>
                  <button type="button" role="menuitem" onClick={() => { setLayoutOpen(false); sortActiveSession(); }}>
                    {t('layout.sort')}
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setLayoutOpen(false); setGrouping('ungroup'); }}>
                    {t('layout.ungroup')}
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setLayoutOpen(false); setGrouping('group'); }}>
                    {t('layout.group')}
                  </button>
                </div>
              )}
            </div>
            <input
              ref={importRef}
              className="import-input"
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (file) void importSessionFile(file);
              }}
            />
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
              aria-label={t('maintenance.title')}
              title={t('maintenance.title')}
              onClick={() => setMaintenanceOpen((o) => !o)}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
              </svg>
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={t('history.openAria')}
              title={t('history.title')}
              onClick={() => setHistoryOpen((o) => !o)}
            >
              <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
                <circle cx="128" cy="128" r="96" />
                <path d="M128 72v64l44 24" />
              </svg>
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={t('savings.title')}
              title={t('savings.title')}
              aria-pressed={view === 'savings'}
              onClick={() => setView((v) => (v === 'savings' ? 'sessions' : 'savings'))}
            >
              <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round">
                <path d="M40 200h176" />
                <path d="M64 200V120" />
                <path d="M120 200V72" />
                <path d="M176 200V144" />
              </svg>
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
        {view === 'sessions' && session && activeMeta && (
          <div className="pick-strip">
            <span className="overline pick-eyebrow">{t('manager.railToggleAria')}</span>
            <div className="pick-main">
              <h1>{session.name}</h1>
              <span className="pick-count">
                {activeMeta.tabCount != null && activeMeta.groupCount != null
                  ? t('manager.tabsGroupsCount', {
                      tabs: activeMeta.tabCount,
                      groups: activeMeta.groupCount,
                    })
                  : ''}
              </span>
            </div>
          </div>
        )}
        {settingsOpen && (
          <Modal title={t('settings.title')} onClose={() => setSettingsOpen(false)}>
            <SettingsPanel settings={state.settings} />
          </Modal>
        )}
        {helpOpen && (
          <Modal title={t('help.title')} onClose={() => setHelpOpen(false)}>
            <HelpPanel />
          </Modal>
        )}
        {maintenanceOpen && activeId && (
          <Modal title={t('maintenance.title')} onClose={() => setMaintenanceOpen(false)}>
            <MaintenancePanel
              sessionId={activeId}
              report={
                maintenanceReport ?? {
                  duplicates: [],
                  staleTabs: [],
                  staleThresholdDays: state.settings.staleThresholdDays,
                  generatedAt: 0,
                  liveDuplicates: [],
                }
              }
              onRefresh={() => void refreshState()}
            />
          </Modal>
        )}
        {historyOpen && (
          <Modal title={t('history.title')} onClose={() => setHistoryOpen(false)}>
            <HistoryPanel onUndone={() => void refreshState()} />
          </Modal>
        )}
        {paletteOpen && (
          <CommandPalette
            commands={paletteCommands}
            onClose={() => setPaletteOpen(false)}
            onRun={(command) => {
              setPaletteOpen(false);
              command.run();
            }}
          />
        )}
        {view === 'savings' ? (
          <SavingsDashboard onLeave={() => setView('sessions')} />
        ) : sessionLoading && !session ? (
          <LoadingSkeleton
            waking={server.status === 'waking'}
            elapsedSec={server.elapsedSec}
            onSwitchLocal={state.settings.storageMode === 'local' ? undefined : switchToLocal}
          />
        ) : session ? (
          <SessionDetail
            key={session.id}
            session={session}
            openUrls={state.openUrlsBySession[activeId ?? ''] ?? []}
            keepUrls={state.keepBySession[activeId ?? ''] ?? []}
            revealTabId={reveal?.tabId ?? ''}
            revealNonce={reveal?.at ?? 0}
            live={activeId === liveSessionId}
          />
        ) : (
          <EmptyState />
        )}
      </main>
      {loadPreview && (
        <LoadDialog
          preview={loadPreview.preview}
          onConfirm={confirmLoad}
          onCancel={cancelLoad}
          onShowWindow={() => {
            const windowId = loadPreview.preview.loadedInWindowId;
            if (windowId !== undefined)
              void send({ type: 'FOCUS_WINDOW', windowId })
                .then((res) => reportFailure(res, 'error.windowGone', t))
                .catch(() => reportCrash(t));
            cancelLoad();
          }}
        />
      )}
      {deleteConfirm && <ConfirmDialog spec={deleteConfirm} onCancel={() => setDeleteConfirmId(null)} />}
    </div>
  );
}
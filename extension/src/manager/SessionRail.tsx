import { useState } from 'react';
import type { SessionMeta } from '../shared/protocol';
import type { ServerStatus } from '../shared/types';
import { useI18n } from '../shared/i18n/I18nProvider';
import { reportCrash, reportFailure } from '../shared/failures';
import { LogoMark } from '../shared/Logo';
import { createSession, send } from './service';

export function SessionRail({
  open,
  sessions,
  activeId,
  liveSessionId,
  dirty,
  serverStatus,
  onSelect,
  onCreated,
  onDelete,
  onLoad,
  onExport,
}: {
  /** Narrow-window drawer state. Purely a class hook - the wide layout is unaffected. */
  open?: boolean;
  sessions: SessionMeta[];
  activeId: string | null;
  liveSessionId: string | null;
  dirty: boolean;
  serverStatus?: ServerStatus;
  onSelect: (id: string) => void;
  onCreated: (id: string) => void;
  onDelete: (id: string) => void;
  onLoad: (id: string) => void;
  onExport: (id: string) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const { t } = useI18n();

  async function createNew() {
    setCreating(true);
    const res = await createSession(t('manager.newSessionName')).catch(() => null);
    setCreating(false);
    const id = res?.ok ? (res.data as { id?: string } | undefined)?.id : undefined;
    if (id) onCreated(id);
    else reportFailure(res, 'error.createFailed', t);
  }

  function commitRename(id: string, name: string) {
    setEditingId(null);
    if (!name.trim()) return;
    void send({ type: 'SESSION_RENAME', id, name: name.trim() })
      .then((res) => reportFailure(res, 'error.renameFailed', t))
      .catch(() => reportCrash(t));
  }

  return (
    <aside className={open ? 'session-rail open' : 'session-rail'}>
      <div className="rail-head">
        <span className="logo">
          <LogoMark /> Tabulk
        </span>
      </div>
      <div className="rail-rows">
        <ul>
          {sessions.map((s, i) => (
            <li
              key={s.id}
              className={[s.id === activeId ? 'current' : '', s.id === liveSessionId ? 'is-loaded' : '']
                .filter(Boolean)
                .join(' ')}
              data-loaded={s.id === liveSessionId ? 'true' : undefined}
            >
              <button
                type="button"
                className="rail-select"
                aria-current={s.id === activeId}
                onClick={() => onSelect(s.id)}
              >
                <span className="bin-no">{String(i + 1).padStart(2, '0')}</span>
                <span className={`live-stack${s.id === liveSessionId ? ' status' : ''}`}>
                  <span
                    className={`dot${s.id === liveSessionId ? ' live' : ''}`}
                    style={s.id !== liveSessionId ? { color: 'var(--muted)' } : undefined}
                  />
                </span>
                <span className="name">
                  {editingId === s.id ? (
                    <input
                      autoFocus
                      defaultValue={s.name}
                      aria-label={t('manager.renameSessionAria')}
                      onClick={(e) => e.stopPropagation()}
                      onBlur={() => setEditingId(null)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename(s.id, e.currentTarget.value);
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                    />
                  ) : (
                    <span
                      className="rail-name-label"
                      title={t('common.rename')}
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingId(s.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.stopPropagation();
                          setEditingId(s.id);
                        }
                      }}
                    >
                      {s.name}
                    </span>
                  )}
                </span>
                <span className="count">{s.tabCount}</span>
              </button>
              <span className="rail-row-actions">
                {s.id !== liveSessionId && (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t('session.load')}
                    title={t('session.load')}
                    onClick={() => onLoad(s.id)}
                  >
                    <svg width="13" height="13" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M128 32v128" />
                      <path d="M80 112l48 48 48-48" />
                      <path d="M40 208h176" />
                    </svg>
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t('session.export')}
                  title={t('session.export')}
                  onClick={() => onExport(s.id)}
                >
                  <svg width="13" height="13" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M128 184V40" />
                    <path d="M80 88l48-48 48 48" />
                    <path d="M40 208h176" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t('manager.deleteSessionAria', { name: s.name })}
                  title={t('manager.deleteSessionTitle')}
                  onClick={() => onDelete(s.id)}
                >
                  <svg width="13" height="13" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
                    <path d="M56 56l144 144M200 56L56 200" />
                  </svg>
                </button>
              </span>
            </li>
          ))}
        </ul>
        <button type="button" className="new-session row" onClick={() => void createNew()} disabled={creating}>
          {t('manager.newSession')}
        </button>
      </div>
      <div className="statusline">
        <span className={`chip${dirty ? ' chip--live' : ''}`}>
          <span className={`dot${dirty ? ' live pulse' : ''}`} style={!dirty ? { color: 'var(--muted)' } : undefined} />
          {dirty ? t('manager.unsavedChanges') : t('manager.synced')}
        </span>
        {serverStatus && (
          <span className={`server-status server-status--${serverStatus}`}>
            <span className="dot" aria-hidden="true" />
            {t(
              serverStatus === 'local'
                ? 'server.statusLocal'
                : serverStatus === 'online'
                  ? 'server.statusOnline'
                  : serverStatus === 'waking'
                    ? 'server.statusWaking'
                    : serverStatus === 'offline'
                      ? 'server.statusOffline'
                      : 'server.statusChecking',
            )}
          </span>
        )}
        <span className="rail-version">v0.3.1</span>
      </div>
    </aside>
  );
}
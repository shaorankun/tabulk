import { useState } from 'react';
import type { SessionMeta } from '../shared/protocol';
import { send } from './service';

export function SessionRail({
  sessions,
  activeId,
  liveSessionId,
  dirty,
  onSelect,
  onCreated,
  onDelete,
  onBind,
}: {
  sessions: SessionMeta[];
  activeId: string | null;
  liveSessionId: string | null;
  dirty: boolean;
  onSelect: (id: string) => void;
  onCreated: (id: string) => void;
  onDelete: (id: string) => void;
  onBind: (id: string) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  async function createNew() {
    setCreating(true);
    const res = await send({ type: 'SESSION_CREATE', name: 'Session mới' });
    setCreating(false);
    if (res.ok && res.data) onCreated((res.data as { id: string }).id);
  }

  function commitRename(id: string, name: string) {
    setEditingId(null);
    if (!name.trim()) return;
    void send({ type: 'SESSION_RENAME', id, name: name.trim() });
  }

  return (
    <aside className="session-rail">
      <div className="rail-head">
        <span className="logo">
          <span className="logo-mark">T</span> Tabulk
        </span>
      </div>
      <div className="rail-rows">
        <ul>
          {sessions.map((s) => (
            <li key={s.id} className={s.id === activeId ? 'current' : ''}>
              <button
                type="button"
                className="rail-select"
                aria-current={s.id === activeId}
                onClick={() => onSelect(s.id)}
              >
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
                      aria-label="Session name"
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
                      title="Đổi tên"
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
                    aria-label={`Bind window to ${s.name}`}
                    title="Đổi binding của window này sang session"
                    onClick={() => onBind(s.id)}
                  >
                    <svg width="13" height="13" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
                      <path d="M112 144l32-32M80 176l-20 20a24 24 0 0 1-34-34l40-40a24 24 0 0 1 34 0" />
                      <path d="M176 80l20-20a24 24 0 0 1 34 34l-40 40a24 24 0 0 1-34 0" />
                    </svg>
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Delete session ${s.name}`}
                  title="Xóa session"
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
          + New session
        </button>
      </div>
      <div className="statusline">
        <span className={`chip${dirty ? ' chip--live' : ''}`}>
          <span className={`dot${dirty ? ' live pulse' : ''}`} style={!dirty ? { color: 'var(--muted)' } : undefined} />
          {dirty ? 'Có thay đổi chưa lưu' : 'Đã đồng bộ'}
        </span>
        <span className="rail-version">v0.1.0</span>
      </div>
    </aside>
  );
}
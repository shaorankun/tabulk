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
}: {
  sessions: SessionMeta[];
  activeId: string | null;
  liveSessionId: string | null;
  dirty: boolean;
  onSelect: (id: string) => void;
  onCreated: (id: string) => void;
}) {
  const [creating, setCreating] = useState(false);

  async function createNew() {
    setCreating(true);
    const res = await send({ type: 'SESSION_CREATE', name: 'Session mới' });
    setCreating(false);
    if (res.ok && res.data) onCreated((res.data as { id: string }).id);
  }

  return (
    <aside className="session-rail">
      <div className="rail-head">
        <span className="logo">
          <span className="logo-mark">T</span> Tabulk
        </span>
        <button
          type="button"
          className="icon-btn"
          aria-label="New session"
          title="New session"
          onClick={() => void createNew()}
          disabled={creating}
        >
          <svg width="16" height="16" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
            <path d="M128 40v176M40 128h176" />
          </svg>
        </button>
      </div>
      <div className="rail-rows">
        <ul>
          {sessions.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className={s.id === activeId ? 'active' : ''}
                aria-current={s.id === activeId}
                onClick={() => onSelect(s.id)}
              >
                <span className={`live-stack${s.id === liveSessionId ? ' status' : ''}`}>
                  <span
                    className={`dot${s.id === liveSessionId ? ' live' : ''}`}
                    style={s.id !== liveSessionId ? { color: 'var(--muted)' } : undefined}
                  />
                </span>
                <span className="name">{s.name}</span>
                <span className="count">{s.tabCount}</span>
              </button>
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
      </div>
    </aside>
  );
}
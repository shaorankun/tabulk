import type { SessionMeta } from '../shared/protocol';

export function SessionList({ sessions, liveSessionId }: { sessions: SessionMeta[]; liveSessionId: string | null | undefined }) {
  return (
    <div className="session-list">
      {sessions.length === 0 ? (
        <p className="empty">Chưa có session — bấm Sync now để tạo</p>
      ) : (
        sessions.map((s) => (
          <div className="row" key={s.id}>
            <span className={`dot${s.id === liveSessionId ? ' live' : ''}`} style={s.id !== liveSessionId ? { color: 'var(--muted)' } : undefined} />
            <span className="name">{s.name}</span>
            <span className="count">{s.tabCount}</span>
          </div>
        ))
      )}
    </div>
  );
}
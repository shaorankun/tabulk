import type { SessionMeta } from '../shared/protocol';

export function SessionList({ sessions }: { sessions: SessionMeta[] }) {
  return (
    <div className="session-list">
      {sessions.length === 0 ? (
        <p className="empty">Chưa có session — bấm Sync now để tạo</p>
      ) : (
        sessions.map((s) => (
          <div className="session-row" key={s.id}>
            <span>{s.name}</span>
            <small>{new Date(s.updatedAt).toLocaleString()}</small>
          </div>
        ))
      )}
    </div>
  );
}
import { useState } from 'react';
import type { SessionMeta } from '../shared/protocol';
import { send } from './service';

export function SessionRail({
  sessions,
  activeId,
  onSelect,
  onCreated,
}: {
  sessions: SessionMeta[];
  activeId: string | null;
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
      <h2>Sessions</h2>
      <ul>
        {sessions.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              className={s.id === activeId ? 'active' : ''}
              onClick={() => onSelect(s.id)}
            >
              {s.name}
            </button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => void createNew()} disabled={creating}>
        + New
      </button>
    </aside>
  );
}
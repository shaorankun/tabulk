import { useState } from 'react';
import type { BackendGroup } from '../shared/types';
import { TabRow } from './TabRow';
import { send } from './service';

export function GroupRow({
  group,
  sessionId,
  openUrls,
}: {
  group: BackendGroup;
  sessionId: string;
  openUrls: string[];
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="group-row">
      <div className="group-header">
        <button
          type="button"
          className="group-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((e) => !e)}
        >
          {group.name}
        </button>
        <span className="group-count">{group.tabs.length}</span>
        <button
          type="button"
          onClick={() => {
            if (window.confirm(`Đóng tab đã sửa của group "${group.name}" để lưu?`)) {
              void send({ type: 'CLOSE_TO_SAVE', sessionId, groupId: group.id });
            }
          }}
        >
          Close
        </button>
      </div>
      {expanded && (
        <ul className="tab-list">
          {group.tabs.map((t) => (
            <TabRow key={t.id} tab={t} open={openUrls.includes(t.url)} />
          ))}
        </ul>
      )}
    </div>
  );
}
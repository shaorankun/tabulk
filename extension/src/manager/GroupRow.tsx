import { useState } from 'react';
import type { BackendGroup } from '../shared/types';
import { TabRow } from './TabRow';
import { send } from './service';

export function GroupRow({
  group,
  sessionId,
  groups,
  openUrls,
}: {
  group: BackendGroup;
  sessionId: string;
  groups: BackendGroup[];
  openUrls: string[];
}) {
  const [expanded, setExpanded] = useState(false);
  const live = group.tabs.some((t) => openUrls.includes(t.url));

  return (
    <div className="group-row">
      <div
        className="group-title"
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onClick={() => setExpanded((e) => !e)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setExpanded((prev) => !prev);
          }
        }}
      >
        <span className="swatch" aria-hidden="true" style={{ background: '#e8590c' }} />
        <span className="name">{group.name}</span>
        <span className="status">
          <span
            className={`dot pulse${live ? ' live' : ''}`}
            style={!live ? { color: 'var(--muted)' } : undefined}
            title={live ? 'live' : undefined}
          />
        </span>
        <span className="count">{group.tabs.length}</span>
        <span className="actions">
          <button
            type="button"
            className="icon-btn"
            aria-label="Close group"
            title="Close group"
            onClick={(e) => {
              e.stopPropagation();
              if (window.confirm(`Đóng tab đã sửa của group "${group.name}" để lưu?`)) {
                void send({ type: 'CLOSE_TO_SAVE', sessionId, groupId: group.id });
              }
            }}
          >
            <svg width="15" height="15" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
              <rect x="24" y="40" width="208" height="176" rx="8" />
              <path d="M24 96h208M104 40v56M152 40v56" />
            </svg>
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Restore group"
            title="Restore group"
            onClick={(e) => {
              e.stopPropagation();
              void send({ type: 'RESTORE', sessionId, mode: 'missing' });
            }}
          >
            <svg width="15" height="15" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
              <path d="M220 128a92 92 0 1 1-92-92c29 0 55 13 72 34-8-8 62 44 2-8" />
              <path d="M204 56v72h-72" />
            </svg>
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Split group"
            title="Split group"
onClick={(e) => {
    e.stopPropagation();
    if (window.confirm(`Tự tách group "${group.name}" thành 2 nhóm theo chủ đề?`)) {
      void send({ type: 'GROUP_SPLIT', sessionId, groupId: group.id }).then((res) => {
        if (!res.ok) window.alert(res.error);
      });
    }
  }}
          >
            <svg width="15" height="15" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
              <path d="M128 32v192M32 128h192" />
              <path d="M128 32h48M128 32v48M128 224h48M128 224v-48M32 128h0M224 128h0" />
            </svg>
          </button>
        </span>
        <span className="chevron" data-open={expanded} aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
            <path d="M96 48l80 80-80 80" />
          </svg>
        </span>
      </div>
      {expanded && (
        <ul className="tab-list">
          {group.tabs.map((t) => (
            <TabRow key={t.id} tab={t} open={openUrls.includes(t.url)} groupId={group.id} groups={groups} />
          ))}
        </ul>
      )}
    </div>
  );
}
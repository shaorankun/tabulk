import { useEffect, useState } from 'react';
import type { BackendGroup } from '../shared/types';
import type { SplitResult } from '../shared/apiClient';
import { TabRow } from './TabRow';
import { send } from './service';
import { ConfirmDialog, type ConfirmSpec } from './ConfirmDialog';
import { toast } from '../shared/toast';

export function GroupRow({
  group,
  sessionId,
  groups,
  openUrls,
  keepUrls = [],
  revealTabId = '',
  revealNonce = 0,
}: {
  group: BackendGroup;
  sessionId: string;
  groups: BackendGroup[];
  openUrls: string[];
  keepUrls?: string[];
  revealTabId?: string;
  revealNonce?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [moving, setMoving] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [targetGroup, setTargetGroup] = useState('');
  const [flashId, setFlashId] = useState<string | null>(null);
  const live = group.tabs.some((t) => openUrls.includes(t.url));

  useEffect(() => {
    if (!revealTabId) return;
    if (!group.tabs.some((t) => t.id === revealTabId)) return;
    setExpanded(true);
    setFlashId(revealTabId);
    requestAnimationFrame(() => {
      const el = document.querySelector(`[data-tab-id="${revealTabId}"]`);
      el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    });
    const t = setTimeout(() => setFlashId(null), 1500);
    return () => clearTimeout(t);
  }, [revealTabId, revealNonce, group]);

  const otherGroups = groups.filter((g) => g.id !== group.id);
  const selectedTabs = group.tabs.filter((t) => selected.includes(t.id));
  const target = targetGroup || otherGroups[0]?.id || '';

  function toggleSelected(id: string) {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }

  function doMove() {
    if (!target) return;
    for (const t of selectedTabs) {
      void send({ type: 'TAB_MOVE', id: t.id, groupId: target });
    }
    setSelected([]);
    setMoving(false);
  }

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
        <span className="name">
          {editingName ? (
            <input
              autoFocus
              defaultValue={group.name}
              aria-label="Group name"
              onClick={(e) => e.stopPropagation()}
              onBlur={() => setEditingName(false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.stopPropagation();
                  const name = e.currentTarget.value.trim();
                  setEditingName(false);
                  if (name) void send({ type: 'GROUP_RENAME', id: group.id, name });
                }
                if (e.key === 'Escape') setEditingName(false);
              }}
            />
          ) : (
            <span
              className="group-name-label"
              title="Đổi tên"
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                setEditingName(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.stopPropagation();
                  setEditingName(true);
                }
              }}
            >
              {group.name}
            </span>
          )}
        </span>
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
              setConfirm({
                title: 'Đóng group?',
                message: `Đóng tab đã sửa của group "${group.name}" để lưu?`,
                confirmLabel: 'Đóng để lưu',
                danger: false,
                onConfirm: () => send({ type: 'CLOSE_TO_SAVE', sessionId, groupId: group.id }),
              });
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
              setConfirm({
                title: 'Tách group?',
                message: `Tự tách group "${group.name}" thành nhiều nhóm theo chủ đề?`,
                confirmLabel: 'Tách',
                danger: false,
                onConfirm: () =>
                  void send({ type: 'GROUP_SPLIT', sessionId, groupId: group.id }).then((res) => {
                    if (res.ok) {
                      const data = res.data as SplitResult | undefined;
                      const mode = data?.mode;
                      const modeLabel = mode === 'ai' ? 'AI' : mode === 'keyword' ? 'keyword' : '';
                      const count = data?.groupsCreated ?? 1;
                      const base = `Đã tách → ${count} nhóm`;
                      toast(modeLabel ? `${base} (${modeLabel})` : base, 'success');
                    } else toast(res.error ?? 'Split failed', 'error');
                  }),
              });
            }}
          >
            <svg width="15" height="15" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
              <path d="M128 32v192M32 128h192" />
              <path d="M128 32h48M128 32v48M128 224h48M128 224v-48M32 128h0M224 128h0" />
            </svg>
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Delete group"
            title="Delete group"
            onClick={(e) => {
              e.stopPropagation();
              setConfirm({
                title: 'Xóa group?',
                message: `Xóa group "${group.name}" cùng ${group.tabs.length} tab đã lưu?`,
                confirmLabel: 'Xóa group',
                danger: true,
                onConfirm: () => void send({ type: 'GROUP_DELETE', id: group.id }),
              });
            }}
          >
            <svg width="15" height="15" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
              <path d="M56 56l144 144M200 56L56 200" />
            </svg>
          </button>
          {otherGroups.length > 0 && (
            <button
              type="button"
              className="icon-btn"
              aria-label="Move to group"
              title="Move tabs to another group"
              aria-pressed={moving}
              onClick={(e) => {
                e.stopPropagation();
                setMoving((m) => {
                  const next = !m;
                  if (next) {
                    setExpanded(true);
                    setSelected([]);
                  }
                  return next;
                });
              }}
            >
              <svg width="15" height="15" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
                <path d="M88 40v40" />
                <path d="M168 40v40" />
                <path d="M40 88h176" />
                <path d="M192 152l-64 64-64-64" />
              </svg>
            </button>
          )}
        </span>
        <span className="chevron" data-open={expanded} aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
            <path d="M96 48l80 80-80 80" />
          </svg>
        </span>
      </div>
      {moving && otherGroups.length > 0 && (
        <div className="move-panel" onClick={(e) => e.stopPropagation()}>
          <span className="move-hint">Chọn tab ở list trên, rồi:</span>
          <div className="move-actions">
            <select
              aria-label="Chọn group đích"
              value={target}
              onChange={(e) => setTargetGroup(e.target.value)}
            >
              {otherGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <button type="button" className="primary" disabled={selectedTabs.length === 0} onClick={doMove}>
              Move {selectedTabs.length} tab
            </button>
          </div>
        </div>
      )}
      {expanded && (
        <ul className="tab-list">
          {group.tabs.map((t) => (
            <TabRow
              key={t.id}
              tab={t}
              open={openUrls.includes(t.url)}
              keep={keepUrls.includes(t.url)}
              groupId={group.id}
              groups={groups}
              moving={moving}
              checked={selected.includes(t.id)}
              onCheck={toggleSelected}
              flash={flashId === t.id}
            />
          ))}
        </ul>
      )}
      {confirm && <ConfirmDialog spec={confirm} onCancel={() => setConfirm(null)} />}
    </div>
  );
}
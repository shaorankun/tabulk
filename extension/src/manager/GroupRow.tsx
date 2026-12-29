import { useEffect, useMemo, useRef, useState } from 'react';
import type { BackendGroup } from '../shared/types';
import type { SplitResult } from '../shared/apiClient';
import { useI18n } from '../shared/i18n/I18nProvider';
import { errorMessage } from '../shared/i18n/errors';
import { TabRow } from './TabRow';
import { send } from './service';
import { ConfirmDialog, type ConfirmSpec } from './ConfirmDialog';
import { toast } from '../shared/toast';
import { reportCrash, reportFailure } from '../shared/failures';
import { showUndoToast } from './undoToast';
import { groupColorIndex, groupSwatchVar } from '../shared/tabGroupColor';
import { planDomainSort } from '../shared/engine/domain';

/** Which group action is waiting for confirmation. Never holds translated text. */
type PendingAction = 'close' | 'split' | 'delete';

export function GroupRow({
  group,
  sessionId,
  groups,
  openUrls,
  keepUrls = [],
  revealTabId = '',
  revealNonce = 0,
  live = true,
}: {
  group: BackendGroup;
  sessionId: string;
  groups: BackendGroup[];
  openUrls: string[];
  keepUrls?: string[];
  revealTabId?: string;
  revealNonce?: number;
  /** False when the session is not the one loaded in this window (W2). */
  live?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [moving, setMoving] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [targetGroup, setTargetGroup] = useState('');
  const [flashId, setFlashId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropEdge, setDropEdge] = useState<{ id: string; edge: 'before' | 'after' } | null>(null);
  const { t } = useI18n();
  const openUrlSet = useMemo(() => new Set(openUrls), [openUrls]);
  const keepUrlSet = useMemo(() => new Set(keepUrls), [keepUrls]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const lastRevealKey = useRef('');
  const openInWindow = group.tabs.some((tab) => openUrlSet.has(tab.url));
  // W18 closes only what is open in this window, so Undo reopens exactly that (a row that was
  // already closed must stay closed after an undo).
  const openGroupUrls = group.tabs.map((tab) => tab.url).filter((url) => openUrlSet.has(url));

  useEffect(() => {
    if (!revealTabId) return;
    const revealKey = `${revealTabId}|${revealNonce ?? 0}`;
    if (lastRevealKey.current === revealKey) return;
    if (!group.tabs.some((tab) => tab.id === revealTabId)) return;
    lastRevealKey.current = revealKey;
    setExpanded(true);
    setFlashId(revealTabId);
    requestAnimationFrame(() => {
      const el = document.querySelector(`[data-tab-id="${revealTabId}"]`);
      el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    });
    const timer = setTimeout(() => setFlashId(null), 1500);
    return () => clearTimeout(timer);
  }, [revealTabId, revealNonce, group.tabs]);

  const otherGroups = groups.filter((g) => g.id !== group.id);
  const selectedTabs = group.tabs.filter((tab) => selectedSet.has(tab.id));
  const target = targetGroup || otherGroups[0]?.id || '';

  function toggleSelected(id: string) {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }

  async function doMove() {
    if (!target) return;
    // One toast for the whole batch: a refused move would otherwise stack one per tab, and the
    // user cannot act on ten identical sentences.
    const results = await Promise.all(
      selectedTabs.map((tab) =>
        send({ type: 'TAB_MOVE', id: tab.id, groupId: target }).catch(() => null),
      ),
    );
    setSelected([]);
    setMoving(false);
    const failed = results.find((res) => !res?.ok);
    if (failed !== undefined) reportFailure(failed, 'error.moveFailed', t);
  }

  function dropWithin(sourceId: string, targetId: string, dropAt?: 'before' | 'after') {
    const from = group.tabs.findIndex((tab) => tab.id === sourceId);
    const to = group.tabs.findIndex((tab) => tab.id === targetId);
    // The drop event carries its own pointer position, so a mouse-up that arrives before
    // React flushed the dragOver state still inserts on the side the user saw.
    const edge = dropAt ?? (dropEdge?.id === targetId ? dropEdge.edge : 'before');
    setDragId(null);
    setDropEdge(null);
    if (from < 0 || to < 0) return;
    // A tab dropped on itself never needs a write, whichever half of the row the pointer was
    // over: "after itself" would otherwise read as a one-row move downward.
    if (from === to) return;

    // The insertion index in the array *after* removing the dragged tab. Derived from the
    // original indices on purpose: a drop on the row just below itself (or on its own lower
    // half) must land back where it started and send nothing, not swap two rows. The clamp
    // is what makes "after the last row" collapse onto the current last slot.
    const ids = group.tabs.map((tab) => tab.id).filter((id) => id !== sourceId);
    const at = Math.min(
      to + (edge === 'after' ? 1 : 0) - (from < to ? 1 : 0),
      ids.length,
    );
    if (at === from) return;

    ids.splice(at, 0, sourceId);
    void send({ type: 'GROUP_ORDER', groupId: group.id, tabIds: ids })
      .then((res) => {
        if (!res.ok) toast(res.error ? errorMessage(res.error, t) : t('error.orderFailed'), 'error');
      })
      .catch(() => toast(t('error.orderFailed'), 'error'));
  }

  function dropOn(targetId: string, sourceId: string, dropAt?: 'before' | 'after') {
    const source = groups.flatMap((g) => g.tabs).find((tab) => tab.id === sourceId);
    if (!source) return;
    if (source.groupId === group.id) {
      dropWithin(sourceId, targetId, dropAt);
      return;
    }
    const edge = dropAt ?? (dropEdge?.id === targetId ? dropEdge.edge : 'before');
    const index = group.tabs.findIndex((tab) => tab.id === targetId);
    const at = Math.min(
      index < 0 ? group.tabs.length : index + (edge === 'after' ? 1 : 0),
      group.tabs.length,
    );
    setDragId(null);
    setDropEdge(null);
    void send({ type: 'TAB_MOVE', id: sourceId, groupId: group.id, position: at })
      .then((res) => {
        if (!res.ok) toast(res.error ? errorMessage(res.error, t) : t('error.orderFailed'), 'error');
      })
      .catch(() => toast(t('error.orderFailed'), 'error'));
  }

  // Derived here, not in the click handler: state holds only which action is pending, so a
  // language change re-derives the title, the message and the confirm label while the dialog
  // is open instead of leaving them in the language it was opened in.
  let confirm: ConfirmSpec | null = null;
  if (pending === 'close') {
    confirm = {
      title: t('group.closeConfirmTitle'),
      message: t('group.closeConfirmMessage', { name: group.name }),
      confirmLabel: t('group.closeConfirmLabel'),
      danger: false,
      onConfirm: () =>
        void send({ type: 'CLOSE_TO_SAVE', sessionId, groupId: group.id })
          .then((res) => reportFailure(res, 'popup.closeToSaveFailed', t))
          .catch(() => reportCrash(t)),
    };
  } else if (pending === 'split') {
    confirm = {
      title: t('group.splitConfirmTitle'),
      message: t('group.splitConfirmMessage', { name: group.name }),
      confirmLabel: t('group.splitConfirmLabel'),
      danger: false,
      onConfirm: () =>
        void send({ type: 'GROUP_SPLIT', sessionId, groupId: group.id })
          .then((res) => {
            if (res.ok) {
              const data = res.data as (SplitResult & { operationId?: string }) | undefined;
              const mode = data?.mode;
              const modeLabel = mode === 'ai' ? 'AI' : mode === 'keyword' ? 'keyword' : '';
              const count = data?.groupsCreated ?? 1;
              const base = t('group.splitDone', { count });
              showUndoToast(modeLabel ? `${base} (${modeLabel})` : base, data?.operationId, t);
            } else {
              // res.error is the whole point: it says *why* the split failed (a background code,
              // or the message of whatever the request threw), which the generic wording would
              // throw away. Generic only when the response carries no reason at all.
              toast(res.error ? errorMessage(res.error, t) : t('error.splitFailed'), 'error');
            }
          })
          .catch(() => reportCrash(t)),
    };
  } else if (pending === 'delete') {
    confirm = {
      title: t('group.deleteConfirmTitle'),
      message: t('group.deleteConfirmMessage', { name: group.name, count: group.tabs.length }),
      confirmLabel: t('group.deleteConfirmLabel'),
      danger: true,
      onConfirm: () =>
        void send({
          type: 'GROUP_DELETE',
          id: group.id,
          sessionId,
          urls: openGroupUrls,
        })
          .then((res) => {
            if (!res.ok) {
              // Same guard as the split branch: a response with no `error` code must render a
              // real message, not `undefined` from `t(undefined)`.
              toast(res.error ? errorMessage(res.error, t) : t('error.splitFailed'), 'error');
              return;
            }
            const operationId = (res.data as { operationId?: string } | undefined)?.operationId;
            showUndoToast(t('undo.toast.groupDeleted'), operationId, t, () => {
              // W18: the delete closed the group's open tabs too, so undo reopens them.
              void send({
                type: 'RESTORE_TABS',
                urls: openGroupUrls,
                sessionId,
              });
            });
          })
          .catch((e) => toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error')),
    };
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
          // Only the header itself toggles: its action buttons and the rename input sit inside
          // this role=button, and reading their Enter/Space as an accordion toggle both cancels
          // the button's activation and collapses the group while the user is typing a name.
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setExpanded((prev) => !prev);
          }
        }}
      >
        {/* The token stands for this group's Chrome colour, so the preview cannot drift from the
            name the restore engine hands to chrome.tabGroups.update. */}
        <span className="swatch" aria-hidden="true" style={{ background: groupSwatchVar(groupColorIndex(group.id)) }} />
        <span className="name">
          {editingName ? (
            <input
              autoFocus
              defaultValue={group.name}
              aria-label={t('manager.groupNameAria')}
              onClick={(e) => e.stopPropagation()}
              onBlur={() => setEditingName(false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.stopPropagation();
                  const name = e.currentTarget.value.trim();
                  setEditingName(false);
                  if (name) {
      void send({ type: 'GROUP_RENAME', id: group.id, name })
        .then((res) => reportFailure(res, 'error.renameFailed', t))
        .catch(() => reportCrash(t));
    }
                }
                if (e.key === 'Escape') setEditingName(false);
              }}
            />
          ) : (
            <span
              className="group-name-label"
              title={t('common.rename')}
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
            className={`dot pulse${openInWindow ? ' live' : ''}`}
            style={!openInWindow ? { color: 'var(--muted)' } : undefined}
            title={openInWindow ? 'live' : undefined}
          />
        </span>
        <span className="count">{group.tabs.length}</span>
        <span className="actions">
          <button
            type="button"
            className="icon-btn"
            aria-label={live ? t('group.closeAria') : t('error.sessionNotLoaded')}
            title={live ? t('group.closeAria') : t('error.sessionNotLoaded')}
            disabled={!live}
            onClick={(e) => {
              e.stopPropagation();
              setPending('close');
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
            aria-label={live ? t('group.restoreAria') : t('error.sessionNotLoaded')}
            title={live ? t('group.restoreAria') : t('error.sessionNotLoaded')}
            disabled={!live}
            onClick={(e) => {
              e.stopPropagation();
              void send({ type: 'RESTORE', sessionId, mode: 'missing', groupId: group.id })
      .then((res) => reportFailure(res, 'popup.restoreFailed', t))
      .catch(() => reportCrash(t));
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
            aria-label={t('group.splitAria')}
            title={t('group.splitAria')}
            onClick={(e) => {
              e.stopPropagation();
              setPending('split');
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
            aria-label={t('group.deleteAria')}
            title={t('group.deleteAria')}
            onClick={(e) => {
              e.stopPropagation();
              setPending('delete');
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
              aria-label={t('group.moveAria')}
              title={t('group.moveTitle')}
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
          {group.tabs.length > 1 && (
            <button
              type="button"
              className="icon-btn"
              aria-label={t('group.sortAria')}
              title={t('group.sortAria')}
              onClick={(e) => {
                e.stopPropagation();
                const tabIds = planDomainSort(group.tabs).map((tab) => tab.id);
                void send({ type: 'GROUP_ORDER', groupId: group.id, tabIds })
                  .then((res) => {
                    if (!res.ok) {
                      toast(res.error ? errorMessage(res.error, t) : t('error.orderFailed'), 'error');
                    }
                  })
                  .catch(() => toast(t('error.orderFailed'), 'error'));
              }}
            >
              <svg width="15" height="15" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
                <path d="M56 72h144M56 128h96M56 184h48" />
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
          <span className="move-hint">{t('group.moveHint')}</span>
          <div className="move-actions">
            <select
              aria-label={t('group.moveTargetAria')}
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
              {t('group.moveSubmit', { count: selectedTabs.length })}
            </button>
          </div>
        </div>
      )}
      {expanded && (
        <ul
          className="tab-list"
          onDragOver={(e) => {
            // A group with no rows has no drop target of its own, so the list is one.
            if (group.tabs.length === 0) e.preventDefault();
          }}
          onDrop={(e) => {
            if (group.tabs.length > 0) return;
            if ((e.target as HTMLElement).closest('[data-tab-id]')) return;
            const sourceId = e.dataTransfer?.getData('text/plain') ?? '';
            if (!sourceId) return;
            e.preventDefault();
            dropOn('', sourceId);
          }}
        >
          {group.tabs.map((tab) => (
            <TabRow
              key={tab.id}
              tab={tab}
              sessionId={sessionId}
              open={openUrlSet.has(tab.url)}
              keep={keepUrlSet.has(tab.url)}
              groupId={group.id}
              groups={groups}
              live={live}
              moving={moving}
              checked={selectedSet.has(tab.id)}
              onCheck={toggleSelected}
              flash={flashId === tab.id}
              dragging={dragId === tab.id}
              dropEdge={dropEdge?.id === tab.id ? dropEdge.edge : null}
              onDragStartTab={setDragId}
              onDragOverTab={(id, edge) => setDropEdge({ id, edge })}
              onDropTab={dropOn}
              onDragEndTab={() => {
                setDragId(null);
                setDropEdge(null);
              }}
            />
          ))}
        </ul>
      )}
      {confirm && <ConfirmDialog spec={confirm} onCancel={() => setPending(null)} />}
    </div>
  );
}
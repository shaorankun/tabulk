import { useState } from 'react';
import type { BackendGroup, BackendTab } from '../shared/types';
import { useI18n } from '../shared/i18n/I18nProvider';
import { errorMessage } from '../shared/i18n/errors';
import { toast } from '../shared/toast';
import { reportCrash, reportFailure } from '../shared/failures';
import { send } from './service';
import { showUndoToast } from './undoToast';
import { showClientUndoToast } from '../shared/clientUndoToast';

// The half of the row the pointer is over. A synthetic drop event can carry no `clientY`
// at all (jsdom), so an unknown pointer position reads as the upper half rather than
// silently meaning "after".
function edgeFromPointer(e: { clientY?: number; currentTarget: EventTarget & Element }) {
  if (typeof e.clientY !== 'number') return 'before' as const;
  const rect = e.currentTarget.getBoundingClientRect();
  return e.clientY < rect.top + rect.height / 2 ? ('before' as const) : ('after' as const);
}

export function TabRow({
  tab,
  open,
  sessionId,
  groupId,
  groups,
  moving = false,
  checked = false,
  onCheck,
  flash = false,
  keep = false,
  live = true,
  dragging = false,
  dropEdge = null,
  onDragStartTab,
  onDragOverTab,
  onDropTab,
  onDragEndTab,
}: {
  tab: BackendTab;
  open: boolean;
  sessionId: string;
  groupId: string;
  groups: BackendGroup[];
  moving?: boolean;
  checked?: boolean;
  onCheck?: (id: string) => void;
  flash?: boolean;
  keep?: boolean;
  /** False when the session is not loaded in this window: window actions are unavailable. */
  live?: boolean;
  dragging?: boolean;
  dropEdge?: 'before' | 'after' | null;
  onDragStartTab?: (id: string) => void;
  onDragOverTab?: (id: string, edge: 'before' | 'after') => void;
  onDropTab?: (targetId: string, sourceId: string, edge: 'before' | 'after') => void;
  onDragEndTab?: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const { t } = useI18n();

  const moveTo = (target: string) => {
    if (target === groupId) return;
    void send({ type: 'TAB_MOVE', id: tab.id, groupId: target })
      .then((res) => reportFailure(res, 'error.moveFailed', t))
      .catch(() => reportCrash(t));
  };

  // "Take me there", not "tell me about it". A closed tab has nothing to switch to, and the
  // manager already knows from openUrls that it is shut, so it says so instead of asking the
  // background to fail. The rejection path covers the other case: the user closed the tab
  // after the last sync, so openUrls was right when this row rendered and is wrong now.
  const activate = () => {
    if (!open) {
      toast(t('error.tabNotOpen'), 'error');
      return;
    }
    void send({ type: 'ACTIVATE_TAB', url: tab.url, sessionId })
      .then((res) => {
        if (!res.ok) toast(errorMessage(res.error, t), 'error');
      })
      .catch(() => toast(t('error.tabNotOpen'), 'error'));
  };

  return (
    <li
      className={`tab-row${flash ? ' flash' : ''}${keep ? ' keep' : ''}${dragging ? ' dragging' : ''}${
        dropEdge ? ` drop-${dropEdge}` : ''
      }`}
      data-tab-id={tab.id}
      onDragOver={(e) => {
        if (!onDragOverTab) return;
        e.preventDefault();
        onDragOverTab(tab.id, edgeFromPointer(e));
      }}
      onDrop={(e) => {
        if (!onDropTab) return;
        e.preventDefault();
        const sourceId = e.dataTransfer?.getData('text/plain') ?? '';
        if (sourceId) onDropTab(tab.id, sourceId, edgeFromPointer(e));
      }}
    >
      <span
        className="drag-handle"
        draggable
        title={t('tab.dragAria')}
        onDragStart={(e) => {
          e.dataTransfer?.setData('text/plain', tab.id);
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
          onDragStartTab?.(tab.id);
        }}
        onDragEnd={() => onDragEndTab?.()}
      >
        <svg width="10" height="14" viewBox="0 0 10 14" aria-hidden="true">
          <circle cx="2" cy="2" r="1.2" fill="currentColor" />
          <circle cx="8" cy="2" r="1.2" fill="currentColor" />
          <circle cx="2" cy="7" r="1.2" fill="currentColor" />
          <circle cx="8" cy="7" r="1.2" fill="currentColor" />
          <circle cx="2" cy="12" r="1.2" fill="currentColor" />
          <circle cx="8" cy="12" r="1.2" fill="currentColor" />
        </svg>
      </span>
      {moving && (
        <input
          type="checkbox"
          className="move-check"
          checked={checked}
          aria-label={tab.title}
          onChange={() => onCheck?.(tab.id)}
        />
      )}
      {tab.favIconUrl && !failed ? (
        <img
          className="favicon"
          src={tab.favIconUrl}
          alt="favicon"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="favicon fallback" aria-hidden="true">
          {tab.title.charAt(0)}
        </span>
      )}
      {/* Three states on one 6px dot: live (open), keep (closed by "Close & keep", so restorable)
          and muted (plain closed). The keep colour lives on `.dot.keep`, not on the row, because a
          `.tab-row.keep .dot` rule also matched an open tab and repainted it the same orange. */}
      <span className={`status${open ? '' : ' closed'}`}>
        <span
          className={`dot${open ? ' live' : keep ? ' keep' : ' muted'}`}
          aria-label={open ? t('tab.statusOpen') : keep ? t('tab.statusClosedKept') : t('tab.statusClosedSaved')}
        />
      </span>
      <span className="title-grow">
        <button
          type="button"
          className="tab-title"
          // The url, not a description of the action: the row prints the url inline but caps
          // it at 220px, so this is the only place the rest of it can be read. The action is
          // already conveyed by the button itself and by the aria-label below.
          title={live ? tab.url : t('error.sessionNotLoaded')}
          aria-label={live ? t('tab.activateAria', { title: tab.title }) : t('error.sessionNotLoaded')}
          disabled={!live}
          onClick={activate}
        >
          {tab.title}
        </button>
        <span className="url mono">{tab.url.replace(/^https?:\/\/(www\.)?/, '')}</span>
      </span>
      <span className="actions">
        {groups.length > 1 && (
          <select
            aria-label={t('tab.moveAria')}
            value={groupId}
            onChange={(e) => moveTo(e.target.value)}
            onClick={(e) => e.stopPropagation()}
          >
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        )}
        {!open && (
          <button
            type="button"
            className="icon-btn"
            aria-label={live ? t('tab.restoreAria') : t('error.sessionNotLoaded')}
            title={live ? t('tab.restoreAria') : t('error.sessionNotLoaded')}
            disabled={!live}
            onClick={() =>
              void send({ type: 'RESTORE_TABS', urls: [tab.url], sessionId })
                .then((res) => {
                  const opened = (res.ok ? (res.data as { opened?: number } | undefined)?.opened : 0) ?? 0;
                  if (opened > 0) {
                    showClientUndoToast(t('undo.toast.restored'), () => send({ type: 'CLIENT_UNDO' }), t);
                  }
                })
                .catch((e) => {
                  toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error');
                })
            }
          >
            <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
              <path d="M220 128a92 92 0 1 1-92-92c29 0 55 13 72 34" />
              <path d="M204 56v72h-72" />
            </svg>
          </button>
        )}
        <button
          type="button"
          className={`icon-btn${keep ? ' active' : ''}`}
          aria-label={keep ? t('tab.keepOff') : t('tab.keepOn')}
          title={keep ? t('tab.keepOff') : t('tab.keepOn')}
          aria-pressed={keep}
          onClick={() =>
            void send({ type: 'TAB_KEEP', url: tab.url, keep: !keep, sessionId })
              .then((res) => reportFailure(res, 'error.unknownMessage', t))
              .catch(() => reportCrash(t))
          }
        >
          <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round">
            <path d="M80 32h96v192l-48-32-48 32z" />
          </svg>
        </button>
        {open && (
          <button
            type="button"
            className="icon-btn"
            aria-label={live ? t('tab.closeAndKeepAria') : t('error.sessionNotLoaded')}
            title={live ? t('tab.closeAndKeepTitle') : t('error.sessionNotLoaded')}
            disabled={!live}
            onClick={() =>
              void send({ type: 'TAB_CLOSE_KEEP', url: tab.url, sessionId })
                .then((res) => reportFailure(res, 'popup.closeToSaveFailed', t))
                .catch(() => reportCrash(t))
            }
          >
            <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
              <path d="M40 40h176v112H40z" />
              <path d="M40 152l22-36h172" />
              <path d="M40 196h176" />
            </svg>
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          aria-label={t('tab.removeAria')}
          title={t('tab.removeAria')}
          onClick={() =>
            void send({
              type: 'TAB_DELETE',
              id: tab.id,
              sessionId,
              // W18: only an open row has a copy to close (and to reopen on undo).
              ...(open ? { url: tab.url } : {}),
            })
              .then((res) => {
                if (res.ok) {
                  showUndoToast(
                    t('undo.toast.tabDeleted'),
                    (res.data as { operationId?: string } | undefined)?.operationId,
                    t,
                    open
                      ? () => {
                          void send({ type: 'RESTORE_TABS', urls: [tab.url], sessionId })
                            .then((r) => reportFailure(r, 'popup.restoreFailed', t))
                            .catch(() => reportCrash(t));
                        }
                      : undefined,
                  );
                } else {
                  toast(errorMessage(res.error, t), 'error');
                }
              })
              .catch((e) => {
                toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error');
              })
          }
        >
          <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
            <path d="M56 56l144 144M200 56L56 200" />
          </svg>
        </button>
      </span>
    </li>
  );
}
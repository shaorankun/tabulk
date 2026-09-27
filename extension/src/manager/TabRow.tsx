import { useState } from 'react';
import type { BackendGroup, BackendTab } from '../shared/types';
import { useI18n } from '../shared/i18n/I18nProvider';
import { send } from './service';

export function TabRow({
  tab,
  open,
  groupId,
  groups,
  moving = false,
  checked = false,
  onCheck,
  flash = false,
  keep = false,
}: {
  tab: BackendTab;
  open: boolean;
  groupId: string;
  groups: BackendGroup[];
  moving?: boolean;
  checked?: boolean;
  onCheck?: (id: string) => void;
  flash?: boolean;
  keep?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const { t } = useI18n();

  const moveTo = (target: string) => {
    if (target === groupId) return;
    void send({ type: 'TAB_MOVE', id: tab.id, groupId: target });
  };

  return (
    <li className={`tab-row${flash ? ' flash' : ''}${keep ? ' keep' : ''}`} data-tab-id={tab.id}>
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
      <span className={`status${open ? '' : ' closed'}`}>
        <span
          className={`dot${open ? ' live' : keep ? '' : ' muted'}`}
          aria-label={open ? t('tab.statusOpen') : t('tab.statusClosedSaved')}
        />
      </span>
      <span className="title-grow">
        <span className="tab-title" title={tab.url}>
          {tab.title}
        </span>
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
            aria-label={t('tab.restoreAria')}
            title={t('tab.restoreAria')}
            onClick={() => void send({ type: 'RESTORE_TABS', urls: [tab.url] })}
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
          onClick={() => void send({ type: 'TAB_KEEP', url: tab.url, keep: !keep })}
        >
          <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round">
            <path d="M80 32h96v192l-48-32-48 32z" />
          </svg>
        </button>
        {open && (
          <button
            type="button"
            className="icon-btn"
            aria-label={t('tab.closeAndKeepAria')}
            title={t('tab.closeAndKeepTitle')}
            onClick={() => void send({ type: 'TAB_CLOSE_KEEP', url: tab.url })}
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
          onClick={() => void send({ type: 'TAB_DELETE', id: tab.id })}
        >
          <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
            <path d="M56 56l144 144M200 56L56 200" />
          </svg>
        </button>
      </span>
    </li>
  );
}
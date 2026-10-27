import { useState } from 'react';
import type { BackendSession } from '../shared/types';
import { useI18n } from '../shared/i18n/I18nProvider';
import { reportCrash, reportFailure } from '../shared/failures';
import { GroupRow } from './GroupRow';
import { send } from './service';

export function SessionDetail({
  session,
  openUrls,
  keepUrls = [],
  revealTabId = '',
  revealNonce = 0,
  live = true,
}: {
  session: BackendSession;
  openUrls: string[];
  keepUrls?: string[];
  revealTabId?: string;
  revealNonce?: number;
  /** False when the session is not the one loaded in this window (W2). */
  live?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const { t } = useI18n();

  function commit(name: string) {
    setAdding(false);
    if (!name.trim()) return;
    void send({ type: 'GROUP_CREATE', sessionId: session.id, name: name.trim() })
      .then((res) => reportFailure(res, 'error.createFailed', t))
      .catch(() => reportCrash(t));
  }

  return (
    <section className="session-detail">
      <h1>{session.name}</h1>
      {session.groups.map((g) => (
        <GroupRow
          key={g.id}
          group={g}
          sessionId={session.id}
          groups={session.groups}
          openUrls={openUrls}
          keepUrls={keepUrls}
          revealTabId={revealTabId}
          revealNonce={revealNonce}
          live={live}
        />
      ))}
      <div className="add-group">
        {adding ? (
          <input
            autoFocus
            aria-label={t('manager.groupNameAria')}
            defaultValue=""
            placeholder={t('manager.newGroupPlaceholder')}
            onBlur={() => setAdding(false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit(e.currentTarget.value);
              if (e.key === 'Escape') setAdding(false);
            }}
          />
        ) : (
          <button type="button" className="ghost" onClick={() => setAdding(true)}>
            {t('manager.addGroup')}
          </button>
        )}
      </div>
    </section>
  );
}
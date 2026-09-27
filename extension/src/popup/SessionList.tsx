import type { SessionMeta } from '../shared/protocol';
import { useI18n } from '../shared/i18n/I18nProvider';

export function SessionList({ sessions, liveSessionId }: { sessions: SessionMeta[]; liveSessionId: string | null | undefined }) {
  const { t } = useI18n();

  return (
    <div className="session-list">
      {sessions.length === 0 ? (
        <p className="empty">{t('popup.emptySessions')}</p>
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
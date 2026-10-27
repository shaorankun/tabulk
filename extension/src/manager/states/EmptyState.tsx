import { useI18n } from '../../shared/i18n/I18nProvider';
import { send } from '../service';
import { reportCrash, reportFailure } from '../../shared/failures';

export function EmptyState({ onCreated }: { onCreated?: (id: string) => void }) {
  const { t } = useI18n();
  return (
    <div className="empty-state">
      <h2>{t('state.emptyTitle')}</h2>
      <p>{t('state.emptyBody')}</p>
      <button
        type="button"
        onClick={() => {
          void send({ type: 'SESSION_CREATE', name: t('manager.newSessionName') })
            .then((res) => {
              if (res.ok && res.data) onCreated?.((res.data as { id: string }).id);
              else reportFailure(res, 'error.createFailed', t);
            })
            .catch(() => reportCrash(t));
        }}
      >
        {t('state.emptyAction')}
      </button>
    </div>
  );
}
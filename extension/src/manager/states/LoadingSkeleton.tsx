import { useI18n } from '../../shared/i18n/I18nProvider';

export function LoadingSkeleton({
  waking = false,
  elapsedSec = 0,
  onSwitchLocal,
}: {
  waking?: boolean;
  elapsedSec?: number;
  onSwitchLocal?: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="loading-skeleton" role="status" aria-label={t('common.loading')}>
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="skeleton-row" />
      ))}
      {waking && (
        <div className="waking-banner">
          <strong>{t('server.wakingTitle')}</strong>
          <p>{t('server.wakingBody', { seconds: elapsedSec })}</p>
          {onSwitchLocal && (
            <button type="button" onClick={onSwitchLocal}>
              {t('auth.useLocal')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
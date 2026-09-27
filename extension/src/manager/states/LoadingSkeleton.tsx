import { useI18n } from '../../shared/i18n/I18nProvider';

export function LoadingSkeleton() {
  const { t } = useI18n();
  return (
    <div className="loading-skeleton" role="status" aria-label={t('common.loading')}>
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="skeleton-row" />
      ))}
    </div>
  );
}
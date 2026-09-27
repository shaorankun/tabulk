import { useI18n } from '../../shared/i18n/I18nProvider';

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="error-state" role="alert">
      <p>{t('state.errorPrefix', { message })}</p>
      <button type="button" onClick={onRetry}>
        {t('common.retry')}
      </button>
    </div>
  );
}
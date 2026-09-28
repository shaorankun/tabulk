import { useI18n } from '../../shared/i18n/I18nProvider';
import { errorMessage } from '../../shared/i18n/errors';

export function ErrorState({ code, onRetry }: { code: string; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="error-state" role="alert">
      <p>{t('state.errorPrefix', { message: errorMessage(code, t) })}</p>
      <button type="button" onClick={onRetry}>
        {t('common.retry')}
      </button>
    </div>
  );
}
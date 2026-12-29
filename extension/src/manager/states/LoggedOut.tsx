import { LogoMark } from '../../shared/Logo';
import type { ServerStatus } from '../../shared/types';
import { useI18n } from '../../shared/i18n/I18nProvider';

export function LoggedOut({
  serverStatus,
  elapsedSec = 0,
  onUseLocal,
  onRetry,
}: {
  serverStatus?: ServerStatus;
  elapsedSec?: number;
  onUseLocal?: () => void;
  onRetry?: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="logged-out">
      <div className="logged-out-brand">
        <LogoMark />
        <h1>Tabulk</h1>
      </div>
      <p>{t('state.loggedOutBody')}</p>
      {serverStatus === 'waking' && (
        <div className="waking-banner" role="status">
          <strong>{t('server.wakingTitle')}</strong>
          <p>{t('server.wakingBody', { seconds: elapsedSec })}</p>
        </div>
      )}
      {serverStatus === 'offline' && (
        <div className="waking-banner waking-banner--offline" role="status">
          <p>{t('server.offlineBody')}</p>
          {onRetry && (
            <button type="button" onClick={onRetry}>
              {t('server.retry')}
            </button>
          )}
        </div>
      )}
      <div className="logged-out-actions">
        <a className="btn-primary" href="../popup/index.html" target="_blank" rel="noreferrer">
          {t('auth.login')}
        </a>
        {onUseLocal && (
          <button type="button" onClick={onUseLocal}>
            {t('auth.useLocal')}
          </button>
        )}
      </div>
      {onUseLocal && <p className="auth-local-hint">{t('auth.localHint')}</p>}
    </div>
  );
}
import { LogoMark } from '../../shared/Logo';
import { useI18n } from '../../shared/i18n/I18nProvider';

export function LoggedOut() {
  const { t } = useI18n();
  return (
    <div className="logged-out">
      <div className="logged-out-brand">
        <LogoMark />
        <h1>Tabulk</h1>
      </div>
      <p>{t('state.loggedOutBody')}</p>
      <a className="btn-primary" href="../popup/index.html" target="_blank" rel="noreferrer">
        {t('auth.login')}
      </a>
    </div>
  );
}
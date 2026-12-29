import { useI18n } from '../../shared/i18n/I18nProvider';

export function LoggedOut() {
  const { t } = useI18n();
  return (
    <div className="logged-out">
      <h1>Tabulk</h1>
      <p>{t('state.loggedOutBody')}</p>
      <a href="../popup/index.html" target="_blank" rel="noreferrer">
        {t('auth.login')}
      </a>
    </div>
  );
}
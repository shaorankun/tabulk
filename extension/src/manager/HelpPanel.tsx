import { useI18n } from '../shared/i18n/I18nProvider';

export function HelpPanel() {
  const { t } = useI18n();
  return (
    <div className="help-panel" role="region" aria-label={t('manager.helpTitle')}>
      <h2>{t('help.title')}</h2>
      <dl>
        <dt>Sync now</dt>
        <dd>{t('help.syncBody')}</dd>
        <dt>Capture mode: Auto / Manual</dt>
        <dd>{t('help.captureBody')}</dd>
        <dt>Restore style: Native / Flat</dt>
        <dd>{t('help.restoreBody')}</dd>
        <dt>{t('help.graceTitle')}</dt>
        <dd>{t('help.graceBody')}</dd>
        <dt>{t('help.keepTitle')}</dt>
        <dd>{t('help.keepBody')}</dd>
        <dt>Bind window ↔ session</dt>
        <dd>{t('help.bindBody')}</dd>
      </dl>
    </div>
  );
}
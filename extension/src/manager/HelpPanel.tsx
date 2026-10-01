import { useI18n } from '../shared/i18n/I18nProvider';
import { modifierKeyLabel } from '../shared/platform';

/**
 * Content only: the panel, the backdrop, the close button and the title all belong to
 * Modal, so this is just the definition list the modal body wraps.
 *
 * Every heading now comes from the catalog. Four of them used to be hardcoded English
 * ("Sync now", "Capture mode: ...", "Restore style: ...", "Bind window ↔ session") while
 * the bodies below them were localised, which meant the panel was half-translated: switch
 * to Vietnamese and the sentences followed but the headings stayed English.
 */
export function HelpPanel() {
  const { t } = useI18n();
  return (
    <dl className="help-list">
      <dt>{t('help.syncTitle')}</dt>
      <dd>{t('help.syncBody')}</dd>
      <dt>{t('help.captureTitle')}</dt>
      <dd>{t('help.captureBody')}</dd>
      <dt>{t('help.restoreTitle')}</dt>
      <dd>{t('help.restoreBody')}</dd>
      <dt>{t('help.graceTitle')}</dt>
      <dd>{t('help.graceBody')}</dd>
      <dt>{t('help.keepTitle')}</dt>
      <dd>{t('help.keepBody')}</dd>
      <dt>{t('help.bindTitle')}</dt>
      <dd>{t('help.bindBody')}</dd>
      {/* A dt/dd pair of its own, not a bare dd hung under another term: a shortcut for a
          different feature filed under "Capture mode" reads as part of it. And the key comes
          from the platform, so a Mac is told ⌘ P rather than Ctrl P. */}
      <dt>{t('help.paletteTitle')}</dt>
      <dd>{t('help.paletteBody', { key: modifierKeyLabel() })}</dd>
    </dl>
  );
}

import type { Settings } from '../shared/types';
import { useI18n } from '../shared/i18n/I18nProvider';
import { reportCrash, reportFailure } from '../shared/failures';
import { send } from './service';

/**
 * The form only - the panel, title and close button belong to Modal.
 *
 * Every control dispatches on change and there is no Save button on purpose: these are
 * the same values the background reads on every alarm, so a staged edit would only add a
 * way to forget one. The trade-off is that a failed write shows up as a control that snaps
 * back, so the rejection is surfaced as a toast instead of being swallowed.
 */
export function SettingsPanel({ settings }: { settings: Settings }) {
  const { t } = useI18n();

  function dispatch<K extends keyof Settings>(key: K, value: Settings[K]) {
    void send({ type: 'SET_SETTING', key, value })
      .then((res) => reportFailure(res, 'settings.saveFailed', t))
      // A rejected send means the background never answered, so nothing will correct the
      // control by itself. Silence here is what made the dynamic-import bug invisible.
      .catch(() => reportCrash(t));
  }

  return (
    <form className="settings-panel" onSubmit={(e) => e.preventDefault()}>
      <label>
        {t('settings.captureMode')}
        <select
          aria-label={t('settings.captureMode')}
          value={settings.captureMode}
          onChange={(e) => dispatch('captureMode', e.target.value as Settings['captureMode'])}
        >
          <option value="auto">Auto</option>
          <option value="manual">Manual</option>
        </select>
      </label>
      <label>
        {t('settings.restoreStyle')}
        <select
          aria-label={t('settings.restoreStyle')}
          value={settings.restoreStyle}
          onChange={(e) => dispatch('restoreStyle', e.target.value as Settings['restoreStyle'])}
        >
          <option value="native">{t('settings.native')}</option>
          <option value="flat">{t('settings.flat')}</option>
        </select>
      </label>
      <label>
        {t('settings.snapshotInterval')}
        <input
          type="number"
          aria-label={t('settings.snapshotInterval')}
          min={30}
          step={30}
          value={settings.snapshotIntervalSec}
          onChange={(e) => dispatch('snapshotIntervalSec', Math.max(30, Number(e.target.value)))}
        />
      </label>
      <label>
        {t('settings.theme')}
        <select
          aria-label={t('settings.theme')}
          value={settings.theme}
          onChange={(e) => dispatch('theme', e.target.value as Settings['theme'])}
        >
          <option value="system">{t('settings.themeSystem')}</option>
          <option value="light">{t('settings.themeLight')}</option>
          <option value="dark">{t('settings.themeDark')}</option>
        </select>
      </label>
      <label>
        {t('settings.language')}
        <select
          aria-label={t('settings.language')}
          value={settings.lang}
          onChange={(e) => dispatch('lang', e.target.value as Settings['lang'])}
        >
          <option value="vi">{t('settings.languageVi')}</option>
          <option value="en">{t('settings.languageEn')}</option>
        </select>
      </label>
      <label>
        {t('settings.apiBaseUrl')}
        <input
          type="url"
          aria-label={t('settings.apiBaseUrl')}
          value={settings.apiBaseUrl}
          onChange={(e) => dispatch('apiBaseUrl', e.target.value)}
        />
      </label>
      <label>
        {t('settings.staleThreshold')}
        <select
          aria-label={t('settings.staleThreshold')}
          value={settings.staleThresholdDays}
          onChange={(e) =>
            dispatch('staleThresholdDays', Number(e.target.value) as Settings['staleThresholdDays'])
          }
        >
          <option value={7}>{t('settings.staleDays', { count: 7 })}</option>
          <option value={14}>{t('settings.staleDays', { count: 14 })}</option>
          <option value={30}>{t('settings.staleDays', { count: 30 })}</option>
          <option value={60}>{t('settings.staleDays', { count: 60 })}</option>
          <option value={-1}>{t('settings.staleNever')}</option>
        </select>
      </label>
      <label className="toggle">
        <input
          type="checkbox"
          aria-label={t('settings.autoArchive')}
          checked={settings.autoArchiveStale}
          onChange={(e) => dispatch('autoArchiveStale', e.target.checked)}
        />
        <span>{t('settings.autoArchive')}</span>
      </label>
      <label className="toggle">
        <input
          type="checkbox"
          aria-label={t('settings.suspendTabs')}
          checked={settings.suspendBackgroundTabs}
          onChange={(e) => dispatch('suspendBackgroundTabs', e.target.checked)}
        />
        <span>{t('settings.suspendTabs')}</span>
      </label>
    </form>
  );
}

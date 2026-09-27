import type { Settings } from '../shared/types';
import { useI18n } from '../shared/i18n/I18nProvider';
import { send } from './service';

export function SettingsPanel({ settings }: { settings: Settings }) {
  const { t } = useI18n();

  function dispatch<K extends keyof Settings>(key: K, value: Settings[K]) {
    void send({ type: 'SET_SETTING', key, value }).catch(() => undefined);
  }

  return (
    <form className="settings-panel" onSubmit={(e) => e.preventDefault()}>
      <h2>{t('settings.title')}</h2>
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
    </form>
  );
}

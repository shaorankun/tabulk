import type { Settings } from '../shared/types';
import type { UiToSw } from '../shared/protocol';

export function SettingsPanel({ settings }: { settings: Settings }) {
  function dispatch(key: keyof Settings, value: unknown) {
    chrome.runtime.sendMessage?.({ type: 'SET_SETTING', key, value } as UiToSw, () => undefined);
  }

  return (
    <form className="settings-panel" onSubmit={(e) => e.preventDefault()}>
      <h2>Cài đặt</h2>
      <label>
        Chế độ capture (Capture mode)
        <select
          aria-label="Capture mode"
          value={settings.captureMode}
          onChange={(e) => dispatch('captureMode', e.target.value as Settings['captureMode'])}
        >
          <option value="auto">Auto</option>
          <option value="manual">Manual</option>
        </select>
      </label>
      <label>
        Cách khôi phục (Restore style)
        <select
          aria-label="Restore style"
          value={settings.restoreStyle}
          onChange={(e) => dispatch('restoreStyle', e.target.value as Settings['restoreStyle'])}
        >
          <option value="native">Native groups</option>
          <option value="flat">Flat (không gom group)</option>
        </select>
      </label>
      <label>
        Chu kỳ snapshot (giây) (Snapshot interval)
        <input
          type="number"
          aria-label="Snapshot interval (giây)"
          min={30}
          step={30}
          value={settings.snapshotIntervalSec}
          onChange={(e) => dispatch('snapshotIntervalSec', Math.max(30, Number(e.target.value)))}
        />
      </label>
      <label>
        Giao diện (Theme)
        <select
          aria-label="Theme"
          value={settings.theme}
          onChange={(e) => dispatch('theme', e.target.value as Settings['theme'])}
        >
          <option value="system">Theo hệ thống (System)</option>
          <option value="light">Sáng (Light)</option>
          <option value="dark">Tối (Dark)</option>
        </select>
      </label>
      <label>
        API base URL
        <input
          type="url"
          aria-label="API base URL"
          value={settings.apiBaseUrl}
          onChange={(e) => dispatch('apiBaseUrl', e.target.value)}
        />
      </label>
    </form>
  );
}
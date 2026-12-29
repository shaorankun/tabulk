import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SettingsPanel } from './SettingsPanel';
import * as managerService from './service';
import { translate } from '../shared/i18n/translate';

jest.mock('./service', () => ({ send: jest.fn(() => Promise.resolve({ ok: true })) }));

const settings = {
  captureMode: 'auto' as const,
  restoreStyle: 'native' as const,
  snapshotIntervalSec: 60,
  apiBaseUrl: 'http://localhost:3000',
  storageMode: 'remote' as const,
  onboardingDone: true,
  theme: 'system' as const,
  lang: 'vi' as const,
  staleThresholdDays: 30 as const,
  autoArchiveStale: true as const,
  suspendBackgroundTabs: true as const,
};

beforeEach(() => {
  jest.mocked(managerService.send).mockClear();
  document.querySelector('.toast-root')?.remove();
});

test('changing captureMode → dispatches SET_SETTING with manual', async () => {
  render(<SettingsPanel settings={settings} />);
  const select = screen.getByRole('combobox', { name: /capture/i });
  fireEvent.change(select, { target: { value: 'manual' } });
  expect(managerService.send).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'SET_SETTING', key: 'captureMode', value: 'manual' }),
  );
});

test('changing restoreStyle → dispatches SET_SETTING', async () => {
  render(<SettingsPanel settings={settings} />);
  const select = screen.getByRole('combobox', { name: /restore|khôi phục/i });
  fireEvent.change(select, { target: { value: 'flat' } });
  expect(managerService.send).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'SET_SETTING', key: 'restoreStyle', value: 'flat' }),
  );
});

test('snapshotIntervalSec has a min of 30', async () => {
  render(<SettingsPanel settings={settings} />);
  const input = screen.getByRole('spinbutton', { name: /interval|snapshot/i }) as HTMLInputElement;
  expect(input.min).toBe('30');
});

test('changing theme → dispatches SET_SETTING', async () => {
  render(<SettingsPanel settings={settings} />);
  const select = screen.getByRole('combobox', { name: /theme|giao diện/i });
  fireEvent.change(select, { target: { value: 'dark' } });
  expect(managerService.send).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'SET_SETTING', key: 'theme', value: 'dark' }),
  );
});

it('renders a language select bound to settings.lang', () => {
  render(<SettingsPanel settings={{ ...settings, lang: 'vi' }} />);
  const select = screen.getByRole('combobox', { name: /ngôn ngữ|language/i });
  expect(select).toHaveValue('vi');
});

it('dispatches SET_SETTING when the language changes', async () => {
  const send = jest.fn(() => Promise.resolve({ ok: true }));
  jest.mocked(managerService.send).mockImplementationOnce(send as never);
  render(<SettingsPanel settings={{ ...settings, lang: 'vi' }} />);
  fireEvent.change(screen.getByRole('combobox', { name: /ngôn ngữ|language/i }), {
    target: { value: 'en' },
  });
  expect(send).toHaveBeenCalledWith({ type: 'SET_SETTING', key: 'lang', value: 'en' });
});

it('renders the stale threshold select bound to settings.staleThresholdDays', () => {
  render(<SettingsPanel settings={settings} />);
  const select = screen.getByRole('combobox', { name: /ngưỡng|stale/i });
  expect(select).toHaveValue('30');
});

it('dispatches SET_SETTING when the stale threshold changes', () => {
  render(<SettingsPanel settings={settings} />);
  fireEvent.change(screen.getByRole('combobox', { name: /ngưỡng|stale/i }), {
    target: { value: '-1' },
  });
  expect(managerService.send).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'SET_SETTING', key: 'staleThresholdDays', value: -1 }),
  );
});

it('renders the auto-archive checkbox bound to settings.autoArchiveStale', () => {
  const { rerender } = render(<SettingsPanel settings={settings} />);
  const byName = /t\u1EF1 \u0111\u1ED9ng l\u01B0u tr\u1EEF tab c\u0169|auto-archive/i;
  expect(screen.getByRole('checkbox', { name: byName })).toBeChecked();
  rerender(<SettingsPanel settings={{ ...settings, autoArchiveStale: false }} />);
  expect(screen.getByRole('checkbox', { name: byName })).not.toBeChecked();
});

it('toggling auto-archive dispatches SET_SETTING with a boolean', () => {
  render(<SettingsPanel settings={settings} />);
  fireEvent.click(
    screen.getByRole('checkbox', { name: /t\u1EF1 \u0111\u1ED9ng l\u01B0u tr\u1EEF tab c\u0169|auto-archive/i }),
  );
  expect(managerService.send).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'SET_SETTING', key: 'autoArchiveStale', value: false }),
  );
});

test('unchecking the suspend toggle dispatches SET_SETTING with suspendBackgroundTabs false', () => {
  render(<SettingsPanel settings={settings} />);
  const box = screen.getByRole('checkbox', { name: /suspend|ng\u1EE7 \u0111\u00F4ng/i });
  expect(box).toBeChecked();
  fireEvent.click(box);
  expect(managerService.send).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'SET_SETTING',
      key: 'suspendBackgroundTabs',
      value: false,
    }),
  );
});
it('lays each boolean option out as a checkbox beside its own label text', () => {
  // The two toggles used to render through the same column layout as the selects, so the
  // checkbox sat under the heading in an empty 200px cell and read as detached from its
  // option. The row layout is stylesheet work (styles.test.ts), but this pins the DOM shape it
  // depends on: the input first, the text in its own span.
  render(<SettingsPanel settings={settings} />);
  const labels = Array.from(document.querySelectorAll('.settings-panel label.toggle'));
  expect(labels).toHaveLength(2);
  for (const label of labels) {
    const [first, second] = Array.from(label.children);
    expect(first.tagName).toBe('INPUT');
    expect((first as HTMLInputElement).type).toBe('checkbox');
    expect(second.tagName).toBe('SPAN');
    expect(second.textContent?.trim()).not.toBe('');
  }
});

test('a refused setting names the cause instead of a generic sentence', async () => {
  jest
    .mocked(managerService.send)
    .mockResolvedValueOnce({ ok: false, error: 'not-authenticated' } as never);
  render(<SettingsPanel settings={settings} />);
  fireEvent.change(screen.getByRole('combobox', { name: /theme|giao di\u1EC7n/i }), {
    target: { value: 'dark' },
  });
  await waitFor(() =>
    expect(document.querySelector('.toast')?.textContent).toBe(
      translate('vi', 'error.notAuthenticated'),
    ),
  );
});

describe('apiBaseUrl commit behavior', () => {
  test('typing does not dispatch SET_SETTING; blur commits normalized URL', () => {
    render(<SettingsPanel settings={settings} />);
    const input = screen.getByLabelText(/API base URL|API/i);
    fireEvent.change(input, { target: { value: 'https://api.example.com/' } });
    expect(managerService.send).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(managerService.send).toHaveBeenCalledWith({
      type: 'SET_SETTING',
      key: 'apiBaseUrl',
      value: 'https://api.example.com',
    });
  });

  test('pressing Enter commits normalized URL', () => {
    render(<SettingsPanel settings={settings} />);
    const input = screen.getByLabelText(/API base URL|API/i);
    fireEvent.change(input, { target: { value: 'https://api.example.com/v1///' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(managerService.send).toHaveBeenCalledWith({
      type: 'SET_SETTING',
      key: 'apiBaseUrl',
      value: 'https://api.example.com/v1',
    });
  });

  test('invalid URL on blur shows toast, resets input, and does not dispatch', async () => {
    render(<SettingsPanel settings={settings} />);
    const input = screen.getByLabelText(/API base URL|API/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'http://example.com' } });
    fireEvent.blur(input);
    expect(managerService.send).not.toHaveBeenCalled();
    expect(input.value).toBe('http://localhost:3000');
    await waitFor(() =>
      expect(document.querySelector('.toast')?.textContent).toBe(
        translate('vi', 'error.invalidApiUrl'),
      ),
    );
  });
});
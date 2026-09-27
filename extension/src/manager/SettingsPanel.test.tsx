import { render, screen, fireEvent } from '@testing-library/react';
import { SettingsPanel } from './SettingsPanel';
import { chrome } from 'jest-chrome';

const settings = {
  captureMode: 'auto' as const,
  restoreStyle: 'native' as const,
  snapshotIntervalSec: 60,
  apiBaseUrl: 'http://localhost:3000',
  onboardingDone: true,
  theme: 'system' as const,
  lang: 'vi' as const,
};

beforeEach(() => {
  (chrome.runtime.sendMessage as jest.Mock).mockClear();
});

test('đổi captureMode → dispatch SET_SETTING cách manual', async () => {
  render(<SettingsPanel settings={settings} />);
  const select = screen.getByRole('combobox', { name: /capture/i });
  fireEvent.change(select, { target: { value: 'manual' } });
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'SET_SETTING', key: 'captureMode', value: 'manual' }),
    expect.any(Function),
  );
});

test('đổi restoreStyle → dispatch SET_SETTING', async () => {
  render(<SettingsPanel settings={settings} />);
  const select = screen.getByRole('combobox', { name: /restore/i });
  fireEvent.change(select, { target: { value: 'flat' } });
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'SET_SETTING', key: 'restoreStyle', value: 'flat' }),
    expect.any(Function),
  );
});

test('snapshotIntervalSec có min 30', async () => {
  render(<SettingsPanel settings={settings} />);
  const input = screen.getByRole('spinbutton', { name: /interval/i }) as HTMLInputElement;
  expect(input.min).toBe('30');
});

test('đổi theme → dispatch SET_SETTING', async () => {
  render(<SettingsPanel settings={settings} />);
  const select = screen.getByRole('combobox', { name: /theme/i });
  fireEvent.change(select, { target: { value: 'dark' } });
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'SET_SETTING', key: 'theme', value: 'dark' }),
    expect.any(Function),
  );
});
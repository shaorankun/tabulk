import { resolveTheme, applyTheme } from './theme';

describe('resolveTheme', () => {
  test('returns dark/light directly (no system dependency)', () => {
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('dark', true)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('light', false)).toBe('light');
  });

  test('system follows prefers-color-scheme', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });
});

describe('applyTheme', () => {
  beforeEach(() => delete document.documentElement.dataset.theme);

  test('sets data-theme="dark" when the resolved theme is dark', () => {
    applyTheme('dark', false);
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  test('sets data-theme="light" when the resolved theme is light', () => {
    applyTheme('light', true);
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  test('system + systemDark=true → dark', () => {
    applyTheme('system', true);
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});
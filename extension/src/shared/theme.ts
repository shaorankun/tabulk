export type ThemeSetting = 'light' | 'dark' | 'system';

export function resolveTheme(theme: ThemeSetting, systemDark: boolean): 'light' | 'dark' {
  if (theme === 'system') return systemDark ? 'dark' : 'light';
  return theme;
}

export function applyTheme(theme: ThemeSetting, systemDark: boolean): void {
  document.documentElement.dataset.theme = resolveTheme(theme, systemDark);
}

export function systemPrefersDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}
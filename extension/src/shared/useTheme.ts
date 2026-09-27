import { useEffect } from 'react';
import { applyTheme, systemPrefersDark, type ThemeSetting } from './theme';

export function useTheme(theme: ThemeSetting): void {
  useEffect(() => {
    applyTheme(theme, systemPrefersDark());
    if (theme !== 'system' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system', systemPrefersDark());
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [theme]);
}
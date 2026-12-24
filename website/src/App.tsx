import { useCallback, useEffect, useState } from 'react';
import { translate, type Lang, type MessageKey } from './i18n/messages';
import { Header } from './components/Header';
import { Hero } from './components/Hero';
import { InteractivePreview } from './components/InteractivePreview';
import { Capabilities } from './components/Capabilities';
import { InstallGuide } from './components/InstallGuide';
import { Footer } from './components/Footer';

const LANG_KEY = 'tabulk-site-lang';
const THEME_KEY = 'tabulk-site-theme';

function readStoredLang(): Lang {
  try {
    return localStorage.getItem(LANG_KEY) === 'vi' ? 'vi' : 'en';
  } catch {
    return 'en';
  }
}

function readStoredTheme(): 'dark' | 'light' {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function App() {
  const [lang, setLang] = useState<Lang>(readStoredLang);
  const [theme, setTheme] = useState<'dark' | 'light'>(readStoredTheme);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore storage errors in restricted browsing modes
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    try {
      localStorage.setItem(LANG_KEY, lang);
    } catch {
      // ignore storage errors in restricted browsing modes
    }
  }, [lang]);

  const t = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) =>
      translate(lang, key, params),
    [lang],
  );

  return (
    <div className="site-shell">
      <Header
        lang={lang}
        theme={theme}
        t={t}
        onLangChange={setLang}
        onThemeToggle={() => setTheme((cur) => (cur === 'dark' ? 'light' : 'dark'))}
      />
      <main className="container">
        <Hero t={t} />
        <InteractivePreview t={t} />
        <Capabilities t={t} />
        <InstallGuide t={t} />
      </main>
      <Footer t={t} />
    </div>
  );
}

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { getSettings, onSettingsChanged, DEFAULT_SETTINGS } from '../storage';
import { translate, type Params } from './translate';
import type { Lang, MessageKey } from './messages';

export interface I18nValue {
  lang: Lang;
  t: (key: MessageKey, params?: Params) => string;
}

// The default context is a working Vietnamese translator, so any component can call
// useI18n() without a provider above it. That is what lets the 177 existing component
// tests keep rendering components in isolation.
const I18nContext = createContext<I18nValue>({
  lang: 'vi',
  t: (key, params) => translate('vi', key, params),
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(DEFAULT_SETTINGS.lang);

  useEffect(() => {
    void getSettings().then((s) => setLang(s.lang));
    return onSettingsChanged(() => {
      void getSettings().then((s) => setLang(s.lang));
    });
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const value: I18nValue = { lang, t: (key, params) => translate(lang, key, params) };
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}

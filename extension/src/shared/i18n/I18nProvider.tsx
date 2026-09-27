import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { getSettings, onSettingsChanged } from '../storage';
import { translate, type Params } from './translate';
import type { Lang, MessageKey } from './messages';

export interface I18nValue {
  /** null until the first settings read resolves, so consumers can tell "unknown" from "vi". */
  lang: Lang | null;
  t: (key: MessageKey, params?: Params) => string;
}

// The default context is a working Vietnamese translator, so any component can call
// useI18n() without a provider above it. That is what lets the 177 existing component
// tests keep rendering components in isolation.
const I18nContext = createContext<I18nValue>({
  lang: 'vi',
  t: (key, params) => translate('vi', key, params),
});

export interface I18nProviderProps {
  children: ReactNode;
  /** Rendered instead of the children until the first settings read resolves. */
  fallback?: ReactNode;
}

export function I18nProvider({ children, fallback }: I18nProviderProps) {
  const [lang, setLang] = useState<Lang | null>(null);

  useEffect(() => {
    void getSettings().then((s) => setLang(s.lang));
    return onSettingsChanged(() => {
      void getSettings().then((s) => setLang(s.lang));
    });
  }, []);

  useEffect(() => {
    if (lang) document.documentElement.lang = lang;
  }, [lang]);

  // Nothing localized may paint before the language is known, otherwise an English user
  // sees one Vietnamese frame. The caller's own loading UI belongs in `fallback`.
  if (lang === null) return <>{fallback ?? null}</>;

  const value: I18nValue = { lang, t: (key, params) => translate(lang, key, params) };
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}

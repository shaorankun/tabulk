import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { getSettings, onSettingsChanged, DEFAULT_SETTINGS } from '../storage';
import { translate, type Params } from './translate';
import type { Lang, MessageKey } from './messages';

export interface I18nValue {
  /** null until the first settings read resolves, so consumers can tell "unknown" from "vi". */
  lang: Lang | null;
  t: (key: MessageKey, params?: Params) => string;
}

// The default context is a working Vietnamese translator, so any component can call
// useI18n() without a provider above it. That is what lets the pre-existing
// component tests keep rendering components in isolation, unmounted and unwrapped.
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
    // A rejected read must not leave the gate shut: an unreachable storage area would pin
    // the fallback on screen forever, with none of the app's own error handling in front of
    // it. Fail open to the default language instead, read from the same place getSettings()
    // merges it, so the default cannot drift from the one the settings layer documents.
    const read = () => {
      void getSettings()
        .then((s) => setLang(s.lang))
        .catch(() => setLang(DEFAULT_SETTINGS.lang));
    };
    read();
    return onSettingsChanged(read);
  }, []);

  useEffect(() => {
    if (lang) document.documentElement.lang = lang;
  }, [lang]);

  // While the language is unknown, render `fallback` INSTEAD of the provider, so no
  // localized subtree paints under a guessed locale. Be precise about what this does and
  // does not achieve: `fallback` is still outside the provider, so a fallback that calls
  // useI18n() reads the DEFAULT locale (vi). If the fallback must speak the user's real
  // language, it has to wait for `lang` instead.
  if (lang === null) return <>{fallback ?? null}</>;

  const value: I18nValue = { lang, t: (key, params) => translate(lang, key, params) };
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}

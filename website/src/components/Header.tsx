import type { Lang, MessageKey } from '../i18n/messages';
import { LogoMark } from './LogoMark';

const GITHUB_URL = 'https://github.com/shaorankun/tabulk';

interface HeaderProps {
  lang: Lang;
  theme: 'dark' | 'light';
  t: (key: MessageKey) => string;
  onLangChange: (lang: Lang) => void;
  onThemeToggle: () => void;
}

export function Header({ lang, theme, t, onLangChange, onThemeToggle }: HeaderProps) {
  return (
    <header className="site-header">
      <div className="header-inner">
        <a href="#top" className="brand">
          <LogoMark size={20} />
          <span>TABULK</span>
        </a>
        <div className="header-right">
          <nav className="header-nav" aria-label="Primary">
            <a href="#features">{t('nav.features')}</a>
            <a href="#install">{t('nav.install')}</a>
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">
              {t('nav.github')} ↗
            </a>
          </nav>
          <div className="header-controls">
            <div className="seg-group" role="group" aria-label={t('nav.langAria')}>
              <button
                type="button"
                className={`seg-btn${lang === 'en' ? ' active' : ''}`}
                aria-pressed={lang === 'en'}
                onClick={() => onLangChange('en')}
              >
                EN
              </button>
              <button
                type="button"
                className={`seg-btn${lang === 'vi' ? ' active' : ''}`}
                aria-pressed={lang === 'vi'}
                onClick={() => onLangChange('vi')}
              >
                VI
              </button>
            </div>
            <button
              type="button"
              className="ctl-btn"
              aria-label={t('nav.themeAria')}
              onClick={onThemeToggle}
            >
              {theme === 'dark' ? t('nav.themeToLight') : t('nav.themeToDark')}
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}

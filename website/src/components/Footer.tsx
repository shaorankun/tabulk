import type { MessageKey } from '../i18n/messages';
import { LogoMark } from './LogoMark';

const REPO_URL = 'https://github.com/shaorankun/tabulk';
const RELEASES_URL = 'https://github.com/shaorankun/tabulk/releases';
const ISSUES_URL = 'https://github.com/shaorankun/tabulk/issues';

export function Footer({ t }: { t: (key: MessageKey) => string }) {
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <span className="footer-left">
          <LogoMark size={16} />
          <span>{t('footer.tagline')}</span>
          <span>·</span>
          <span>{t('footer.license')}</span>
        </span>
        <div className="footer-links">
          <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
            {t('footer.repo')}
          </a>
          <a href={RELEASES_URL} target="_blank" rel="noopener noreferrer">
            {t('footer.releases')}
          </a>
          <a href={ISSUES_URL} target="_blank" rel="noopener noreferrer">
            {t('footer.issues')}
          </a>
          <span>{t('footer.privacy')}</span>
        </div>
      </div>
    </footer>
  );
}

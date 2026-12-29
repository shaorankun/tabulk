import type { MessageKey } from '../i18n/messages';

const REPO_URL = 'https://github.com/shaorankun/tabulk';
const RELEASES_URL = 'https://github.com/shaorankun/tabulk/releases';

const SPEC_ROWS: { label: MessageKey; value: MessageKey }[] = [
  { label: 'hero.specPlatformLabel', value: 'hero.specPlatformValue' },
  { label: 'hero.specStackLabel', value: 'hero.specStackValue' },
  { label: 'hero.specSearchLabel', value: 'hero.specSearchValue' },
  { label: 'hero.specHostingLabel', value: 'hero.specHostingValue' },
  { label: 'hero.specVersionLabel', value: 'hero.specVersionValue' },
];

export function Hero({ t }: { t: (key: MessageKey) => string }) {
  return (
    <section id="top" className="section">
      <div className="hero">
        <div className="hero-grid">
          <div className="hero-copy hero-enter">
            <p className="hero-eyebrow">{t('hero.eyebrow')}</p>
            <h1 className="hero-title">
              <span className="line">{t('hero.titleLine1')}</span>
              <span className="line line-accent">{t('hero.titleLine2')}</span>
            </h1>
            <p className="hero-subtitle">{t('hero.subtitle')}</p>
            <div className="cta-row">
              <a
                href={RELEASES_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary"
              >
                {t('hero.ctaDownload')}
              </a>
              <button
                type="button"
                className="btn btn-soon"
                aria-disabled="true"
                disabled
              >
                {t('hero.ctaStore')}
              </button>
              <a
                href={REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-text"
              >
                {t('hero.ctaSource')} ↗
              </a>
            </div>
            <div className="hero-meta">{t('hero.meta')}</div>
          </div>

          <aside className="hero-spec hero-enter hero-enter-delay" aria-label={t('hero.specTitle')}>
            <div className="hero-spec-head">{t('hero.specTitle')}</div>
            <dl className="hero-spec-list">
              {SPEC_ROWS.map((row) => (
                <div key={row.label} className="hero-spec-row">
                  <dt>{t(row.label)}</dt>
                  <dd>{t(row.value)}</dd>
                </div>
              ))}
            </dl>
          </aside>
        </div>
      </div>
    </section>
  );
}

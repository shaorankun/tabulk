import type { MessageKey } from '../i18n/messages';
import { LogoMark } from './LogoMark';

export type InstallStep = 0 | 1 | 2 | 3;

interface InstallDemoProps {
  activeStep: InstallStep;
  paused: boolean;
  onSelectStep: (step: InstallStep) => void;
  onTogglePause: () => void;
  t: (key: MessageKey) => string;
}

const STEP_META: {
  step: InstallStep;
  code: string;
  tabTitle: string;
  url: string;
  caption: MessageKey;
}[] = [
  {
    step: 0,
    code: '01',
    tabTitle: 'Releases · shaorankun/tabulk',
    url: 'github.com/shaorankun/tabulk/releases',
    caption: 'install.demoStep1Caption',
  },
  {
    step: 1,
    code: '02',
    tabTitle: 'Extensions',
    url: 'chrome://extensions',
    caption: 'install.demoStep2Caption',
  },
  {
    step: 2,
    code: '03',
    tabTitle: 'Extensions',
    url: 'chrome://extensions',
    caption: 'install.demoStep3Caption',
  },
  {
    step: 3,
    code: '04',
    tabTitle: 'Guide · Vite',
    url: 'vitejs.dev/guide/',
    caption: 'install.demoStep4Caption',
  },
];

function CursorIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path
        d="M2.5 1.5L14.5 9.5L9.2 10.6L11.6 15.5L9.4 16.5L7 11.6L3.4 14.3L2.5 1.5Z"
        fill="#ffffff"
        stroke="#16130a"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PuzzleIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M9.5 1.5a1.5 1.5 0 0 1 1.4 2H13a1 1 0 0 1 1 1v2.1a1.5 1.5 0 1 0 0 2.8V12a1 1 0 0 1-1 1h-2.1a1.5 1.5 0 1 0-2.8 0H5a1 1 0 0 1-1-1V9.9a1.5 1.5 0 1 1 0-2.8V4.5a1 1 0 0 1 1-1h2.1a1.5 1.5 0 0 1 2.4-2Z" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M8 2.5v7.5m0 0-3-3m3 3 3-3M3 12.5h10" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PinIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <path d="M5.5 2.5h5l-.6 4 2.1 2v1H4v-1l2.1-2-.6-4ZM8 9.5v4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function InstallDemo({
  activeStep,
  paused,
  onSelectStep,
  onTogglePause,
  t,
}: InstallDemoProps) {
  const current = STEP_META[activeStep];

  return (
    <div className="install-demo" aria-label={t('install.demoLabel')}>
      <div className="demo-bar">
        <div className="demo-steps" role="tablist" aria-label={t('install.demoLabel')}>
          {STEP_META.map((item) => (
            <button
              key={item.code}
              type="button"
              role="tab"
              aria-selected={activeStep === item.step}
              className={`demo-step-btn${activeStep === item.step ? ' active' : ''}`}
              onClick={() => onSelectStep(item.step)}
            >
              {item.code}
            </button>
          ))}
        </div>
        <span className="demo-bar-label">{t('install.demoLabel')}</span>
        <button type="button" className="demo-pause-btn" onClick={onTogglePause}>
          {paused ? t('install.demoPlay') : t('install.demoPause')}
        </button>
      </div>

      <div className="demo-stage">
        <div className={`chrome-win chrome-step-${activeStep}`} key={`chrome-${activeStep}`}>
          {/* Authentic Chrome tab strip */}
          <div className="chrome-tabs">
            <div className="chrome-tab active">
              <span className="chrome-tab-ico" aria-hidden="true">
                {activeStep === 0 ? (
                  <LogoMark size={13} />
                ) : (
                  <PuzzleIcon />
                )}
              </span>
              <span className="chrome-tab-title">{current.tabTitle}</span>
              <span className="chrome-tab-close" aria-hidden="true">×</span>
            </div>
            <span className="chrome-tab-plus" aria-hidden="true">+</span>
            <div className="chrome-win-controls" aria-hidden="true">
              <span>—</span>
              <span>□</span>
              <span>×</span>
            </div>
          </div>

          {/* Authentic Chrome omnibox & toolbar */}
          <div className="chrome-toolbar">
            <div className="chrome-nav-btns" aria-hidden="true">
              <span>←</span>
              <span>→</span>
              <span>↻</span>
            </div>
            <div className={`chrome-omnibox${activeStep === 1 ? ' highlight' : ''}`}>
              <span className="chrome-omnibox-dot" aria-hidden="true" />
              <span className="chrome-omnibox-text">{current.url}</span>
            </div>
            <div className="chrome-tb-icons">
              <span
                className={`chrome-tb-btn${activeStep === 0 ? ' dl-pulse' : ''}`}
                aria-hidden="true"
                title="Downloads"
              >
                <DownloadIcon />
              </span>
              <span
                className={`chrome-tb-btn${activeStep === 3 ? ' puzzle-pulse' : ''}`}
                aria-hidden="true"
                title="Extensions"
              >
                <PuzzleIcon />
              </span>
              {activeStep === 3 && (
                <span className="chrome-tb-tabulk" aria-hidden="true">
                  <LogoMark size={15} />
                </span>
              )}
              <span className="chrome-tb-menu" aria-hidden="true">⋮</span>
            </div>
          </div>

          {/* Browser Viewport */}
          <div className="chrome-body">
            {activeStep === 0 && (
              <div className="cb-step-download">
                <div className="cb-gh-card">
                  <div className="cb-gh-head">
                    <span className="cb-gh-tag">v0.4.0</span>
                    <span className="cb-gh-meta">Latest release · Assets</span>
                  </div>
                  <div className="cb-gh-asset">
                    <span className="cb-asset-name">tabulk-v0.4.0.zip</span>
                    <span className="cb-asset-size">248 KB</span>
                  </div>
                  <div className="cb-gh-asset muted">
                    <span className="cb-asset-name">Source code (zip)</span>
                    <span className="cb-asset-size">—</span>
                  </div>
                  <div className="cb-cursor-step1" aria-hidden="true">
                    <CursorIcon />
                    <span className="chrome-click-ring" />
                  </div>
                </div>

                <div className="cb-dl-flyout" aria-hidden="true">
                  <DownloadIcon />
                  <div>
                    <div className="cb-dl-name">tabulk-v0.4.0.zip</div>
                    <div className="cb-dl-sub">248 KB · Done</div>
                  </div>
                </div>

                <div className="chrome-explorer explorer-step1">
                  <div className="explorer-head">
                    <span>{t('install.demoExplorerTitle')}</span>
                    <span className="explorer-dots" aria-hidden="true">×</span>
                  </div>
                  <div className="explorer-body">
                    <div className="explorer-row zip-row">
                      <span className="explorer-zip-ico" aria-hidden="true">ZIP</span>
                      <span className="explorer-name">tabulk-v0.4.0.zip</span>
                      <span className="explorer-ctx">{t('install.demoExtractAction')}</span>
                    </div>
                    <div className="explorer-row folder-row">
                      <span className="explorer-folder-ico" aria-hidden="true" />
                      <span className="explorer-name">tabulk-v0.4.0/</span>
                      <span className="explorer-manifest">manifest.json</span>
                    </div>
                    <p className="explorer-warn">{t('install.demoExtractWarn')}</p>
                  </div>
                </div>
              </div>
            )}

            {activeStep === 1 && (
              <div className="cb-step-devmode">
                <div className="chrome-ext-bar">
                  <div className="chrome-ext-left">
                    <span className="chrome-hamburger" aria-hidden="true">≡</span>
                    <span className="chrome-ext-title">Extensions</span>
                  </div>
                  <div className="chrome-ext-search" aria-hidden="true">
                    {t('install.demoSearchExt')}
                  </div>
                  <div className="chrome-dev-switch-wrap">
                    <span className="chrome-dev-label">{t('install.demoDevMode')}</span>
                    <span className="chrome-switch" aria-hidden="true">
                      <span className="chrome-switch-thumb" />
                    </span>
                    <div className="cb-cursor-step2" aria-hidden="true">
                      <CursorIcon />
                      <span className="chrome-click-ring" />
                    </div>
                  </div>
                </div>
                <div className="chrome-dev-toolbar">
                  <span className="chrome-dev-btn chrome-dev-btn-hi">
                    {t('install.demoLoadUnpacked')}
                  </span>
                  <span className="chrome-dev-btn">Pack extension</span>
                  <span className="chrome-dev-btn">Update</span>
                </div>
                <div className="chrome-ext-placeholder" aria-hidden="true">
                  <div className="chrome-ph-card" />
                  <div className="chrome-ph-card" />
                </div>
              </div>
            )}

            {activeStep === 2 && (
              <div className="cb-step-drop">
                <div className="chrome-ext-bar">
                  <div className="chrome-ext-left">
                    <span className="chrome-hamburger" aria-hidden="true">≡</span>
                    <span className="chrome-ext-title">Extensions</span>
                  </div>
                  <div className="chrome-ext-search" aria-hidden="true">
                    {t('install.demoSearchExt')}
                  </div>
                  <div className="chrome-dev-switch-wrap">
                    <span className="chrome-dev-label">{t('install.demoDevMode')}</span>
                    <span className="chrome-switch is-on" aria-hidden="true">
                      <span className="chrome-switch-thumb" />
                    </span>
                  </div>
                </div>
                <div className="chrome-dev-toolbar is-open">
                  <span className="chrome-dev-btn">{t('install.demoLoadUnpacked')}</span>
                  <span className="chrome-dev-btn">Pack extension</span>
                  <span className="chrome-dev-btn">Update</span>
                </div>

                <div className="chrome-ext-grid">
                  <div className="chrome-ext-card">
                    <div className="chrome-ext-card-top">
                      <LogoMark size={28} />
                      <div className="chrome-ext-card-meta">
                        <div className="chrome-ext-card-name">
                          Tabulk — Tab Session Manager <span className="chrome-ext-ver">0.4.0</span>
                        </div>
                        <div className="chrome-ext-card-desc">{t('install.demoInstalled')}</div>
                      </div>
                    </div>
                    <div className="chrome-ext-card-bottom">
                      <span className="chrome-ext-pill-btn">Details</span>
                      <span className="chrome-ext-pill-btn">Remove</span>
                      <span className="chrome-switch is-on card-sw" aria-hidden="true">
                        <span className="chrome-switch-thumb" />
                      </span>
                    </div>
                  </div>
                </div>

                <div className="chrome-drop-overlay" aria-hidden="true">
                  <div className="chrome-drop-box">{t('install.demoDropInstall')}</div>
                </div>

                <div className="chrome-explorer explorer-step3" aria-hidden="true">
                  <div className="explorer-head">
                    <span>{t('install.demoExplorerTitle')}</span>
                    <span className="explorer-dots">×</span>
                  </div>
                  <div className="explorer-body">
                    <div className="explorer-row folder-static">
                      <span className="explorer-folder-ico" />
                      <span className="explorer-name">tabulk-v0.4.0/</span>
                    </div>
                  </div>
                </div>

                <div className="cb-drag-folder" aria-hidden="true">
                  <span className="explorer-folder-ico" />
                  <span>tabulk-v0.4.0/</span>
                  <CursorIcon className="drag-cursor" />
                </div>
              </div>
            )}

            {activeStep === 3 && (
              <div className="cb-step-pin">
                <div className="chrome-page-skeleton" aria-hidden="true">
                  <div className="sk-kicker" />
                  <div className="sk-title" />
                  <div className="sk-line wide" />
                  <div className="sk-line" />
                  <div className="sk-line short" />
                </div>

                <div className="chrome-ext-menu" aria-hidden="true">
                  <div className="chrome-ext-menu-head">{t('install.demoExtMenuTitle')}</div>
                  <div className="chrome-ext-menu-row">
                    <LogoMark size={18} />
                    <span className="chrome-ext-menu-name">Tabulk</span>
                    <span className="chrome-pin-ico">
                      <PinIcon />
                    </span>
                  </div>
                </div>

                <div className="chrome-tabulk-popup" aria-hidden="true">
                  <div className="cp-head">
                    <span className="cp-brand">
                      <LogoMark size={14} />
                      <span>TABULK</span>
                    </span>
                    <span className="cp-chip">
                      <span className="cp-dot" />
                      live
                    </span>
                  </div>
                  <div className="cp-session">
                    <span className="cp-sub">{t('install.demoPopupReady')}</span>
                    <span className="cp-title">01 Research</span>
                  </div>
                  <div className="cp-actions">
                    <span className="cp-btn primary">{t('preview.actionSyncNow')}</span>
                    <span className="cp-btn">{t('preview.actionRestoreMissing')}</span>
                  </div>
                </div>

                <div className="cb-cursor-step4" aria-hidden="true">
                  <CursorIcon />
                  <span className="chrome-click-ring ring-a" />
                  <span className="chrome-click-ring ring-b" />
                  <span className="chrome-click-ring ring-c" />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="demo-caption-bar">
        <span className="demo-caption-index">[{current.code}]</span>
        <span className="demo-caption-text">{t(current.caption)}</span>
        <div
          key={`progress-${activeStep}-${paused}`}
          className={`demo-progress${paused ? ' paused' : ''}`}
          aria-hidden="true"
        />
      </div>
    </div>
  );
}

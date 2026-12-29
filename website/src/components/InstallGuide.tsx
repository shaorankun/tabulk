import { useEffect, useState } from 'react';
import type { MessageKey } from '../i18n/messages';
import { InstallDemo, type InstallStep } from './InstallDemo';
import { Reveal } from './Reveal';

const RELEASES_URL = 'https://github.com/shaorankun/tabulk/releases';
const README_URL = 'https://github.com/shaorankun/tabulk#getting-started';
const STEP_DURATION_MS = 4400;

const SELF_HOST_COMMANDS = [
  'git clone https://github.com/shaorankun/tabulk.git',
  'cd tabulk',
  'cp backend/.env.example backend/.env',
  'cp ai-service/.env.example ai-service/.env',
  'docker compose up --build',
].join('\n');

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function InstallGuide({ t }: { t: (key: MessageKey) => string }) {
  const [tab, setTab] = useState<'manual' | 'selfhost'>('manual');
  const [activeStep, setActiveStep] = useState<InstallStep>(0);
  const [paused, setPaused] = useState<boolean>(prefersReducedMotion);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (tab !== 'manual' || paused) return;
    const timer = window.setInterval(() => {
      setActiveStep((prev) => ((prev + 1) % 4) as InstallStep);
    }, STEP_DURATION_MS);
    return () => window.clearInterval(timer);
  }, [tab, paused]);

  const handleSelectStep = (step: InstallStep) => {
    setActiveStep(step);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(SELF_HOST_COMMANDS);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="section">
      <div className="section-label">
        <span>{t('install.sectionLabel')}</span>
        <span className="mono-hint">chrome://extensions · edge://extensions</span>
      </div>
      <div className="section-inner">
        <Reveal>
          <h2 className="section-heading">{t('install.heading')}</h2>
        </Reveal>

        <div className="install-tabs" role="tablist" aria-label={t('install.sectionLabel')}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'manual'}
            className={`install-tab${tab === 'manual' ? ' active' : ''}`}
            onClick={() => setTab('manual')}
          >
            {t('install.tabManual')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'selfhost'}
            className={`install-tab${tab === 'selfhost' ? ' active' : ''}`}
            onClick={() => setTab('selfhost')}
          >
            {t('install.tabSelfHost')}
          </button>
        </div>

        {tab === 'manual' ? (
          <>
            <Reveal>
              <InstallDemo
                activeStep={activeStep}
                paused={paused}
                onSelectStep={handleSelectStep}
                onTogglePause={() => setPaused((prev) => !prev)}
                t={t}
              />
            </Reveal>
            <Reveal delayMs={90}>
            <div className="step-grid">
              <div
                role="button"
                tabIndex={0}
                className={`step-card step-card-interactive${activeStep === 0 ? ' active' : ''}`}
                onClick={() => handleSelectStep(0)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleSelectStep(0);
                  }
                }}
              >
                <span className="step-num">01</span>
                <h3 className="step-title">{t('install.step1Title')}</h3>
                <p className="step-body">{t('install.step1Body')}</p>
                <a
                  href={RELEASES_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="step-link"
                  onClick={(e) => e.stopPropagation()}
                >
                  {t('install.step1Link')} ↗
                </a>
              </div>
              <div
                role="button"
                tabIndex={0}
                className={`step-card step-card-interactive${activeStep === 1 ? ' active' : ''}`}
                onClick={() => handleSelectStep(1)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleSelectStep(1);
                  }
                }}
              >
                <span className="step-num">02</span>
                <h3 className="step-title">{t('install.step2Title')}</h3>
                <p className="step-body">{t('install.step2Body')}</p>
              </div>
              <div
                role="button"
                tabIndex={0}
                className={`step-card step-card-interactive${activeStep === 2 ? ' active' : ''}`}
                onClick={() => handleSelectStep(2)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleSelectStep(2);
                  }
                }}
              >
                <span className="step-num">03</span>
                <h3 className="step-title">{t('install.step3Title')}</h3>
                <p className="step-body">{t('install.step3Body')}</p>
              </div>
              <div
                role="button"
                tabIndex={0}
                className={`step-card step-card-interactive${activeStep === 3 ? ' active' : ''}`}
                onClick={() => handleSelectStep(3)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleSelectStep(3);
                  }
                }}
              >
                <span className="step-num">04</span>
                <h3 className="step-title">{t('install.step4Title')}</h3>
                <p className="step-body">{t('install.step4Body')}</p>
              </div>
            </div>
            </Reveal>
            <Reveal delayMs={150}>
            <div className="note-box">
              <p className="note-title">{t('install.noteTitle')}</p>
              <p className="note-body">{t('install.noteBody')}</p>
            </div>
            </Reveal>
          </>
        ) : (
          <>
            <p className="selfhost-intro">{t('install.selfHostIntro')}</p>
            <div className="code-block">
              <div className="code-head">
                <span>bash</span>
                <button
                  type="button"
                  className="copy-btn"
                  aria-label={t('install.copyAria')}
                  onClick={() => void handleCopy()}
                >
                  {copied ? t('install.copied') : t('install.copy')}
                </button>
              </div>
              <pre>
                <code>{SELF_HOST_COMMANDS}</code>
              </pre>
            </div>
            <a
              href={README_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="step-link"
            >
              {t('install.readmeLink')} ↗
            </a>
          </>
        )}
      </div>
    </section>
  );
}

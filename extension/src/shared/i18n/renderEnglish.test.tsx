import { act, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { I18nProvider, useI18n } from './I18nProvider';
import { emitChange } from '../../test/mockStorage';
import { HelpPanel } from '../../manager/HelpPanel';
import { SettingsPanel } from '../../manager/SettingsPanel';
import { Modal } from '../../manager/Modal';
import { LoggedOut } from '../../manager/states/LoggedOut';
import { ErrorState } from '../../manager/states/ErrorState';
import { DEFAULT_SETTINGS } from '../storage';
import type { Settings } from '../types';

// Every codepoint Vietnamese needs, Latin-1 Supplement through Latin Extended Additional.
// Asserted against a whole surface's textContent, so one untranslated literal anywhere in the
// rendered text is enough to fail, not just the strings named below. Attribute values are not
// covered — textContent does not include aria-label or placeholder. The range also covers × and
// ÷, so English copy that legitimately uses them (a "1280 × 720" dimension, say) trips this too.
const VI_RE = /[\u00C0-\u1EF9]/;

async function renderInEnglish(ui: ReactElement) {
  await chrome.storage.sync.set({ settings: { ...DEFAULT_SETTINGS, lang: 'en' } });
  render(<I18nProvider>{ui}</I18nProvider>);
  await waitFor(() => expect(document.documentElement.lang).toBe('en'));
}

// Help and settings are only ever shown inside a Modal, and the Modal owns the title. These
// wrappers reproduce App's composition so the assertions below cover the surface a user
// actually sees, heading included — rendering the panel bare would pass while the real
// screen had no title at all.
function HelpInModal() {
  const { t } = useI18n();
  return (
    <Modal title={t('help.title')} onClose={() => {}}>
      <HelpPanel />
    </Modal>
  );
}

function SettingsInModal({ settings }: { settings: Settings }) {
  const { t } = useI18n();
  return (
    <Modal title={t('settings.title')} onClose={() => {}}>
      <SettingsPanel settings={settings} />
    </Modal>
  );
}

describe('English rendering', () => {
  beforeEach(async () => {
    await chrome.storage.sync.clear();
    // The provider writes document.documentElement.lang, and jsdom keeps that attribute across
    // tests in a file. Clearing it is what makes the wait inside renderInEnglish mean "this
    // render resolved English" instead of "an earlier test already left English there" — which
    // would let the assertions below run before this provider painted its children.
    document.documentElement.lang = '';
  });

  it('renders the help panel in English', async () => {
    await renderInEnglish(<HelpInModal />);
    expect(screen.getByRole('heading')).toHaveTextContent('Quick guide');
    expect(screen.getByText(/120-second grace period/)).toBeInTheDocument();
    expect(screen.getByText(/not deleted immediately/)).toBeInTheDocument();
    // The four headings that used to be hardcoded English: if any were still a literal, these
    // would carry no Vietnamese and the switch to vi below would leave them unchanged.
    expect(screen.getByText('Sync now')).toBeInTheDocument();
    expect(screen.getByText('Capture mode: Auto / Manual')).toBeInTheDocument();
    expect(screen.getByText('Restore style: Native / Flat')).toBeInTheDocument();
    expect(screen.getByText('Bind window ↔ session')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(VI_RE);
  });

  it('renders the settings panel in English', async () => {
    await renderInEnglish(
      <SettingsInModal settings={{ ...DEFAULT_SETTINGS, lang: 'en' }} />,
    );
    expect(screen.getByRole('heading')).toHaveTextContent('Settings');
    expect(screen.getByRole('combobox', { name: 'Language' })).toHaveValue('en');
    expect(screen.getByRole('combobox', { name: 'Theme' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(VI_RE);
  });

  it('renders the logged-out screen in English', async () => {
    await renderInEnglish(<LoggedOut />);
    expect(screen.getByText('Not signed in.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(VI_RE);
  });

  it('humanizes an error code in English', async () => {
    await renderInEnglish(<ErrorState code="not-authenticated" onRetry={() => {}} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Error: Not signed in');
    expect(document.body.textContent).not.toMatch(VI_RE);
  });

  it('switches a surface from English back to Vietnamese at runtime', async () => {
    await renderInEnglish(<HelpInModal />);
    expect(screen.getByRole('heading')).toHaveTextContent('Quick guide');
    await act(async () => {
      // The provider re-reads storage when notified rather than trusting the payload, and
      // emitChange only dispatches — it never writes. The store must already hold the new
      // language, exactly as ConfirmDialog.i18n.test.tsx does it.
      await chrome.storage.sync.set({ settings: { ...DEFAULT_SETTINGS, lang: 'vi' } });
      emitChange('sync', {
        settings: { oldValue: { lang: 'en' }, newValue: { lang: 'vi' } },
      });
    });
    await waitFor(() =>
      expect(screen.getByRole('heading')).toHaveTextContent('Hướng dẫn nhanh'),
    );
  });
});

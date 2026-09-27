import { render, screen, waitFor, act } from '@testing-library/react';
import { I18nProvider, useI18n } from './I18nProvider';
import { emitChange } from '../../test/mockStorage';
import { DEFAULT_SETTINGS } from '../storage';

function Probe() {
  const { lang, t } = useI18n();
  return (
    <div>
      <span data-testid="lang">{lang}</span>
      <span data-testid="label">{t('common.cancel')}</span>
      <span data-testid="plural">{t('group.splitDone', { count: 1 })}</span>
    </div>
  );
}

// Records every value t() ever produced, so a test can prove that no frame was
// ever painted in the wrong language.
const rendered: string[] = [];
function Recorder() {
  rendered.push(useI18n().t('common.cancel'));
  return null;
}

describe('I18nProvider', () => {
  beforeEach(async () => {
    rendered.length = 0;
    await chrome.storage.sync.clear();
  });

  it('holds children back until the language is known', async () => {
    render(
      <I18nProvider fallback={<span data-testid="boot">…</span>}>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByTestId('boot')).toBeInTheDocument();
    expect(screen.queryByTestId('label')).toBeNull();
    // Let the first settings read settle so its state update happens inside act.
    await act(async () => {
      await Promise.resolve();
    });
  });

  it('defaults to Vietnamese and renders Vietnamese copy', async () => {
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    expect(await screen.findByTestId('label')).toHaveTextContent('Hủy');
    expect(screen.getByTestId('lang')).toHaveTextContent('vi');
  });

  it('switches to English when storage says so', async () => {
    await chrome.storage.sync.set({ settings: { lang: 'en' } });
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('lang')).toHaveTextContent('en'));
    expect(screen.getByTestId('label')).toHaveTextContent('Cancel');
  });

  it('never paints a Vietnamese frame for an English user', async () => {
    await chrome.storage.sync.set({ settings: { lang: 'en' } });
    render(
      <I18nProvider>
        <Recorder />
      </I18nProvider>,
    );
    await waitFor(() => expect(rendered[rendered.length - 1]).toBe('Cancel'));
    expect(rendered).not.toContain('Hủy');
  });

  it('re-renders in the new language when settings change at runtime', async () => {
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    expect(await screen.findByTestId('label')).toHaveTextContent('Hủy');
    await act(async () => {
      // The provider re-reads storage when notified, so the store must already hold the
      // new value. emitChange only dispatches, it never writes.
      await chrome.storage.sync.set({ settings: { lang: 'en' } });
      emitChange('sync', { settings: { oldValue: { lang: 'vi' }, newValue: { lang: 'en' } } });
    });
    await waitFor(() => expect(screen.getByTestId('label')).toHaveTextContent('Cancel'));
  });

  it('leaves no Vietnamese text once English has resolved', async () => {
    await chrome.storage.sync.set({ settings: { lang: 'en' } });
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('lang')).toHaveTextContent('en'));
    expect(document.body.textContent).not.toMatch(/[À-ỹ]/);
  });

  it('keeps the document language in sync with the setting', async () => {
    await chrome.storage.sync.set({ settings: { lang: 'en' } });
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    await waitFor(() => expect(document.documentElement.lang).toBe('en'));
  });

  it('opens the gate in the default language when the settings read fails', async () => {
    (chrome.storage.sync.get as jest.Mock).mockRejectedValueOnce(new Error('storage unavailable'));
    render(
      <I18nProvider fallback={<span data-testid="boot">…</span>}>
        <Probe />
      </I18nProvider>,
    );
    // A rejected read must not pin the fallback on screen: the children have to paint, in
    // whichever catalog the defaults name, or the whole UI hangs with no way out.
    expect(await screen.findByTestId('label')).toHaveTextContent('Hủy');
    expect(screen.getByTestId('lang')).toHaveTextContent(DEFAULT_SETTINGS.lang);
    expect(screen.queryByTestId('boot')).toBeNull();
  });
});

describe('useI18n without a provider', () => {
  it('returns a working Vietnamese translator', () => {
    render(<Probe />);
    expect(screen.getByTestId('lang')).toHaveTextContent('vi');
    expect(screen.getByTestId('label')).toHaveTextContent('Hủy');
  });
});

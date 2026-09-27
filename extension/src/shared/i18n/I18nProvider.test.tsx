import { render, screen, waitFor, act } from '@testing-library/react';
import { I18nProvider, useI18n } from './I18nProvider';
import { emitChange } from '../../test/mockStorage';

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

describe('I18nProvider', () => {
  beforeEach(async () => {
    await chrome.storage.sync.clear();
  });

  it('defaults to Vietnamese and renders Vietnamese copy', () => {
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByTestId('lang')).toHaveTextContent('vi');
    expect(screen.getByTestId('label')).toHaveTextContent('Hủy');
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

  it('re-renders in the new language when settings change at runtime', async () => {
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByTestId('label')).toHaveTextContent('Hủy');
    act(() => {
      emitChange('sync', { settings: { oldValue: {}, newValue: { lang: 'en' } } });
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
});

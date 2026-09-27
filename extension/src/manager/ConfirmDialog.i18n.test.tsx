import { act, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider, useI18n } from '../shared/i18n/I18nProvider';
import { ConfirmDialog } from './ConfirmDialog';
import { emitChange } from '../test/mockStorage';

// ConfirmSpec carries plain strings, so the parent is what translates them — the same path
// App.tsx takes when it opens this dialog. Reproducing that here is the point: a dialog
// that is already on screen has to follow the language, not keep the strings it was built
// with.
function Harness() {
  const { t } = useI18n();
  return (
    <ConfirmDialog
      spec={{
        title: t('manager.deleteSessionConfirmTitle'),
        message: t('manager.deleteSessionConfirmGeneric'),
        onConfirm: () => {},
      }}
      onCancel={() => {}}
    />
  );
}

describe('ConfirmDialog language switching', () => {
  beforeEach(async () => {
    await chrome.storage.sync.clear();
  });

  it('re-renders an open dialog in the new language', async () => {
    await chrome.storage.sync.set({ settings: { lang: 'vi' } });
    render(
      <I18nProvider>
        <Harness />
      </I18nProvider>,
    );
    expect(await screen.findByRole('heading')).toHaveTextContent('Xóa session?');
    expect(screen.getByRole('button', { name: 'Hủy' })).toBeInTheDocument();

    await act(async () => {
      // The provider re-reads storage when notified, so the store must already hold the
      // new value: emitChange only dispatches, it never writes.
      await chrome.storage.sync.set({ settings: { lang: 'en' } });
      emitChange('sync', {
        settings: { oldValue: { lang: 'vi' }, newValue: { lang: 'en' } },
      });
    });

    await waitFor(() =>
      expect(screen.getByRole('heading')).toHaveTextContent('Delete session?'),
    );
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hủy' })).not.toBeInTheDocument();
  });
});

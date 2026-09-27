import { act, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider, useI18n } from '../shared/i18n/I18nProvider';
import { ConfirmDialog } from './ConfirmDialog';
import { emitChange } from '../test/mockStorage';

// Unit test for one property of ConfirmDialog: it renders whatever strings the spec holds, so
// a parent that derives the spec during render gets labels that follow the language. It says
// nothing about whether the product does that — App.test.tsx covers the real wiring, since a
// parent could just as easily build the spec once in a click handler and freeze it.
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
      // The provider re-reads storage, so the store must already hold the new value. The set
      // is what both writes it and notifies: mockStorage's set dispatches to the same
      // listener set, so the emitChange below is a redundant second dispatch, not the trigger.
      // Do not drop the set on the assumption that emitChange covers it.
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

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { EmptyState } from './EmptyState';
import { translate } from '../../shared/i18n/translate';
import { chrome } from 'jest-chrome';

beforeEach(() => {
  (chrome.runtime.sendMessage as jest.Mock).mockClear();
  document.body.querySelectorAll('[data-toast-root]').forEach((el) => el.remove());
});

test('a created session is handed back to the caller', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
    (_m: unknown, cb?: (r: unknown) => void) => {
      cb?.({ ok: true, data: { id: 's1' } });
      return true;
    },
  );
  const onCreated = jest.fn();
  render(<EmptyState onCreated={onCreated} />);
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'state.emptyAction') }));
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith('s1'));
});

test('a refused creation says why instead of doing nothing', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
    (_m: unknown, cb?: (r: unknown) => void) => {
      cb?.({ ok: false });
      return true;
    },
  );
  const onCreated = jest.fn();
  render(<EmptyState onCreated={onCreated} />);
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'state.emptyAction') }));
  await waitFor(() =>
    expect(document.querySelector('.toast')?.textContent).toBe(
      translate('vi', 'error.createFailed'),
    ),
  );
  expect(onCreated).not.toHaveBeenCalled();
});

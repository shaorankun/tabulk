import { render, screen, fireEvent } from '@testing-library/react';
import { LoadDialog } from './LoadDialog';
import { translate } from '../shared/i18n/translate';
import type { LoadPreview } from '../shared/protocol';

const preview: LoadPreview = {
  targetName: 'Work',
  close: 2,
  open: 1,
  strays: 1,
  targetEmpty: false,
  alreadyLoaded: false,
};

function show(overrides: Partial<LoadPreview> = {}, handlers: Partial<{
  onConfirm: (strays: 'new' | 'merge' | 'discard') => void;
  onCancel: () => void;
  onShowWindow: () => void;
}> = {}) {
  const onConfirm = jest.fn();
  const onCancel = jest.fn();
  const onShowWindow = jest.fn();
  render(
    <LoadDialog
      preview={{ ...preview, ...overrides }}
      onConfirm={handlers.onConfirm ?? onConfirm}
      onCancel={handlers.onCancel ?? onCancel}
      onShowWindow={handlers.onShowWindow ?? onShowWindow}
    />,
  );
  return { onConfirm, onCancel, onShowWindow };
}

test('shows the counts and defaults strays to a new session', () => {
  const { onConfirm } = show();
  expect(screen.getByText(translate('vi', 'load.countClose', { count: 2 }))).toBeInTheDocument();
  expect(screen.getByText(translate('vi', 'load.countOpen', { count: 1 }))).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'load.confirm') }));
  expect(onConfirm).toHaveBeenCalledWith('new');
});

test('an empty target session defaults strays to merge', () => {
  const { onConfirm } = show({ targetEmpty: true });
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'load.confirm') }));
  expect(onConfirm).toHaveBeenCalledWith('merge');
});

test('the chosen stray option is the one confirmed', () => {
  const { onConfirm } = show();
  fireEvent.click(screen.getByLabelText(translate('vi', 'load.straysDiscard')));
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'load.confirm') }));
  expect(onConfirm).toHaveBeenCalledWith('discard');
});

test('offers to show the other window instead of loading twice', () => {
  const { onShowWindow } = show({ loadedInWindowId: 7 });
  expect(screen.queryByRole('button', { name: translate('vi', 'load.confirm') })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'load.showWindow') }));
  expect(onShowWindow).toHaveBeenCalled();
});

test('a window that already matches the session still binds it (W3)', () => {
  const { onConfirm } = show({ close: 0, open: 0, strays: 0 });
  expect(screen.getByText(translate('vi', 'load.nothing'))).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'load.confirm') }));
  expect(onConfirm).toHaveBeenCalledWith('discard');
});

test('Cancel calls onCancel and sends nothing', () => {
  const { onCancel } = show();
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'common.cancel') }));
  expect(onCancel).toHaveBeenCalled();
});

import { render, screen, fireEvent } from '@testing-library/react';
import { CommandPalette } from './CommandPalette';
import type { Command } from './commands';

// The component reads its copy through `t`, and the real provider returns Vietnamese - so a test
// asserting `'palette.empty'` would never see the key. Return the key, the same convention the
// pure-function tests use. Only `t` is used by this component and by `Modal`.
jest.mock('../shared/i18n/I18nProvider', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

const cmds: Command[] = [
  { id: 'action:settings', label: 'Cai dat', run: jest.fn() },
  { id: 'action:help', label: 'Huong dan', run: jest.fn() },
  { id: 'action:delete-session', label: 'Xoa phien', destructive: true, run: jest.fn() },
];

const setup = (over: Partial<{ onRun: jest.Mock }> = {}) => {
  const onRun = over.onRun ?? jest.fn();
  render(<CommandPalette commands={cmds} onClose={jest.fn()} onRun={onRun} />);
  return { onRun, input: screen.getByRole('combobox') };
};

test('the list is a listbox of options and the input drives it', () => {
  const { input } = setup();
  const list = screen.getByRole('listbox');
  expect(list).toBeInTheDocument();
  // 2 of 3: the destructive one is hidden until the user types.
  expect(screen.getAllByRole('option')).toHaveLength(2);
  expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
  expect(input).toHaveAttribute('aria-expanded', 'true');
});

test('a query filters, and the highlight resets to the first row', () => {
  const { input } = setup();
  // Move down once, so the highlight is on row 1. Two downs would wrap back to row 0 and the pin
  // would be vacuous: deleting the reset effect would still leave row 0 selected.
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  fireEvent.change(input, { target: { value: 'huong' } });
  const options = screen.getAllByRole('option');
  expect(options).toHaveLength(1);
  expect(options[0]).toHaveAttribute('aria-selected', 'true');
});

test('Up and Down wrap around, and Enter reports the highlighted row', () => {
  const { input, onRun } = setup();
  // Two visible rows. Up from the first wraps to the last.
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onRun).toHaveBeenCalledWith(expect.objectContaining({ id: 'action:help' }));
  onRun.mockClear();
  // Down from the last wraps back to the first. (From index 1 with two rows, one Down is index 0;
  // two Downs would land on `help` again and the assertion below would be wrong.)
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onRun).toHaveBeenCalledWith(expect.objectContaining({ id: 'action:settings' }));
});

test('Enter on an empty list does nothing instead of running the first command', () => {
  const { input, onRun } = setup();
  fireEvent.change(input, { target: { value: 'zzzz' } });
  expect(screen.getByText('palette.empty')).toBeInTheDocument();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onRun).not.toHaveBeenCalled();
});

test('a click runs the row, and the input keeps focus', () => {
  const { input, onRun } = setup();
  fireEvent.mouseDown(screen.getAllByRole('option')[1]);
  expect(onRun).toHaveBeenCalledWith(expect.objectContaining({ id: 'action:help' }));
  // mousedown is handled with preventDefault so the input does not blur before the click ends.
  expect(input).toHaveFocus();
});

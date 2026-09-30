import { render, screen, fireEvent } from '@testing-library/react';
import { ConfirmDialog } from './ConfirmDialog';

const spec = {
  title: 'Xóa session?',
  message: 'Không thể hoàn tác.',
  confirmLabel: 'Xóa',
  onConfirm: jest.fn(),
};

beforeEach(() => jest.clearAllMocks());

test('renders the dialog with title + message + 2 buttons', () => {
  render(<ConfirmDialog spec={spec} onCancel={jest.fn()} />);
  expect(screen.getByRole('dialog')).toHaveTextContent('Xóa session?');
  expect(screen.getByRole('dialog')).toHaveTextContent('Không thể hoàn tác.');
  expect(screen.getByRole('button', { name: 'Xóa' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /hủy|cancel/i })).toBeInTheDocument();
});

test('clicking Confirm → onConfirm then closes ITSELF (onCancel)', () => {
  const onCancel = jest.fn();
  render(<ConfirmDialog spec={spec} onCancel={onCancel} />);
  fireEvent.click(screen.getByRole('button', { name: 'Xóa' }));
  expect(spec.onConfirm).toHaveBeenCalledTimes(1);
  expect(onCancel).toHaveBeenCalledTimes(1);
});

test('clicking Cancel → onCancel, NOT onConfirm', () => {
  render(<ConfirmDialog spec={spec} onCancel={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /hủy|cancel/i }));
  expect(spec.onConfirm).not.toHaveBeenCalled();
});

test('Escape → onCancel', () => {
  const onCancel = jest.fn();
  render(<ConfirmDialog spec={spec} onCancel={onCancel} />);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onCancel).toHaveBeenCalled();
});

test('uses the narrow panel, not the roomy default', () => {
  // Guards the design decision, not the pixels: jsdom has no layout, so all this can pin is
  // that this dialog opts out of the wide default its siblings inherit.
  render(<ConfirmDialog spec={spec} onCancel={jest.fn()} />);
  expect(screen.getByRole('dialog').className).toBe('modal modal--narrow');
});

test('clicking the overlay → onCancel', () => {
  const onCancel = jest.fn();
  render(<ConfirmDialog spec={spec} onCancel={onCancel} />);
  // The backdrop now belongs to the shared Modal primitive, not to this component.
  fireEvent.click(document.querySelector('.modal-overlay')!);
  expect(onCancel).toHaveBeenCalled();
});

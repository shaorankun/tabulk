import { render, screen, fireEvent } from '@testing-library/react';
import { ConfirmDialog } from './ConfirmDialog';

const spec = {
  title: 'Xóa session?',
  message: 'Không thể hoàn tác.',
  confirmLabel: 'Xóa',
  onConfirm: jest.fn(),
};

beforeEach(() => jest.clearAllMocks());

test('render dialog với title + message + 2 nút', () => {
  render(<ConfirmDialog spec={spec} onCancel={jest.fn()} />);
  expect(screen.getByRole('dialog')).toHaveTextContent('Xóa session?');
  expect(screen.getByRole('dialog')).toHaveTextContent('Không thể hoàn tác.');
  expect(screen.getByRole('button', { name: 'Xóa' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /hủy|cancel/i })).toBeInTheDocument();
});

test('click Confirm → onConfirm rồi TỰ ĐÓNG (onCancel)', () => {
  const onCancel = jest.fn();
  render(<ConfirmDialog spec={spec} onCancel={onCancel} />);
  fireEvent.click(screen.getByRole('button', { name: 'Xóa' }));
  expect(spec.onConfirm).toHaveBeenCalledTimes(1);
  expect(onCancel).toHaveBeenCalledTimes(1);
});

test('click Cancel → onCancel, KHÔNG onConfirm', () => {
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

test('click overlay ngoài → onCancel', () => {
  const onCancel = jest.fn();
  render(<ConfirmDialog spec={spec} onCancel={onCancel} />);
  fireEvent.click(document.querySelector('.dialog-overlay')!);
  expect(onCancel).toHaveBeenCalled();
});

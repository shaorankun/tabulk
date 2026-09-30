import { render, screen, fireEvent } from '@testing-library/react';
import { Modal } from './Modal';

test('renders the title and the children inside a modal dialog', () => {
  render(
    <Modal title="Cài đặt" onClose={jest.fn()}>
      <p>nội dung</p>
    </Modal>,
  );
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  expect(dialog).toHaveTextContent('Cài đặt');
  expect(dialog).toHaveTextContent('nội dung');
});

test('the dialog is labelled by its own title element, not a duplicated aria-label', () => {
  render(
    <Modal title="Cài đặt" onClose={jest.fn()}>
      <p>nội dung</p>
    </Modal>,
  );
  const dialog = screen.getByRole('dialog');
  const id = dialog.getAttribute('aria-labelledby');
  expect(id).toBeTruthy();
  expect(document.getElementById(id!)).toHaveTextContent('Cài đặt');
});

test('the close button calls onClose', () => {
  const onClose = jest.fn();
  render(
    <Modal title="Cài đặt" onClose={onClose}>
      <p>nội dung</p>
    </Modal>,
  );
  fireEvent.click(screen.getByRole('button', { name: /đóng|close/i }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('Escape calls onClose', () => {
  const onClose = jest.fn();
  render(
    <Modal title="Cài đặt" onClose={onClose}>
      <p>nội dung</p>
    </Modal>,
  );
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('clicking the backdrop calls onClose', () => {
  const onClose = jest.fn();
  render(
    <Modal title="Cài đặt" onClose={onClose}>
      <p>nội dung</p>
    </Modal>,
  );
  fireEvent.click(document.querySelector('.modal-overlay')!);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('clicking inside the panel does NOT close it', () => {
  const onClose = jest.fn();
  render(
    <Modal title="Cài đặt" onClose={onClose}>
      <p>nội dung</p>
    </Modal>,
  );
  fireEvent.click(screen.getByRole('dialog'));
  expect(onClose).not.toHaveBeenCalled();
});

test('focus moves into the dialog on open and returns to the opener on close', () => {
  const opener = document.createElement('button');
  opener.textContent = 'mở';
  document.body.appendChild(opener);
  opener.focus();
  expect(document.activeElement).toBe(opener);

  const { unmount } = render(
    <Modal title="Cài đặt" onClose={jest.fn()}>
      <input aria-label="ô nhập" />
    </Modal>,
  );
  // Focus must leave the trigger, or the background stays reachable and screen readers
  // keep announcing the page behind the dialog.
  expect(document.activeElement).not.toBe(opener);
  expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);

  unmount();
  expect(document.activeElement).toBe(opener);
  document.body.removeChild(opener);
});

test('the panel is wide by default and only opt-in narrow', () => {
  // Settings and Help have a row of controls and a wall of prose, so the default has to be
  // the roomy one. A confirmation is one sentence, and inheriting 600px would render a 141px
  // tall empty band around it - the "everything is the same big card" look.
  const { rerender } = render(
    <Modal title="Cài đặt" onClose={jest.fn()}>
      <p>nội dung</p>
    </Modal>,
  );
  expect(screen.getByRole('dialog').className).toBe('modal');

  rerender(
    <Modal title="Xóa session?" onClose={jest.fn()} size="narrow">
      <p>nội dung</p>
    </Modal>,
  );
  expect(screen.getByRole('dialog').className).toBe('modal modal--narrow');
});

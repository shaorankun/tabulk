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

test('closing does not steal the focus a child moved on purpose', () => {
  // The opener must be a real focusable element and must hold focus before the modal mounts.
  // Otherwise `previous` is `<body>`, jsdom ignores `body.focus()`, and the unfixed cleanup
  // passes this test too - a pin that cannot fail. Verified: with the unconditional restore,
  // `opener.focus()` runs and steals focus, so the final assertion goes red.
  const opener = document.createElement('button');
  document.body.appendChild(opener);
  opener.focus();
  const { rerender } = render(
    <Modal title="x" onClose={jest.fn()}>
      <button type="button">go</button>
    </Modal>,
  );
  // A command inside the panel moves focus to a different element, then the panel unmounts.
  const outside = document.createElement('button');
  document.body.appendChild(outside);
  outside.focus();
  expect(outside).toHaveFocus();
  rerender(<div />);
  expect(outside).toHaveFocus();
  document.body.removeChild(opener);
  document.body.removeChild(outside);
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

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { chrome } from 'jest-chrome';
import { translate } from '../shared/i18n/translate';
import { AuthForm } from './AuthForm';

beforeEach(() => {
  (chrome.runtime.sendMessage as jest.Mock).mockReset();
  (chrome.runtime.sendMessage as jest.Mock).mockResolvedValue({ ok: true });
});

test('submitting dispatches AUTH_LOGIN with email and password', async () => {
  render(<AuthForm />);
  fireEvent.change(screen.getByLabelText(translate('vi', 'auth.email')), {
    target: { value: 'dev@tabulk.app' },
  });
  fireEvent.change(screen.getByLabelText(translate('vi', 'auth.password')), {
    target: { value: 'secret123' },
  });
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'auth.login') }));
  await waitFor(() =>
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'AUTH_LOGIN',
      email: 'dev@tabulk.app',
      password: 'secret123',
    }),
  );
});

test('clicking register dispatches AUTH_REGISTER with email and password', async () => {
  render(<AuthForm />);
  fireEvent.change(screen.getByLabelText(translate('vi', 'auth.email')), {
    target: { value: 'new@tabulk.app' },
  });
  fireEvent.change(screen.getByLabelText(translate('vi', 'auth.password')), {
    target: { value: 'secret123' },
  });
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'auth.register') }));
  await waitFor(() =>
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'AUTH_REGISTER',
      email: 'new@tabulk.app',
      password: 'secret123',
    }),
  );
});

test('displays error text when login fails', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockResolvedValueOnce({
    ok: false,
    error: 'Invalid credentials',
  });
  render(<AuthForm />);
  fireEvent.change(screen.getByLabelText(translate('vi', 'auth.email')), {
    target: { value: 'dev@tabulk.app' },
  });
  fireEvent.change(screen.getByLabelText(translate('vi', 'auth.password')), {
    target: { value: 'bad-pass' },
  });
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'auth.login') }));
  expect(await screen.findByText('Invalid credentials')).toHaveClass('auth-error');
});

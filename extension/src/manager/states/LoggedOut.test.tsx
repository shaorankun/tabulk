import { render, screen } from '@testing-library/react';
import { LoggedOut } from './LoggedOut';
import { translate } from '../../shared/i18n/translate';

test('sign-in link points to ../popup/index.html', () => {
  render(<LoggedOut />);
  const link = screen.getByRole('link', { name: translate('vi', 'auth.login') });
  expect(link).toHaveAttribute('href', '../popup/index.html');
});

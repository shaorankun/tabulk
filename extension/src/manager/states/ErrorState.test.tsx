import { fireEvent, render, screen } from '@testing-library/react';
import { translate } from '../../shared/i18n/translate';
import { ErrorState } from './ErrorState';

// No I18nProvider above it, so these run against the provider's default context, which is the
// Vietnamese translator — the same isolation the other component tests use.
// Expectations are built from the catalog instead of being pasted in, so the assertions pin the
// wiring (code -> catalog key -> sentence behind the prefix) and not a copy of the catalog.
const viText = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
  translate('vi', key, params);
const errorLine = (message: string) => viText('state.errorPrefix', { message });

test('a known code renders the human sentence behind the error prefix', () => {
  render(<ErrorState code="not-authenticated" onRetry={() => {}} />);
  expect(
    screen.getByText(errorLine(viText('error.notAuthenticated'))),
  ).toBeInTheDocument();
});

test('a code the catalog has no entry for falls back to showing the code itself', () => {
  render(<ErrorState code="some-future-code" onRetry={() => {}} />);
  expect(screen.getByText(errorLine('some-future-code'))).toBeInTheDocument();
});

test("a thrown Error's message is not a code, so it passes through raw", () => {
  // The background's catch-all returns e.message verbatim, which is prose, not a code. Routing
  // it through errorMessage must not swallow it.
  render(<ErrorState code="Failed to fetch" onRetry={() => {}} />);
  expect(screen.getByText(errorLine('Failed to fetch'))).toBeInTheDocument();
});

test('a code that names an Object.prototype member renders, rather than leaking a function', () => {
  // End-to-end version of the prototype-chain hole: a backend 500 whose body is
  // {"message":"constructor"} reaches here as a code, and the catalog lookup must miss it so
  // the page shows the code back instead of the inherited function.
  render(<ErrorState code="constructor" onRetry={() => {}} />);
  const line = screen.getByText(errorLine('constructor'));
  expect(line).toBeInTheDocument();
  expect(line.textContent).not.toMatch(/native code|object Object/);
});

test('the retry button still calls back', () => {
  const onRetry = jest.fn();
  render(<ErrorState code="session-load-failed" onRetry={onRetry} />);
  fireEvent.click(screen.getByRole('button', { name: viText('common.retry') }));
  expect(onRetry).toHaveBeenCalledTimes(1);
});

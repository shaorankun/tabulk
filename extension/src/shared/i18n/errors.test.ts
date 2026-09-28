import { errorKeyFor, errorMessage } from './errors';
import { translate } from './translate';

const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
  translate('en', key, params);

describe('errorMessage', () => {
  it.each([
    ['not-authenticated', 'Not signed in'],
    ['no-session-binding', 'This window is not bound to a session'],
    ['session-expired', 'Your session expired, please sign in again'],
    ['queued-offline', 'Offline — changes are queued and will sync later'],
    ['session-load-failed', 'Could not load the session'],
    ['search-failed', 'Search failed'],
    ['split-failed', 'Split failed'],
    ['unknown message', 'Something went wrong'],
  ])('maps %s to a sentence', (code, expected) => {
    expect(errorMessage(code, t)).toBe(expected);
  });

  it('falls back to the raw code when there is no mapping', () => {
    expect(errorMessage('some-future-code', t)).toBe('some-future-code');
  });

  it('returns undefined from errorKeyFor for an unmapped code', () => {
    expect(errorKeyFor('some-future-code')).toBeUndefined();
  });

  it('follows the language the translator is bound to', () => {
    const vi = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
      translate('vi', key, params);
    expect(errorMessage('not-authenticated', vi)).toBe(
      translate('vi', 'error.notAuthenticated'),
    );
  });
});

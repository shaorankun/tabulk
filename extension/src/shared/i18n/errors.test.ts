import { errorKeyFor, errorMessage } from './errors';
import { translate } from './translate';

const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
  translate('en', key, params);

describe('errorMessage', () => {
  it.each([
    ['not-authenticated', 'Not signed in'],
    ['no-session-binding', 'This window is not bound to a session - load one first.'],
    ['session-expired', 'Your session expired, please sign in again'],
    ['queued-offline', 'Offline — changes are queued and will sync later'],
    ['session-load-failed', 'Could not load the session'],
    ['undo-failed', 'Could not undo that operation'],
    ['search-failed', 'Search failed'],
    ['split-failed', 'Split failed'],
    ['invalid-api-url', 'API URL must use HTTPS (or http://localhost for local dev)'],
    ['unknown message', 'Something went wrong'],
    ['background-unavailable', 'The extension background did not answer - reload the page and try again.'],
  ])('maps %s to a sentence', (code, expected) => {
    expect(errorMessage(code, t)).toBe(expected);
  });

  it('falls back to the raw code when there is no mapping', () => {
    expect(errorMessage('some-future-code', t)).toBe('some-future-code');
  });

  // A plain object literal inherits from Object.prototype, so a code that happens to name one of
  // its members used to look up successfully and hand a function (or Object.prototype itself)
  // back to the translator, which returned it verbatim — breaking the declared `string` return.
  // The codes are backend-controlled: apiClient builds a thrown Error's message from the
  // response body's `message` field, handlers.ts:450 forwards it as `res.error`, and App.tsx:65
  // hands it straight to ErrorState.
  it.each(['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__'])(
    'returns the raw code for %s, an inherited Object.prototype member',
    (code) => {
      expect(errorMessage(code, t)).toBe(code);
    },
  );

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

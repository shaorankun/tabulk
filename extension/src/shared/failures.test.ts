import { reportCrash, reportFailure } from './failures';
import { translate } from './i18n/translate';
import type { MessageKey } from './i18n/messages';

const t = (key: MessageKey, params?: Record<string, string | number>) =>
  translate('en', key, params);
const last = () => document.querySelector('.toast') as HTMLElement | null;

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('reportFailure', () => {
  test('shows the background sentence behind a code, not the generic fallback', () => {
    reportFailure({ ok: false, error: 'session-not-loaded' }, 'popup.syncFailed', t);
    expect(last()?.textContent).toBe('Load the session into a window first.');
    expect(last()?.className).toContain('toast--error');
  });

  test('falls back to the caller wording when the response carries no code', () => {
    reportFailure({ ok: false }, 'popup.restoreFailed', t);
    expect(last()?.textContent).toBe('Could not restore the tabs');
  });

  test('treats an unanswered send as a dead background, not as a failed action', () => {
    reportFailure(undefined, 'popup.syncFailed', t);
    expect(last()?.textContent).toBe(
      'The extension background did not answer - reload the page and try again.',
    );
  });

  test('shows the offline queue as information, not as an error', () => {
    reportFailure({ ok: false, error: 'queued-offline' }, 'popup.syncFailed', t);
    expect(last()?.className).toContain('toast--info');
  });

  test('stays silent on success', () => {
    reportFailure({ ok: true }, 'popup.syncFailed', t);
    expect(last()).toBeNull();
  });
});

describe('reportCrash', () => {
  test('names the dead background instead of the rejected promise prose', () => {
    reportCrash(t);
    expect(last()?.textContent).toBe(
      'The extension background did not answer - reload the page and try again.',
    );
    expect(last()?.className).toContain('toast--error');
  });
});

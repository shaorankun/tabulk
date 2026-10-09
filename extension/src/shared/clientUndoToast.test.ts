import { showClientUndoToast } from './clientUndoToast';
import { translate } from './i18n/translate';
import { errorMessage } from './i18n/errors';

const t = (key: any, params?: any) => translate('en', key, params);

describe('showClientUndoToast', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });
  afterEach(() => jest.useRealTimers());

  it('shows an Undo action that runs the send', () => {
    const sendUndo = jest.fn().mockResolvedValue({ ok: true });
    showClientUndoToast('Closed', sendUndo, t);
    const btn = document.querySelector('.toast button') as HTMLButtonElement;
    expect(btn.textContent).toBe(translate('en', 'history.undo'));
    btn.click();
    expect(sendUndo).toHaveBeenCalledTimes(1);
  });

  it('keeps the action toast for the full 5000ms', () => {
    jest.useFakeTimers();
    showClientUndoToast('Closed', jest.fn().mockResolvedValue({ ok: true }), t);
    const el = document.querySelector('.toast') as HTMLElement;
    jest.advanceTimersByTime(4999);
    expect(document.querySelector('.toast')).toBe(el);
    jest.advanceTimersByTime(1);
    expect(document.querySelector('.toast')).toBeNull();
  });

  it('shows error.undoFailed when the undo is refused (Review Focus 3)', async () => {
    showClientUndoToast('Closed', jest.fn().mockResolvedValue({ ok: false, error: 'undo-failed' }), t);
    (document.querySelector('.toast button') as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const err = document.querySelector('.toast--error') as HTMLElement;
    expect(err.textContent).toBe(errorMessage('undo-failed', t));
  });

  it('surfaces a rejected send with no unhandled rejection (Review Focus 5)', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      showClientUndoToast('Closed', jest.fn().mockRejectedValueOnce(new Error('window gone')), t);
      (document.querySelector('.toast button') as HTMLButtonElement).click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const err = document.querySelector('.toast--error') as HTMLElement;
      expect(err.textContent).toBe(errorMessage('window gone', t));
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

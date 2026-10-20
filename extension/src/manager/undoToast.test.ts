jest.mock('./service', () => ({ send: jest.fn() }));
import { send } from './service';
import { showUndoToast } from './undoToast';
import { translate } from '../shared/i18n/translate';
import { errorMessage } from '../shared/i18n/errors';

const t = (key: any, params?: any) => translate('en', key, params);

describe('showUndoToast', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    (send as jest.Mock).mockReset();
  });
  afterEach(() => jest.useRealTimers());

  it('shows a plain toast when there is no operationId', () => {
    showUndoToast('Tab removed', undefined, t);
    const el = document.querySelector('.toast') as HTMLElement;
    expect(el.textContent).toBe('Tab removed');
    expect(el.className).toContain('toast--success');
    expect(el.querySelector('button')).toBeFalsy();
  });

  it('shows an Undo action that sends OPERATION_UNDO on click', () => {
    (send as jest.Mock).mockResolvedValue({ ok: true });
    showUndoToast('Tab removed', 'op1', t);
    const btn = document.querySelector('.toast button') as HTMLButtonElement;
    expect(btn.textContent).toBe(translate('en', 'history.undo'));
    btn.click();
    expect(send).toHaveBeenCalledWith({ type: 'OPERATION_UNDO', id: 'op1' });
  });

  it('keeps the action toast for the full 5000ms', () => {
    jest.useFakeTimers();
    (send as jest.Mock).mockResolvedValue({ ok: true });
    showUndoToast('Tab removed', 'op1', t);
    const el = document.querySelector('.toast') as HTMLElement;
    jest.advanceTimersByTime(4999);
    expect(document.querySelector('.toast')).toBe(el);
    jest.advanceTimersByTime(1);
    expect(document.querySelector('.toast')).toBeNull();
  });

  it('runs the onUndone callback only after a successful undo (W18 reopens the closed tab)', async () => {
    const onUndone = jest.fn();
    (send as jest.Mock).mockResolvedValue({ ok: false, error: 'already undone' });
    showUndoToast('Tab removed', 'op1', t, onUndone);
    (document.querySelector('.toast button') as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onUndone).not.toHaveBeenCalled();
    document.body.innerHTML = '';
    (send as jest.Mock).mockResolvedValue({ ok: true });
    showUndoToast('Tab removed', 'op2', t, onUndone);
    (document.querySelector('.toast button') as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onUndone).toHaveBeenCalledTimes(1);
  });

  it('shows an error toast when the undo is refused', async () => {
    (send as jest.Mock).mockResolvedValue({ ok: false, error: 'already undone' });
    showUndoToast('Tab removed', 'op1', t);
    const btn = document.querySelector('.toast button') as HTMLButtonElement;
    btn.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const err = document.querySelector('.toast--error') as HTMLElement;
    expect(err).toBeTruthy();
    expect(err.textContent).toBe(errorMessage('already undone', t));
  });

  it('shows an error toast when the send rejects, with no unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      (send as jest.Mock).mockRejectedValueOnce(new Error('context invalidated'));
      showUndoToast('Tab removed', 'op1', t);
      const btn = document.querySelector('.toast button') as HTMLButtonElement;
      btn.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const err = document.querySelector('.toast--error') as HTMLElement;
      expect(err).toBeTruthy();
      expect(err.textContent).toBe(errorMessage('context invalidated', t));
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

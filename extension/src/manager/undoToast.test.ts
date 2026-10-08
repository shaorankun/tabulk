jest.mock('./service', () => ({ send: jest.fn() }));
import { send } from './service';
import { showUndoToast } from './undoToast';
import { translate } from '../shared/i18n/translate';

const t = (key: any, params?: any) => translate('en', key, params);

describe('showUndoToast', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    (send as jest.Mock).mockReset();
  });

  it('shows a plain toast when there is no operationId', () => {
    showUndoToast('Tab removed', undefined, t);
    const el = document.querySelector('.toast') as HTMLElement;
    expect(el.textContent).toBe('Tab removed');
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
});

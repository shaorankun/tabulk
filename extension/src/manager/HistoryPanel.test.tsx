jest.mock('./service', () => ({ send: jest.fn() }));
jest.mock('../shared/toast', () => ({ toast: jest.fn() }));
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { send } from './service';
import { toast } from '../shared/toast';
import { HistoryPanel } from './HistoryPanel';
import { translate } from '../shared/i18n/translate';

const undoLabel = translate('vi', 'history.undo');
const rows = [
  { id: 'op1', kind: 'tab-delete', payload: { title: 'Example' }, undone: false, undoneAt: null, createdAt: new Date().toISOString() },
  { id: 'op2', kind: 'tab-delete', payload: { title: 'Gone' }, undone: true, undoneAt: new Date().toISOString(), createdAt: new Date().toISOString() },
  { id: 'op3', kind: 'undo', payload: { targetKind: 'split' }, undone: false, undoneAt: null, createdAt: new Date().toISOString() },
];

describe('HistoryPanel', () => {
  beforeEach(() => (send as jest.Mock).mockReset());

  function renderPanel(onUndone = jest.fn()) {
    (send as jest.Mock).mockResolvedValueOnce({ ok: true, data: rows });
    render(<HistoryPanel onUndone={onUndone} />);
    return onUndone;
  }

  it('lists rows and only offers Undo on a forward, not-undone row', async () => {
    renderPanel();
    await waitFor(() => expect(screen.getByText('Example')).toBeInTheDocument());
    expect(screen.getByText('Gone')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: undoLabel })).toHaveLength(1);
  });

  it('sends OPERATION_UNDO, reloads, and calls onUndone', async () => {
    const onUndone = renderPanel();
    await waitFor(() => expect(screen.getByText('Example')).toBeInTheDocument());
    // The mount effect already issued OPERATIONS_LIST, so the recorded calls are cleared
    // here: only a call made AFTER the click can satisfy the refetch assertion below
    // (mockClear keeps the queued mockResolvedValueOnce values).
    (send as jest.Mock).mockClear();
    (send as jest.Mock).mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: true, data: [] });
    fireEvent.click(screen.getByRole('button', { name: undoLabel }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'OPERATION_UNDO', id: 'op1' }));
    expect(onUndone).toHaveBeenCalled();
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'OPERATIONS_LIST', limit: 20 }));
  });

  it('shows an error toast and still reloads/calls onUndone when undo fails', async () => {
    const onUndone = renderPanel();
    await waitFor(() => expect(screen.getByText('Example')).toBeInTheDocument());
    (send as jest.Mock).mockClear();
    (send as jest.Mock).mockResolvedValueOnce({ ok: false, error: 'already undone' }).mockResolvedValueOnce({ ok: true, data: [] });
    fireEvent.click(screen.getByRole('button', { name: undoLabel }));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(toast).toHaveBeenCalledWith('already undone', 'error');
    expect(onUndone).toHaveBeenCalled();
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'OPERATIONS_LIST', limit: 20 }));
  });

  it('maps a rejected undo to the catalog sentence, kind error, and still refetches', async () => {
    const onUndone = renderPanel();
    await waitFor(() => expect(screen.getByText('Example')).toBeInTheDocument());
    (send as jest.Mock).mockClear();
    (send as jest.Mock).mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce({ ok: true, data: [] });
    fireEvent.click(screen.getByRole('button', { name: undoLabel }));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    // Not the raw code OPERATION_UNDO_FAILED: a Vietnamese user must read a sentence.
    expect(toast).toHaveBeenCalledWith(translate('vi', 'error.undoFailed'), 'error');
    expect(onUndone).toHaveBeenCalled();
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'OPERATIONS_LIST', limit: 20 }));
  });

  it('renders a malformed timestamp without printing NaN', async () => {
    // D5 parses payloads at the display edge so a row of an unknown shape never crashes; a
    // bad createdAt must degrade to no time span, not to the literal text "NaN days ago".
    (send as jest.Mock).mockResolvedValueOnce({
      ok: true,
      data: [
        { id: 'bad', kind: 'tab-delete', payload: { title: 'X' }, undone: false, undoneAt: null, createdAt: 'not-a-date' },
      ],
    });
    render(<HistoryPanel />);
    await waitFor(() => expect(screen.getByText('X')).toBeInTheDocument());
    expect(document.querySelector('.history-list')?.textContent).not.toContain('NaN');
  });
});

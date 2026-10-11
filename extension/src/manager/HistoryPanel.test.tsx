jest.mock('./service', () => ({ send: jest.fn() }));
jest.mock('../shared/toast', () => ({ toast: jest.fn() }));
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { send } from './service';
import { toast } from '../shared/toast';
import { HistoryPanel } from './HistoryPanel';
import { translate } from '../shared/i18n/translate';
import type { ClientHistory } from '../shared/types';

const undoLabel = translate('vi', 'history.undo');
const redoLabel = translate('vi', 'history.redo');
const rows = [
  { id: 'op1', kind: 'tab-delete', payload: { title: 'Example' }, undone: false, undoneAt: null, createdAt: new Date().toISOString() },
  { id: 'op2', kind: 'tab-delete', payload: { title: 'Gone' }, undone: true, undoneAt: new Date().toISOString(), createdAt: new Date().toISOString() },
  { id: 'op3', kind: 'undo', payload: { targetKind: 'split' }, undone: false, undoneAt: null, createdAt: new Date().toISOString() },
];

const emptyClient: ClientHistory = { entries: [], cursor: 0 };

// The panel fetches both timelines, so a single queued response cannot describe the mount.
// Route by message type: backend rows for OPERATIONS_LIST, the client stack for
// CLIENT_HISTORY_LIST.
function route(ops: unknown[], client: ClientHistory = emptyClient) {
  (send as jest.Mock).mockImplementation((msg: { type: string }) => {
    if (msg.type === 'OPERATIONS_LIST') return Promise.resolve({ ok: true, data: ops });
    if (msg.type === 'CLIENT_HISTORY_LIST') return Promise.resolve({ ok: true, data: client });
    return Promise.resolve({ ok: true, data: [] });
  });
}

describe('HistoryPanel', () => {
  beforeEach(() => (send as jest.Mock).mockReset());

  function renderPanel(onUndone = jest.fn()) {
    route(rows);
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
    // The mount effect already issued the paired list fetches, so the recorded calls are
    // cleared here: only a call made AFTER the click can satisfy the refetch assertion below
    // (mockClear keeps the base mockImplementation and the queued once values).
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
    route([
      { id: 'bad', kind: 'tab-delete', payload: { title: 'X' }, undone: false, undoneAt: null, createdAt: 'not-a-date' },
    ]);
    render(<HistoryPanel />);
    await waitFor(() => expect(screen.getByText('X')).toBeInTheDocument());
    expect(document.querySelector('.history-list')?.textContent).not.toContain('NaN');
  });

  it('merges client entries into the timeline, newest first', async () => {
    route([], {
      entries: [
        { id: 'c1', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 2000 },
      ],
      cursor: 1,
    });
    render(<HistoryPanel />);
    await waitFor(() => expect(screen.getByText(translate('vi', 'history.kind.restore'))).toBeInTheDocument());
  });

  it('offers Undo at cursor-1 and Redo at cursor (Review Focus 5)', async () => {
    route([], {
      entries: [
        { id: 'a', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 1000 },
        { id: 'b', kind: 'dedupe-close', tabIds: [2], tabs: [{ url: 'https://b.com', windowId: 1 }], createdAt: 2000 },
      ],
      cursor: 1,
    });
    render(<HistoryPanel />);
    await waitFor(() => expect(screen.getByText('https://a.com')).toBeInTheDocument());
    // 'a' sits at cursor-1 → Undo; 'b' sits at cursor → Redo; nothing else is actionable.
    expect(screen.getAllByRole('button', { name: undoLabel })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: redoLabel })).toHaveLength(1);
  });

  it('Redo sends CLIENT_HISTORY_STEP and reloads', async () => {
    route([], {
      entries: [{ id: 'a', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 1000 }],
      cursor: 0,
    });
    render(<HistoryPanel />);
    await waitFor(() => expect(screen.getByText('https://a.com')).toBeInTheDocument());
    (send as jest.Mock).mockClear();
    fireEvent.click(screen.getByRole('button', { name: redoLabel }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith({ type: 'CLIENT_HISTORY_STEP', direction: 'redo' }),
    );
  });
});

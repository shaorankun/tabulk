jest.mock('./service', () => ({ send: jest.fn() }));
jest.mock('../shared/toast', () => ({ toast: jest.fn() }));
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { send } from './service';
import { toast } from '../shared/toast';
import { HistoryPanel } from './HistoryPanel';
import { translate } from '../shared/i18n/translate';
import type { ClientHistoryListResult } from '../shared/types';

const undoLabel = translate('vi', 'history.undo');
const redoLabel = translate('vi', 'history.redo');
const undoneLabel = translate('vi', 'history.undone');
const rows = [
  { id: 'op1', kind: 'tab-delete', payload: { title: 'Example' }, undone: false, undoneAt: null, createdAt: new Date().toISOString() },
  { id: 'op2', kind: 'tab-delete', payload: { title: 'Gone' }, undone: true, undoneAt: new Date().toISOString(), createdAt: new Date().toISOString() },
  { id: 'op3', kind: 'undo', payload: { targetKind: 'split' }, undone: false, undoneAt: null, createdAt: new Date().toISOString() },
];

const emptyClient: ClientHistoryListResult = { entries: [], cursor: 0, found: {}, needsLoad: {} };

// The panel fetches both timelines, so a single queued response cannot describe the mount.
// Route by message type: backend rows for OPERATIONS_LIST, the client stack for
// CLIENT_HISTORY_LIST.
function route(ops: unknown[], client: ClientHistoryListResult = emptyClient) {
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
    // Both sources carry rows, so this pins the sort across the merge (not a single-row list).
    route(
      [
        {
          id: 'opA',
          kind: 'tab-delete',
          payload: { title: 'OpA' },
          undone: false,
          undoneAt: null,
          createdAt: new Date(3000).toISOString(),
        },
      ],
      {
        entries: [
          { id: 'c1', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://c1.com', windowId: 1 }], createdAt: 2000 },
          { id: 'c2', kind: 'dedupe-close', tabIds: [2], tabs: [{ url: 'https://c2.com', windowId: 1 }], createdAt: 1000 },
        ],
        cursor: 2,
        found: {},
        needsLoad: {},
      },
    );
    render(<HistoryPanel />);
    await waitFor(() => expect(screen.getByText('OpA')).toBeInTheDocument());
    const descs = Array.from(document.querySelectorAll('.history-desc')).map((el) => el.textContent);
    expect(descs).toEqual(['OpA', 'https://c1.com', 'https://c2.com']);
  });

  it('offers Undo at cursor-1 and Redo at cursor (Review Focus 5)', async () => {
    route([], {
      entries: [
        { id: 'a', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 1000 },
        { id: 'b', kind: 'dedupe-close', tabIds: [2], tabs: [{ url: 'https://b.com', windowId: 1 }], createdAt: 2000 },
      ],
      cursor: 1,
      found: { a: 1, b: 1 },
      needsLoad: {},
    });
    render(<HistoryPanel />);
    await waitFor(() => expect(screen.getByText('https://a.com')).toBeInTheDocument());
    // Scoped per row, so an off-by-one cannot hide behind a matching global button count.
    const rowOf = (url: string) => screen.getByText(url).closest('li') as HTMLElement;
    // 'a' sits at cursor-1 → Undo and no Redo; 'b' sits at cursor → Redo and no Undo.
    expect(within(rowOf('https://a.com')).getByRole('button', { name: undoLabel })).toBeInTheDocument();
    expect(within(rowOf('https://a.com')).queryByRole('button', { name: redoLabel })).toBeNull();
    expect(within(rowOf('https://b.com')).getByRole('button', { name: redoLabel })).toBeInTheDocument();
    expect(within(rowOf('https://b.com')).queryByRole('button', { name: undoLabel })).toBeNull();
  });

  it('hides Undo on an unresolved id-direction edge but allows the url direction', async () => {
    route([], {
      entries: [
        { id: 'a', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 1000 },
        { id: 'b', kind: 'restore', tabIds: [2], tabs: [{ url: 'https://b.com', windowId: 1 }], createdAt: 2000 },
      ],
      cursor: 1,
      found: { a: 0, b: 0 },
      needsLoad: {},
    });
    render(<HistoryPanel />);
    await waitFor(() => expect(screen.getByText('https://a.com')).toBeInTheDocument());
    const rowOf = (url: string) => screen.getByText(url).closest('li') as HTMLElement;
    // 'a' is the cursor-1 row (Undo edge) for a `restore` undo, an id direction: unresolved -> no button.
    // 'b' is the cursor row (Redo edge) for a `restore` redo, a url direction: allowed -> Redo shows.
    expect(within(rowOf('https://a.com')).queryByRole('button')).toBeNull();
    expect(within(rowOf('https://b.com')).getByRole('button', { name: redoLabel })).toBeInTheDocument();
  });

  it('badges every undone client row, not only the redo target', async () => {
    // Three entries with the cursor at 1: indices 1 and 2 are at/after the cursor, so both
    // are undone even though only index 1 is the redo target. Index 0 is applied.
    route([], {
      entries: [
        { id: 'a', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 1000 },
        { id: 'b', kind: 'dedupe-close', tabIds: [2], tabs: [{ url: 'https://b.com', windowId: 1 }], createdAt: 2000 },
        { id: 'c', kind: 'restore', tabIds: [3], tabs: [{ url: 'https://c.com', windowId: 1 }], createdAt: 3000 },
      ],
      cursor: 1,
      found: { a: 1, b: 1 },
      needsLoad: {},
    });
    render(<HistoryPanel />);
    await waitFor(() => expect(screen.getByText('https://c.com')).toBeInTheDocument());
    const rowOf = (url: string) => screen.getByText(url).closest('li') as HTMLElement;
    expect(within(rowOf('https://a.com')).queryByText(undoneLabel)).toBeNull();
    expect(within(rowOf('https://b.com')).getByText(undoneLabel)).toBeInTheDocument();
    expect(within(rowOf('https://c.com')).getByText(undoneLabel)).toBeInTheDocument();
    expect(rowOf('https://a.com').className).not.toContain('history-row--undone');
    expect(rowOf('https://b.com').className).toContain('history-row--undone');
    expect(rowOf('https://c.com').className).toContain('history-row--undone');
    // The buttons still follow the cursor edges only: Undo at cursor-1, Redo at cursor.
    expect(within(rowOf('https://a.com')).getByRole('button', { name: undoLabel })).toBeInTheDocument();
    expect(within(rowOf('https://b.com')).getByRole('button', { name: redoLabel })).toBeInTheDocument();
    expect(within(rowOf('https://c.com')).queryByRole('button')).toBeNull();
  });

  it('renders a client row before a backend row at the same timestamp (P5d-D5)', async () => {
    route(
      [
        {
          id: 'opA',
          kind: 'tab-delete',
          payload: { title: 'OpA' },
          undone: false,
          undoneAt: null,
          createdAt: new Date(1000).toISOString(),
        },
      ],
      {
        entries: [
          { id: 'c1', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://c1.com', windowId: 1 }], createdAt: 1000 },
        ],
        cursor: 1,
        found: {},
        needsLoad: {},
      },
    );
    render(<HistoryPanel />);
    await waitFor(() => expect(screen.getByText('OpA')).toBeInTheDocument());
    const descs = Array.from(document.querySelectorAll('.history-desc')).map((el) => el.textContent);
    expect(descs).toEqual(['https://c1.com', 'OpA']);
  });

  it('client Undo sends CLIENT_UNDO and reloads', async () => {
    route([], {
      entries: [{ id: 'a', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 1000 }],
      cursor: 1,
      found: { a: 1 },
      needsLoad: {},
    });
    render(<HistoryPanel />);
    await waitFor(() => expect(screen.getByText('https://a.com')).toBeInTheDocument());
    (send as jest.Mock).mockClear();
    fireEvent.click(screen.getByRole('button', { name: undoLabel }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'CLIENT_UNDO' }));
  });

  it('Redo sends CLIENT_HISTORY_STEP and reloads', async () => {
    route([], {
      entries: [{ id: 'a', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 1000 }],
      cursor: 0,
      found: {},
      needsLoad: {},
    });
    render(<HistoryPanel />);
    await waitFor(() => expect(screen.getByText('https://a.com')).toBeInTheDocument());
    (send as jest.Mock).mockClear();
    fireEvent.click(screen.getByRole('button', { name: redoLabel }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith({ type: 'CLIENT_HISTORY_STEP', direction: 'redo' }),
    );
  });

  it('offers Redo on a not-undone server undo row, not on a done one (P5e-D1)', async () => {
    // An `undo` row is itself invertible at the backend (the toggle), so exposing redo means
    // a Redo button here. A row already marked undone has nothing left to step.
    route([
      { id: 'u1', kind: 'undo', payload: { targetKind: 'tab-delete' }, undone: false, undoneAt: null, createdAt: new Date(2000).toISOString() },
      { id: 'u2', kind: 'undo', payload: { targetKind: 'split' }, undone: true, undoneAt: new Date().toISOString(), createdAt: new Date(1000).toISOString() },
    ]);
    render(<HistoryPanel />);
    const okRow = await screen.findByText(
      translate('vi', 'history.undoDesc', { kind: translate('vi', 'history.kind.tabDelete') }),
    );
    const doneRow = screen.getByText(
      translate('vi', 'history.undoDesc', { kind: translate('vi', 'history.kind.split') }),
    );
    expect(within(okRow.closest('li') as HTMLElement).getByRole('button', { name: redoLabel })).toBeInTheDocument();
    expect(within(doneRow.closest('li') as HTMLElement).queryByRole('button')).toBeNull();
  });

  it('renders a malformed client row instead of crashing (P5f-D4)', async () => {
    // The handler deliberately returns a malformed entry unchanged, so `tabs` can be undefined.
    // Reading `tabs[0]` threw during render and took the whole timeline down (P5f-D4); the row
    // must render its kind label, and with `found = 0` offer no button (canStep refuses it).
    route([], {
      entries: [{ id: 'bad', kind: 'restore', tabIds: [1], tabs: undefined, createdAt: 1000 } as any],
      cursor: 1,
      found: { bad: 0 },
      needsLoad: {},
    });
    render(<HistoryPanel />);
    const rows = await screen.findAllByRole('listitem');
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelector('.history-kind')?.textContent).toBe(translate('vi', 'history.kind.restore'));
    expect(within(rows[0]).queryByRole('button')).toBeNull();
  });

  it('server Redo sends OPERATION_UNDO with the undo row id and reloads', async () => {
    route([
      { id: 'u1', kind: 'undo', payload: { targetKind: 'tab-delete' }, undone: false, undoneAt: null, createdAt: new Date().toISOString() },
    ]);
    render(<HistoryPanel />);
    await waitFor(() => expect(screen.getByRole('button', { name: redoLabel })).toBeInTheDocument());
    (send as jest.Mock).mockClear();
    (send as jest.Mock).mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: true, data: [] });
    fireEvent.click(screen.getByRole('button', { name: redoLabel }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'OPERATION_UNDO', id: 'u1' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'OPERATIONS_LIST', limit: 20 }));
  });

  it('a row whose session needs loading shows the label and no buttons', async () => {
    route([], {
      entries: [
        { id: 'a', kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 1 }], createdAt: 1000 },
      ],
      cursor: 1,
      found: { a: 1 },
      needsLoad: { a: true },
    });
    render(<HistoryPanel />);
    const row = (await screen.findByText('https://a.com')).closest('li') as HTMLElement;
    expect(within(row).getByText(translate('vi', 'history.needsLoad'))).toBeInTheDocument();
    expect(within(row).queryByRole('button')).toBeNull();
  });
});

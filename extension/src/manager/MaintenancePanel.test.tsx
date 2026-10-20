import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MaintenancePanel } from './MaintenancePanel';
import { translate } from '../shared/i18n/translate';
import type {
  MaintenanceReport, DuplicateCluster, LiveDuplicateCluster,
} from '../shared/engine/maintenance';
import * as managerService from './service';

jest.mock('./service', () => ({ send: jest.fn(() => Promise.resolve({ ok: true })) }));

const send = managerService.send as jest.Mock;

const base: MaintenanceReport = {
  duplicates: [],
  staleTabs: [],
  staleThresholdDays: 30,
  generatedAt: 0,
  liveDuplicates: [],
};

const cluster: DuplicateCluster = {
  normalisedUrl: 'https://example.com/page',
  keep: { id: 'k1', title: 'Keep', url: 'https://example.com/page', groupId: 'g1' },
  duplicates: [
    { id: 'd1', title: 'Dup 1', url: 'https://example.com/page#a', groupId: 'g1' },
    { id: 'd2', title: 'Dup 2', url: 'https://example.com/page#b', groupId: 'g1' },
  ],
};

const staleTab = {
  id: 's1',
  title: 'Old tab',
  url: 'https://old.example.com',
  groupId: 'g1',
  lastAccessedAt: '2026-08-01T00:00:00.000Z',
  accessCount: 4,
};

const liveCluster: LiveDuplicateCluster = {
  url: 'https://same.example.com',
  keep: {
    id: 5, url: 'https://same.example.com', title: 'Live keep',
    active: true, lastAccessed: 10, groupId: -1, windowId: 1,
  },
  close: [{
    id: 6, url: 'https://same.example.com', title: 'Live copy',
    active: false, lastAccessed: 9, groupId: -1, windowId: 1,
  }],
};

beforeEach(() => {
  send.mockClear();
  // removeIds now leaves an Undo toast behind, and the action button lives outside the render
  // container, so a stale toast from an earlier test would collide with findByRole below.
  document.querySelectorAll('[data-toast-root]').forEach((el) => el.remove());
});

describe('MaintenancePanel', () => {
  it('shows empty states when there is nothing to act on', () => {
    render(<MaintenancePanel sessionId="s1" report={base} onRefresh={jest.fn()} />);
    expect(screen.getByText('Không tìm thấy tab trùng')).toBeInTheDocument();
    expect(screen.getByText('Không có tab cũ nào')).toBeInTheDocument();
  });

  it('renders duplicate clusters with the keep tab and its duplicates', () => {
    render(<MaintenancePanel sessionId="s1" report={{ ...base, duplicates: [cluster] }} onRefresh={jest.fn()} />);
    expect(screen.getByText('Keep')).toBeInTheDocument();
    expect(screen.getByText('Dup 1')).toBeInTheDocument();
    expect(screen.getByText('Dup 2')).toBeInTheDocument();
    // The keep row wears the badge; it is a label, not a title collision.
    expect(screen.getByText('Giữ')).toBeInTheDocument();
  });

  it('sends TAB_DELETE for each duplicate, never for the keep tab', async () => {
    const onRefresh = jest.fn();
    render(
      <MaintenancePanel sessionId="s1" report={{ ...base, duplicates: [cluster] }} onRefresh={onRefresh} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Xóa 2 tab trùng' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    const ids = send.mock.calls.map((c: [{ type: string; id: string }]) => c[0].id);
    expect(ids.sort()).toEqual(['d1', 'd2']);
    expect(ids).not.toContain('k1');
    // W18: a duplicate row shares the keeper's url, so it must never carry a url - closing by
    // url from here would take the keeper's live tab with it.
    send.mock.calls.forEach((c: [{ url?: string }]) => expect(c[0].url).toBeUndefined());
    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  });

  it('"Remove all" across clusters still never touches a keep tab', async () => {
    const second: DuplicateCluster = {
      normalisedUrl: 'https://other.example.com',
      keep: { id: 'k2', title: 'Other keep', url: 'https://other.example.com', groupId: 'g1' },
      duplicates: [{ id: 'd3', title: 'Dup 3', url: 'https://other.example.com/x', groupId: 'g1' }],
    };
    render(
      <MaintenancePanel sessionId="s1" report={{ ...base, duplicates: [cluster, second] }} onRefresh={jest.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Xóa tất cả' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    const ids = send.mock.calls.map((c: [{ type: string; id: string }]) => c[0].id);
    expect(ids.sort()).toEqual(['d1', 'd2', 'd3']);
    expect(ids).not.toContain('k1');
    expect(ids).not.toContain('k2');
  });

  it('archives a stale tab into the Archived group instead of deleting its row (W18)', async () => {
    const onRefresh = jest.fn();
    render(
      <MaintenancePanel sessionId="s1" report={{ ...base, staleTabs: [staleTab] }} onRefresh={onRefresh} />,
    );
    expect(screen.getByText('Old tab')).toBeInTheDocument();
    expect(screen.getByText('Truy cập lần cuối: 2026-08-01')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Lưu trữ' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    // W18: archive moves the open tab into the Archived Chrome group. It must never delete the
    // session row - a stale row is kept data, not garbage.
    expect(send.mock.calls[0][0]).toEqual({
      type: 'ARCHIVE_STALE',
      sessionId: 's1',
      urls: ['https://old.example.com'],
    });
    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  });

  it('"Archive all" sends every archivable url once and skips ghosts with no live copy (W18)', async () => {
    const other = { ...staleTab, id: 's2', title: 'Second old', url: 'https://old2.example.com' };
    const ghost = { ...staleTab, id: 's3', title: 'Ghost', url: 'https://ghost.example.com', live: false };
    render(
      <MaintenancePanel
        sessionId="s1"
        report={{ ...base, staleTabs: [staleTab, other, ghost] }}
        onRefresh={jest.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Lưu trữ tất cả' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const msg = send.mock.calls[0][0] as { type: string; urls: string[] };
    expect(msg.type).toBe('ARCHIVE_STALE');
    expect([...msg.urls].sort()).toEqual(['https://old.example.com', 'https://old2.example.com']);
    expect(msg.urls).not.toContain('https://ghost.example.com');
  });

  it('disables the per-row Archive button when the row has no live copy (W18)', () => {
    const ghost = { ...staleTab, id: 's3', title: 'Ghost', url: 'https://ghost.example.com', live: false };
    render(
      <MaintenancePanel sessionId="s1" report={{ ...base, staleTabs: [ghost] }} onRefresh={jest.fn()} />,
    );
    expect(screen.getByRole('button', { name: 'Lưu trữ' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Lưu trữ tất cả' })).toBeDisabled();
  });

  it('disables Archive for a row whose copy is already in the Archived group (W19)', () => {
    const archived = { ...staleTab, archivable: false };
    render(
      <MaintenancePanel sessionId="s1" report={{ ...base, staleTabs: [archived] }} onRefresh={jest.fn()} />,
    );
    expect(screen.getByRole('button', { name: 'Lưu trữ' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Lưu trữ tất cả' })).toBeDisabled();
  });

  it('counts only rows still waiting to be archived (W19)', () => {
    const archived = {
      ...staleTab,
      id: 's9',
      title: 'Archived old',
      archivable: false,
      archived: true,
    };
    render(
      <MaintenancePanel
        sessionId="s1"
        report={{ ...base, staleTabs: [staleTab, archived] }}
        onRefresh={jest.fn()}
      />,
    );
    expect(screen.getByText('1 tab cũ')).toBeInTheDocument();
    expect(screen.getByText('Old tab')).toBeInTheDocument();
  });

  it('renders the live block: own count, keeper badge, close-extras button', () => {
    render(<MaintenancePanel sessionId="s1" report={{ ...base, liveDuplicates: [liveCluster] }} onRefresh={jest.fn()} />);
    const live = document.querySelector('.maintenance-live');
    expect(live).not.toBeNull();
    const scope = within(live as HTMLElement);
    expect(scope.getByText('Live keep')).toBeInTheDocument();
    expect(scope.getByText('Live copy')).toBeInTheDocument();
    expect(scope.getByText('Gi\u1EEF')).toBeInTheDocument();
    expect(scope.getByText('1 tab tr\u00F9ng')).toBeInTheDocument();
  });

  it('the close-extras button sends TAB_CLOSE_DUPES with the exact url, then refreshes', async () => {
    const onRefresh = jest.fn();
    render(<MaintenancePanel sessionId="s1" report={{ ...base, liveDuplicates: [liveCluster] }} onRefresh={onRefresh} />);
    const scope = within(document.querySelector('.maintenance-live') as HTMLElement);
    fireEvent.click(
      scope.getByRole('button', { name: /\u0110\u00F3ng tab tr\u00F9ng|close extras/i }),
    );
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith({
        type: 'TAB_CLOSE_DUPES',
        url: 'https://same.example.com',
        sessionId: 's1',
      }),
    );
    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  });

  it('live duplicates alone suppress the duplicates empty message (only the stale one may stay)', () => {
    render(<MaintenancePanel sessionId="s1" report={{ ...base, liveDuplicates: [liveCluster] }} onRefresh={jest.fn()} />);
    // Exactly one empty message may remain - the stale section's own "no stale tabs",
    // correct when the report has none. The duplicates' empty must be gone (a live-only
    // report used to show it too); removing the liveDuplicates.length check in the
    // ternary brings it back and fails this length.
    expect(document.querySelectorAll('.maintenance-empty')).toHaveLength(1);
    expect(document.querySelector('.maintenance-tab--stale')).toBeNull();
  });

  it('a report stored before this round (no liveDuplicates field) still renders (Review Focus 3)', () => {
    const old = {
      duplicates: [],
      staleTabs: [],
      staleThresholdDays: 30,
      generatedAt: 0,
    } as unknown as MaintenanceReport;
    render(<MaintenancePanel sessionId="s1" report={old} onRefresh={jest.fn()} />);
    expect(document.querySelectorAll('.maintenance-empty')).toHaveLength(2);
    expect(document.querySelector('.maintenance-live')).toBeNull();
  });

  it('aggregates a bulk delete into one Undo that undoes every id', async () => {
    // One Remove-all over two clusters borrows two operationIds; the single toast must chain
    // an OPERATION_UNDO for each of them, not just the first.
    send.mockImplementation((msg: { type: string; id?: string }) => {
      if (msg.type === 'TAB_DELETE') {
        return Promise.resolve({ ok: true, data: { operationId: `op-${msg.id}` } });
      }
      return Promise.resolve({ ok: true });
    });
    render(
      <MaintenancePanel sessionId="s1" report={{ ...base, duplicates: [cluster] }} onRefresh={jest.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Xóa 2 tab trùng' }));
    const undo = await screen.findByRole('button', { name: translate('vi', 'history.undo') });
    fireEvent.click(undo);
    const undos = send.mock.calls.filter((c) => c[0].type === 'OPERATION_UNDO');
    expect(undos.map((c) => c[0].id).sort()).toEqual(['op-d1', 'op-d2']);
  });

  it('surfaces a partial bulk-delete failure as an error toast and still undoes the successes', async () => {
    // One delete succeeds, one fails: the old code filtered failures out and claimed
    // "Removed 2 tabs" with no error, hiding the loss. The failure must be visible.
    send.mockImplementation((msg: { type: string; id?: string }) => {
      if (msg.type === 'TAB_DELETE') {
        if (msg.id === 'd1') return Promise.resolve({ ok: false, error: 'boom' });
        return Promise.resolve({ ok: true, data: { operationId: `op-${msg.id}` } });
      }
      return Promise.resolve({ ok: true });
    });
    render(
      <MaintenancePanel sessionId="s1" report={{ ...base, duplicates: [cluster] }} onRefresh={jest.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Xóa 2 tab trùng' }));

    await waitFor(() => {
      const el = document.body.querySelector('[data-toast-root] .toast--error') as HTMLElement;
      expect(el).not.toBeNull();
      expect(el).toHaveTextContent('Đã xóa 1/2 tab');
    });

    // The one successful delete is still undoable from the same toast action.
    const undo = screen.getByRole('button', { name: translate('vi', 'history.undo') });
    fireEvent.click(undo);
    const undos = send.mock.calls.filter((c) => c[0].type === 'OPERATION_UNDO');
    expect(undos.map((c) => c[0].id)).toEqual(['op-d2']);
  });

  it('serialises the deletes so each operationId borrow sees its own newest row', async () => {
    // borrowOperationId reads the newest log row; two deletes in flight can each observe the
    // other's row and hand back the same (or a wrong) operationId, so the aggregated Undo
    // restores fewer tabs than it claims. At most one TAB_DELETE may be in flight at a time.
    let concurrent = 0;
    let maxConcurrent = 0;
    send.mockImplementation((msg: { type: string; id: string }) => {
      if (msg.type !== 'TAB_DELETE') return Promise.resolve({ ok: true });
      concurrent += 1;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      return new Promise((resolve) =>
        setTimeout(() => {
          concurrent -= 1;
          resolve({ ok: true, data: { operationId: `op-${msg.id}` } });
        }, 0),
      );
    });
    render(
      <MaintenancePanel sessionId="s1" report={{ ...base, duplicates: [cluster] }} onRefresh={jest.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Xóa 2 tab trùng' }));
    await waitFor(() =>
      expect(send.mock.calls.filter((c) => c[0].type === 'TAB_DELETE')).toHaveLength(2),
    );
    expect(maxConcurrent).toBe(1);
  });

  it('surfaces a rejected bulk delete and still refreshes', async () => {
    // A rejected send is a failed delete like any { ok: false }: it must toast and the
    // panel must still refresh, not leave the deleted row stuck on screen.
    const onRefresh = jest.fn();
    send.mockImplementation((msg: { type: string; id: string }) => {
      if (msg.type === 'TAB_DELETE' && msg.id === 'd1') {
        return Promise.reject(new Error('context invalidated'));
      }
      return Promise.resolve({ ok: true, data: { operationId: `op-${msg.id}` } });
    });
    render(
      <MaintenancePanel sessionId="s1" report={{ ...base, duplicates: [cluster] }} onRefresh={onRefresh} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Xóa 2 tab trùng' }));
    await waitFor(() => {
      expect(document.body.querySelector('[data-toast-root] .toast--error')).not.toBeNull();
    });
    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  });

  it('a dedupe close offers Undo that sends CLIENT_UNDO', async () => {
    send.mockImplementation((msg: { type: string }) =>
      msg.type === 'TAB_CLOSE_DUPES'
        ? Promise.resolve({ ok: true, data: { closed: 1 } })
        : Promise.resolve({ ok: true }),
    );
    render(<MaintenancePanel sessionId="s1" report={{ ...base, liveDuplicates: [liveCluster] }} onRefresh={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Đóng tab trùng' }));
    const undo = await screen.findByRole('button', { name: translate('vi', 'history.undo') });
    fireEvent.click(undo);
    expect(send).toHaveBeenCalledWith({ type: 'CLIENT_UNDO' });
  });

  it('a dedupe close that closed nothing shows no Undo toast', async () => {
    send.mockImplementation(() => Promise.resolve({ ok: true, data: { closed: 0 } }));
    render(<MaintenancePanel sessionId="s1" report={{ ...base, liveDuplicates: [liveCluster] }} onRefresh={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Đóng tab trùng' }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'TAB_CLOSE_DUPES' })),
    );
    expect(document.body.querySelector('[data-toast-root] .toast')).toBeNull();
  });
});

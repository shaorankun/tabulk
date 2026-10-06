import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MaintenancePanel } from './MaintenancePanel';
import type { MaintenanceReport, DuplicateCluster } from '../shared/engine/maintenance';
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

beforeEach(() => send.mockClear());

describe('MaintenancePanel', () => {
  it('shows empty states when there is nothing to act on', () => {
    render(<MaintenancePanel report={base} onRefresh={jest.fn()} />);
    expect(screen.getByText('Không tìm thấy tab trùng')).toBeInTheDocument();
    expect(screen.getByText('Không có tab cũ nào')).toBeInTheDocument();
  });

  it('renders duplicate clusters with the keep tab and its duplicates', () => {
    render(<MaintenancePanel report={{ ...base, duplicates: [cluster] }} onRefresh={jest.fn()} />);
    expect(screen.getByText('Keep')).toBeInTheDocument();
    expect(screen.getByText('Dup 1')).toBeInTheDocument();
    expect(screen.getByText('Dup 2')).toBeInTheDocument();
    // The keep row wears the badge; it is a label, not a title collision.
    expect(screen.getByText('Giữ')).toBeInTheDocument();
  });

  it('sends TAB_DELETE for each duplicate, never for the keep tab', async () => {
    const onRefresh = jest.fn();
    render(
      <MaintenancePanel report={{ ...base, duplicates: [cluster] }} onRefresh={onRefresh} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Xóa 2 tab trùng' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    const ids = send.mock.calls.map((c: [{ type: string; id: string }]) => c[0].id);
    expect(ids.sort()).toEqual(['d1', 'd2']);
    expect(ids).not.toContain('k1');
    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  });

  it('"Remove all" across clusters still never touches a keep tab', async () => {
    const second: DuplicateCluster = {
      normalisedUrl: 'https://other.example.com',
      keep: { id: 'k2', title: 'Other keep', url: 'https://other.example.com', groupId: 'g1' },
      duplicates: [{ id: 'd3', title: 'Dup 3', url: 'https://other.example.com/x', groupId: 'g1' }],
    };
    render(
      <MaintenancePanel report={{ ...base, duplicates: [cluster, second] }} onRefresh={jest.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Xóa tất cả' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    const ids = send.mock.calls.map((c: [{ type: string; id: string }]) => c[0].id);
    expect(ids.sort()).toEqual(['d1', 'd2', 'd3']);
    expect(ids).not.toContain('k1');
    expect(ids).not.toContain('k2');
  });

  it('lists stale tabs with their last-accessed date and archives one at a time', async () => {
    const onRefresh = jest.fn();
    render(
      <MaintenancePanel report={{ ...base, staleTabs: [staleTab] }} onRefresh={onRefresh} />,
    );
    expect(screen.getByText('Old tab')).toBeInTheDocument();
    expect(screen.getByText('Truy cập lần cuối: 2026-08-01')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Lưu trữ' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0]).toEqual({ type: 'TAB_DELETE', id: 's1' });
    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  });

  it('"Archive all" deletes every stale tab and nothing else', async () => {
    const other = { ...staleTab, id: 's2', title: 'Second old', url: 'https://old2.example.com' };
    render(
      <MaintenancePanel report={{ ...base, staleTabs: [staleTab, other] }} onRefresh={jest.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Lưu trữ tất cả' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    const ids = send.mock.calls.map((c: [{ type: string; id: string }]) => c[0].id);
    expect(ids.sort()).toEqual(['s1', 's2']);
  });
});

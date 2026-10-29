jest.mock('./service', () => ({ send: jest.fn() }));
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { send } from './service';
import { SavingsDashboard } from './SavingsDashboard';
import { translate } from '../shared/i18n/translate';
import type { SavingsSummary } from '../shared/types';

function day(date: string, closedMb = 0, suspendedMb = 0): SavingsSummary['daily'][number] {
  return {
    date,
    savedMb: closedMb + suspendedMb,
    closedMb,
    suspendedMb,
    closed: closedMb ? 1 : 0,
    suspended: suspendedMb ? 1 : 0,
    reversed: 0,
  };
}

const daily = Array.from({ length: 30 }, (_, i) =>
  day(`2026-10-${String(i + 1).padStart(2, '0')}`, i === 29 ? 800 : 0, i === 28 ? 736 : 0),
);

const summary: SavingsSummary = {
  totalMb: 1536,
  todayMb: 800,
  last7Mb: 1536,
  firstEventAt: '2026-10-01T10:00:00.000Z',
  daily,
  topDomains: [{ domain: 'youtube.com', savedMb: 800, tabs: 3 }],
};

function route(data: SavingsSummary | null, ok = true, error = 'savings-load-failed') {
  (send as jest.Mock).mockImplementation((msg: { type: string; days?: number }) => {
    if (msg.type === 'FLUSH_SAVINGS') return Promise.resolve({ ok: true });
    if (msg.type === 'GET_SAVINGS') {
      if (!ok) return Promise.resolve({ ok: false, error });
      return Promise.resolve({ ok: true, data: { ...data, daily: data?.daily } });
    }
    return Promise.resolve({ ok: true });
  });
}

function lastGetDays(): number | undefined {
  const calls = (send as jest.Mock).mock.calls.filter((c) => c[0].type === 'GET_SAVINGS');
  return calls[calls.length - 1]?.[0].days;
}

describe('SavingsDashboard', () => {
  beforeEach(() => (send as jest.Mock).mockReset());

  test('renders the total and one bar per day', async () => {
    route(summary);
    render(<SavingsDashboard />);
    expect(await screen.findByText('1.5')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /2026-10-\d\d/ })).toHaveLength(30);
  });

  test('switching to 7 days refetches with days=7', async () => {
    route(summary);
    render(<SavingsDashboard />);
    await screen.findAllByRole('button', { name: /2026-10-\d\d/ });
    fireEvent.click(screen.getByRole('button', { name: translate('vi', 'savings.range7') }));
    await waitFor(() => expect(lastGetDays()).toBe(7));
    expect(screen.getAllByRole('button', { name: /2026-10-\d\d/ })).toHaveLength(30);
  });

  test('the empty state replaces the chart with the call to action', async () => {
    route({
      totalMb: 0,
      todayMb: 0,
      last7Mb: 0,
      firstEventAt: null,
      daily: daily.map((d) => day(d.date)),
      topDomains: [],
    });
    render(<SavingsDashboard />);
    expect(await screen.findByText(translate('vi', 'savings.emptyTitle'))).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: /2026-10-\d\d/ })).toHaveLength(0);
  });

  test('a failed load shows the retry state', async () => {
    route(null, false);
    render(<SavingsDashboard />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByText(new RegExp(translate('vi', 'error.savingsLoadFailed')))).toBeTruthy();
  });

  test('the empty call to action hands control back to the manager', async () => {
    route({
      totalMb: 0,
      todayMb: 0,
      last7Mb: 0,
      firstEventAt: null,
      daily: daily.map((d) => day(d.date)),
      topDomains: [],
    });
    const onLeave = jest.fn();
    render(<SavingsDashboard onLeave={onLeave} />);
    fireEvent.click(await screen.findByRole('button', { name: translate('vi', 'savings.emptyAction') }));
    expect(onLeave).toHaveBeenCalled();
  });
});

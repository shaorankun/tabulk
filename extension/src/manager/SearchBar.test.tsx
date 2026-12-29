import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { SearchBar } from './SearchBar';
import { translate } from '../shared/i18n/translate';

function mockSend(impl: (m: unknown) => unknown) {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    cb?.({ ok: true, data: impl(m) } as unknown as unknown);
    return true;
  });
}

beforeEach(() => jest.clearAllMocks());

test('typing fast → the debounce sends only 1 SEARCH (not one per keystroke)', async () => {
  const calls: unknown[] = [];
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    calls.push(m);
    cb?.({ ok: true, data: [] });
    return true;
  });
  render(<SearchBar sessionId="s1" />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'g' } });
  fireEvent.change(input, { target: { value: 'gi' } });
  fireEvent.change(input, { target: { value: 'git' } });
  await waitFor(() => {
    const searches = calls.filter((m) => (m as any)?.type === 'SEARCH');
    expect(searches).toHaveLength(1);
    expect(searches[0]).toMatchObject({ type: 'SEARCH', q: 'git', sessionId: 's1' });
  });
});

test('with results → shows the title + a link icon opening a new tab (the long url is hidden in the title/aria-label and does not take up tab-name space)', async () => {
  mockSend(() => [{ id: 't1', title: 'GitHub rất dài để kiểm tra tên tab không bị che', url: 'https://github.com/very/long/path/that/would/overflow/the/row' }]);
  render(<SearchBar sessionId="s1" />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'git' } });
  expect(await screen.findByText(/GitHub rất dài/)).toBeInTheDocument();
  const link = screen.getByRole('link', { name: 'https://github.com/very/long/path/that/would/overflow/the/row' });
  expect(link).toHaveAttribute('href', 'https://github.com/very/long/path/that/would/overflow/the/row');
  expect(link).toHaveAttribute('target', '_blank');
  expect(link.className).toContain('search-link');
  expect(link).not.toHaveTextContent(/github\.com/);
});

test('clicking the name (not the link) → onReveal(tabId, sessionId)', async () => {
  const onReveal = jest.fn();
  mockSend(() => [{ id: 't1', title: 'GitHub', url: 'https://github.com', sessionId: 's1', sessionName: 'S1' }]);
  render(<SearchBar sessionId="s1" onReveal={onReveal} />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'git' } });
  fireEvent.click(await screen.findByText('GitHub'));
  expect(onReveal).toHaveBeenCalledWith('t1', 's1');
});

test('with favIconUrl in the session → the img renders next to the title; without it → fallback letter', async () => {
  mockSend(() => [
    { id: 't1', title: 'GitHub', url: 'https://github.com' },
    { id: 't2', title: 'Prisma', url: 'https://prisma.io' },
  ]);
  const session = {
    id: 's1',
    name: 'S1',
    updatedAt: 0,
    groups: [
      {
        id: 'g1',
        name: 'G',
        tabs: [{ id: 't1', title: 'GitHub', url: 'https://github.com', groupId: 'g1', favIconUrl: 'https://github.com/fav.ico' }],
      },
    ],
  };
  render(<SearchBar sessionId="s1" session={session} />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'git' } });
  expect(await screen.findByText('GitHub')).toBeInTheDocument();
  const img = screen.getByAltText('favicon');
  expect(img.getAttribute('src')).toBe('https://github.com/fav.ico');
  expect(screen.getAllByText('P')).not.toHaveLength(0);
});

test('returning [] → shows the no-results message', async () => {
  mockSend(() => []);
  render(<SearchBar sessionId="s1" />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'xyz' } });
  expect(await screen.findByText(/không có kết quả/i)).toBeInTheDocument();
});

test('search fail → shows the error', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    void m;
    cb?.({ ok: false, error: 'backend-down' } as unknown as unknown);
    return true;
  });
  render(<SearchBar sessionId="s1" />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'git' } });
  expect(await screen.findByText(/lỗi/i)).toBeInTheDocument();
});

test('search failure with a code shows the translated cause, not the raw code', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    void m;
    cb?.({ ok: false, error: 'not-authenticated' } as unknown as unknown);
    return true;
  });
  render(<SearchBar sessionId="s1" />);
  const input = screen.getByRole('searchbox', { name: translate('vi', 'search.aria') });
  fireEvent.change(input, { target: { value: 'git' } });
  const line = await screen.findByText(
    translate('vi', 'search.failed', { error: translate('vi', 'error.notAuthenticated') }),
  );
  expect(line).not.toHaveTextContent('not-authenticated');
});

test('an empty query → sends no SEARCH and shows no dropdown', async () => {
  const send = jest.fn();
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(send);
  render(<SearchBar sessionId="s1" />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: '  ' } });
  await new Promise((r) => setTimeout(r, 400));
  expect(send).not.toHaveBeenCalled();
  expect(screen.queryByText(/không có kết quả/i)).not.toBeInTheDocument();
});

test('default scope stays the current session, with no time filter', async () => {
  const calls: unknown[] = [];
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    calls.push(m);
    cb?.({ ok: true, data: [] });
    return true;
  });
  render(<SearchBar sessionId="s1" />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'git' } });
  await waitFor(() => {
    const search = calls.find((m) => (m as any)?.type === 'SEARCH') as any;
    expect(search).toMatchObject({ q: 'git', sessionId: 's1' });
    expect(search.since).toBeUndefined();
    expect(search.until).toBeUndefined();
  });
});

test('switching the scope to All sessions drops sessionId from the message', async () => {
  const calls: unknown[] = [];
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    calls.push(m);
    cb?.({ ok: true, data: [] });
    return true;
  });
  render(<SearchBar sessionId="s1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Tất cả phiên' }));
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'git' } });
  await waitFor(() => {
    const search = calls.find((m) => (m as any)?.type === 'SEARCH') as any;
    expect(search).toMatchObject({ q: 'git' });
    expect(search.sessionId).toBeUndefined();
  });
});

test('a range selection sends since = now - N as an ISO string, keeping the session scope', async () => {
  const calls: unknown[] = [];
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    calls.push(m);
    cb?.({ ok: true, data: [] });
    return true;
  });
  render(<SearchBar sessionId="s1" />);
  fireEvent.change(screen.getByRole('combobox', { name: 'Lọc theo thời gian' }), {
    target: { value: '24h' },
  });
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'git' } });
  await waitFor(() => {
    const search = calls.find((m) => (m as any)?.type === 'SEARCH') as any;
    expect(typeof search.since).toBe('string');
    const sinceMs = new Date(search.since).getTime();
    expect(sinceMs).toBeGreaterThan(Date.now() - 24 * 3600_000 - 5_000);
    expect(sinceMs).toBeLessThanOrEqual(Date.now());
    expect(search.sessionId).toBe('s1');
  });
});

test('a cross-session result shows its session chip and its click calls onReveal(tabId, sessionId)', async () => {
  const onReveal = jest.fn();
  mockSend(() => [
    { id: 't9', title: 'Wiki', url: 'https://wiki.example.com', sessionId: 's2', sessionName: 'Research' },
  ]);
  // The chip only renders in the all-scope: in the session scope the backend
  // guarantees every hit belongs to the active session, so that path cannot
  // produce a cross-session row at all (spec P4-D1).
  render(<SearchBar sessionId="s1" onReveal={onReveal} />);
  fireEvent.click(screen.getByRole('button', { name: 'Tất cả phiên' }));
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'wiki' } });
  expect(await screen.findByText('Wiki')).toBeInTheDocument();
  expect(screen.getByText('Research')).toHaveClass('search-session');
  fireEvent.click(screen.getByText('Wiki'));
  expect(onReveal).toHaveBeenCalledWith('t9', 's2');
});

test('toggling the scope after results re-runs the search and applies the new response', async () => {
  // The guard used to compare the query text only, so re-running the effect with the
  // same q (scope or range toggled after results exist) sent a second SEARCH whose
  // response was then discarded as "stale" - the dropdown stuck on "Searching…" forever.
  let n = 0;
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    void m;
    n += 1;
    cb?.({ ok: true, data: [{ id: `t${n}`, title: n === 1 ? 'First' : 'Second', url: 'https://x.test' }] });
    return true;
  });
  render(<SearchBar sessionId="s1" />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'git' } });
  expect(await screen.findByText('First')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Tất cả phiên' }));
  expect(await screen.findByText('Second')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveClass('done');
});

test('clearing the query while a response is in flight drops the late response', async () => {
  // Same guard, other direction: a response for a query the user already cleared must
  // not repaint the dropdown with results the input no longer asks for.
  let respond: ((r: unknown) => void) | undefined;
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((_m: unknown, cb?: (r: unknown) => void) => {
    respond = cb;
    return true;
  });
  render(<SearchBar sessionId="s1" />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'git' } });
  await new Promise((r) => setTimeout(r, 300));
  expect(respond).toBeDefined();
  fireEvent.change(input, { target: { value: '' } });
  await act(async () => {
    respond!({ ok: true, data: [{ id: 'stale', title: 'Stale', url: 'https://stale.test' }] });
  });
  // act flushed the response chain synchronously: either it repainted the dropdown
  // (bug: the cleared query was not enough to reject it) or it never did (fix).
  expect(screen.queryByText('Stale')).not.toBeInTheDocument();
  expect(document.querySelector('.search-status')).toBeNull();
});

test('does not render an anchor link for non-http(s) URLs', async () => {
  mockSend(() => [{ id: 'bad', title: 'Bad Link', url: 'javascript:alert(1)' }]);
  render(<SearchBar sessionId="s1" />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'bad' } });
  expect(await screen.findByText('Bad Link')).toBeInTheDocument();
  expect(document.querySelector('a.search-link')).toBeNull();
});
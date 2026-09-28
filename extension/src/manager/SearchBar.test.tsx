import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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

test('clicking the name (not the link) → onReveal(tabId)', async () => {
  const onReveal = jest.fn();
  mockSend(() => [{ id: 't1', title: 'GitHub', url: 'https://github.com' }]);
  render(<SearchBar sessionId="s1" onReveal={onReveal} />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'git' } });
  fireEvent.click(await screen.findByText('GitHub'));
  expect(onReveal).toHaveBeenCalledWith('t1');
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
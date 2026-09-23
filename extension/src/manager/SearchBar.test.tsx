import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SearchBar } from './SearchBar';

function mockSend(impl: (m: unknown) => unknown) {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    cb?.({ ok: true, data: impl(m) } as unknown as unknown);
    return true;
  });
}

beforeEach(() => jest.clearAllMocks());

test('gõ nhanh → debounce chỉ gửi 1 SEARCH (không gửi từng ký tự)', async () => {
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

test('có kết quả → dropdown hiện title + url', async () => {
  mockSend(() => [{ title: 'GitHub', url: 'https://github.com' }]);
  render(<SearchBar sessionId="s1" />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'git' } });
  expect(await screen.findByText('GitHub')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'https://github.com' })).toHaveAttribute(
    'href',
    'https://github.com',
  );
});

test('trả [] → hiện "Không có kết quả"', async () => {
  mockSend(() => []);
  render(<SearchBar sessionId="s1" />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'xyz' } });
  expect(await screen.findByText(/không có kết quả/i)).toBeInTheDocument();
});

test('search fail → hiện lỗi', async () => {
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

test('rỗng query → không gửi SEARCH, không hiện dropdown', async () => {
  const send = jest.fn();
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(send);
  render(<SearchBar sessionId="s1" />);
  const input = screen.getByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: '  ' } });
  await new Promise((r) => setTimeout(r, 400));
  expect(send).not.toHaveBeenCalled();
  expect(screen.queryByText(/không có kết quả/i)).not.toBeInTheDocument();
});
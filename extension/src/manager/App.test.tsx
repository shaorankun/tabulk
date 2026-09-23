import { act, render, screen, fireEvent } from '@testing-library/react';
import { App } from './App';

const gChrome = (globalThis as Record<string, any>).chrome;

const session = {
  id: 's1',
  name: 'Dev Task',
  updatedAt: 1758412800000,
  groups: [
    {
      id: 'g1',
      name: 'Backend',
      tabs: [
        { id: 't1', title: 'MDN docs', url: 'https://developer.mozilla.org', groupId: 'g1' },
        { id: 't2', title: 'Closed tab', url: 'https://closed.example.com', groupId: 'g1' },
      ],
    },
  ],
};

let openUrls = ['https://developer.mozilla.org'];

const mockState = () => ({
  ok: true,
  data: {
    settings: {
      captureMode: 'auto',
      restoreStyle: 'native',
      snapshotIntervalSec: 60,
      apiBaseUrl: 'http://localhost:3000',
      onboardingDone: true,
    },
    bindings: [],
    openUrls,
    tokenPresent: true,
    dirty: false,
    sessions: [{ id: 's1', name: 'Dev Task', updatedAt: 1758412800000 }],
  },
});

beforeEach(() => {
  openUrls = ['https://developer.mozilla.org'];
  (gChrome.storage.onChanged.addListener as jest.Mock).mockClear();
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: mockState().data });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else cb?.({ ok: true });
    return true;
  });
});

test('drill-down: click group → tab list hiện (aria-expanded)', async () => {
  render(<App />);
  await screen.findByText('Backend');
  const btn = screen.getByRole('button', { name: /backend/i });
  expect(btn).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(btn);
  expect(btn).toHaveAttribute('aria-expanded', 'true');
  expect(await screen.findByText('MDN docs')).toBeInTheDocument();
});

test('tab có favIconUrl → img hiển thị; thiếu → fallback letter (chữ cái đầu title)', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: mockState().data });
    else if (msg.type === 'GET_SESSION')
      cb?.({
        ok: true,
        data: {
          ...session,
          groups: [
            {
              ...session.groups[0],
              tabs: [
                {
                  id: 't1',
                  title: 'MDN docs',
                  url: 'https://developer.mozilla.org',
                  groupId: 'g1',
                  favIconUrl: 'https://developer.mozilla.org/favicon.ico',
                },
                { id: 't2', title: 'Closed tab', url: 'https://closed.example.com', groupId: 'g1' },
              ],
            },
          ],
        },
      });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /backend/i }));
  const img = (await screen.findByAltText('favicon')) as HTMLImageElement;
  expect(img.src).toContain('developer.mozilla.org/favicon.ico');
  expect(screen.getByText('C')).toBeInTheDocument();
});

test('tab đang mở → ●, tab đã đóng-nhưng-lưu → ○ + aria-label', async () => {
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /backend/i }));
  expect(await screen.findByLabelText(/đang mở/i)).toBeInTheDocument();
  expect(screen.getByLabelText(/đã đóng.*đã lưu/i)).toBeInTheDocument();
});

test('logged-out → màn LoggedOut', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE')
      cb?.({ ok: true, data: { ...mockState().data, tokenPresent: false } });
    return true;
  });
  render(<App />);
  expect(await screen.findByText(/đăng nhập/i)).toBeInTheDocument();
});

test('đóng tab → storage.onChanged fire → manager gửi lại GET_STATE (không cần reload)', async () => {
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /backend/i }));
  expect(await screen.findByLabelText(/đang mở/i)).toBeInTheDocument();

  openUrls = [];
  const listener = (gChrome.storage.onChanged as any).addListener.mock.calls[0][0];
  await act(async () => {
    listener({ windowBindings: { newValue: [] } });
  });
  const getStateCalls = (gChrome.runtime.sendMessage as jest.Mock).mock.calls.filter(
    (c) => (c[0] as { type?: string }).type === 'GET_STATE',
  );
  expect(getStateCalls.length).toBeGreaterThanOrEqual(2);
  expect(screen.queryByLabelText(/đang mở/i)).not.toBeInTheDocument();
  expect((await screen.findAllByLabelText(/đã đóng.*đã lưu/i)).length).toBe(2);
});

test('lastSplitAt storage change → re-fetch GET_SESSION (session chi tiết refresh sau split)', async () => {
  render(<App />);
  await screen.findByText('Backend');
  (gChrome.runtime.sendMessage as jest.Mock).mockClear();
  const listener = (gChrome.storage.onChanged as any).addListener.mock.calls[0][0];
  await act(async () => {
    listener({ lastSplitAt: { newValue: 1700000000000 } });
  });
  const getSessionCalls = (gChrome.runtime.sendMessage as jest.Mock).mock.calls.filter(
    (c) => (c[0] as { type?: string }).type === 'GET_SESSION',
  );
  expect(getSessionCalls.length).toBeGreaterThan(0);
});

test('lastSplitAt không phải source của GET_SESSION (chang xảy ra từ setting khác)', async () => {
  render(<App />);
  await screen.findByText('Backend');
  (gChrome.runtime.sendMessage as jest.Mock).mockClear();
  const listener = (gChrome.storage.onChanged as any).addListener.mock.calls[0][0];
  await act(async () => {
    listener({ snapshotIntervalSec: { newValue: 120 } });
  });
  const getSessionCalls = (gChrome.runtime.sendMessage as jest.Mock).mock.calls.filter(
    (c) => (c[0] as { type?: string }).type === 'GET_SESSION',
  );
  expect(getSessionCalls.length).toBe(0);
});

test('unmount → removeListener được gọi (không rò rỉ listener)', async () => {
  const { unmount } = render(<App />);
  await screen.findByText('Backend');
  const removes = (gChrome.storage.onChanged as any).removeListener.mock.calls.length;
  unmount();
  expect((gChrome.storage.onChanged as any).removeListener.mock.calls.length).toBeGreaterThan(
    removes,
  );
});
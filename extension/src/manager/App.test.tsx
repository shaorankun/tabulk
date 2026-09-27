import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { I18nProvider } from '../shared/i18n/I18nProvider';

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

const twoSessionsState = () => ({
  ...mockState().data,
  currentWindowId: 1,
  bindings: [{ windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null }],
  sessions: [
    { id: 's1', name: 'Dev Task', updatedAt: 1758412800000, tabCount: 18, groupCount: 2 },
    { id: 's2', name: 'Research', updatedAt: 1758412800000, tabCount: 12, groupCount: 1 },
  ],
});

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
    keepUrls: ['https://closed.example.com'],
    tokenPresent: true,
    dirty: false,
    sessions: [{ id: 's1', name: 'Dev Task', updatedAt: 1758412800000 }],
  },
});

beforeEach(() => {
  document.body.querySelectorAll('[data-toast-root]').forEach((el) => el.remove());
  openUrls = ['https://developer.mozilla.org'];
  (gChrome.storage.onChanged.addListener as jest.Mock).mockClear();
  (gChrome.runtime.sendMessage as jest.Mock).mockClear().mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: mockState().data });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else cb?.({ ok: true });
    return true;
  });
});

test('drill-down: click group → tab list hiện (aria-expanded)', async () => {
  render(<App />);
  await screen.findByText('Backend');
  const btn = screen.getByRole('button', { name: /backend/i, expanded: false });
  expect(btn).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(btn);
  expect(btn).toHaveAttribute('aria-expanded', 'true');
  expect(await screen.findByText('MDN docs')).toBeInTheDocument();
});

test('bấm Sync now → dispatch CAPTURE_NOW (không phải SYNC_FLUSH), trong lúc chạy nút disabled hiện Syncing', async () => {
  let resolveCap: (r: unknown) => void = () => undefined;
  const cap = new Promise((r) => {
    resolveCap = r;
  });
  const calls: any[] = [];
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    calls.push(msg);
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: mockState().data });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'CAPTURE_NOW') cap.then((r) => cb?.(r));
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  const btn = await screen.findByRole('button', { name: /sync now/i });
  fireEvent.click(btn);
  expect(calls.some((m) => m.type === 'CAPTURE_NOW')).toBe(true);
  expect(calls.some((m) => m.type === 'SYNC_FLUSH')).toBe(false);
  const syncing = await screen.findByRole('button', { name: /syncing/i });
  expect(syncing).toBeDisabled();
  await act(async () => {
    resolveCap({ ok: true, data: { added: 1, duplicates: 0, total: 1 } });
  });
  expect(await screen.findByRole('button', { name: /sync now/i })).not.toBeDisabled();
  expect(document.body.querySelector('[data-toast-root] .toast')).toHaveTextContent(/đã đồng bộ/i);
});

test('meta line không hiện "undefined" khi session thiếu tabCount/groupCount', async () => {
  render(<App />);
  await screen.findByText('Backend');
  const meta = document.querySelector('.meta') as HTMLElement;
  expect(meta.textContent).not.toMatch(/undefined/i);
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
  fireEvent.click(await screen.findByRole('button', { name: /backend/i, expanded: false }));
  const img = (await screen.findByAltText('favicon')) as HTMLImageElement;
  expect(img.src).toContain('developer.mozilla.org/favicon.ico');
  expect(screen.getByText('C')).toBeInTheDocument();
});

test('tab đang mở → ●, tab đã đóng-nhưng-lưu → ○ + aria-label', async () => {
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /backend/i, expanded: false }));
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
  fireEvent.click(await screen.findByRole('button', { name: /backend/i, expanded: false }));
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

test('sessionTouchedAt storage change → re-fetch GET_SESSION (refresh sau split/sửa tab/delete)', async () => {
  render(<App />);
  await screen.findByText('Backend');
  (gChrome.runtime.sendMessage as jest.Mock).mockClear();
  const listener = (gChrome.storage.onChanged as any).addListener.mock.calls[0][0];
  await act(async () => {
    listener({ sessionTouchedAt: { newValue: 1700000000000 } });
  });
  const getSessionCalls = (gChrome.runtime.sendMessage as jest.Mock).mock.calls.filter(
    (c) => (c[0] as { type?: string }).type === 'GET_SESSION',
  );
  expect(getSessionCalls.length).toBeGreaterThan(0);
});

test('sessionTouchedAt không phải source của GET_SESSION (chang xảy ra từ setting khác)', async () => {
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

test('rail head chỉ có logo, KHÔNG còn icon "+" New session (chỉ giữ row text — khớp mock)', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  expect(screen.queryByTitle('New session')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /\+ new session/i })).toBeInTheDocument();
});

test('bấm Settings (gear) → mở SettingsPanel (Cài đặt)', async () => {
  render(<App />);
  await screen.findByText('Backend');
  expect(screen.queryByText(/cài đặt/i)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /settings/i }));
  expect(await screen.findByText(/cài đặt/i)).toBeInTheDocument();
});

test('xóa session → dialog custom hiện → Xóa → dispatch SESSION_DELETE rồi chuyển active sang session khác', async () => {
  const calls: unknown[] = [];
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    calls.push(msg);
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.click(screen.getByRole('button', { name: /delete session.*research/i }));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^xóa$/i }));
  expect(calls.some((m) => (m as any)?.type === 'SESSION_DELETE' && (m as any)?.id === 's2')).toBe(true);
});

test('xóa session → Hủy → không gửi SESSION_DELETE', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.click(screen.getByRole('button', { name: /delete session.*research/i }));
  fireEvent.click(screen.getByRole('button', { name: /hủy|cancel/i }));
  expect(gChrome.runtime.sendMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'SESSION_DELETE' }),
    expect.any(Function),
  );
});

test('open delete dialog, then switch language → title, message AND confirm label all follow', async () => {
  // The real App, behind a real provider: the dialog is opened in one language and the
  // language is changed while it is still on screen, which is reachable from the popup.
  await chrome.storage.sync.clear();
  await chrome.storage.sync.set({ settings: { lang: 'vi' } });
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else cb?.({ ok: true });
    return true;
  });
  render(
    <I18nProvider>
      <App />
    </I18nProvider>,
  );
  await screen.findByText('Dev Task');
  fireEvent.click(screen.getByRole('button', { name: /delete session.*research/i }));
  let dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByRole('heading')).toHaveTextContent('Xóa session?');
  expect(dialog.getByText(/Xóa session "Research" cùng 12 tab/)).toBeInTheDocument();
  expect(dialog.getByRole('button', { name: 'Xóa' })).toBeInTheDocument();

  await act(async () => {
    // mockStorage's set already dispatches to chrome.storage.onChanged, which is the only
    // channel the provider listens on, so no separate emitChange is needed.
    await chrome.storage.sync.set({ settings: { lang: 'en' } });
  });

  // All three come from the spec, so a spec built once in the click handler would leave the
  // title, the message and the confirm label Vietnamese while only Cancel moved.
  await waitFor(() =>
    expect(within(screen.getByRole('dialog')).getByRole('heading')).toHaveTextContent(
      'Delete session?',
    ),
  );
  dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText(/Delete session "Research" with 12 saved tabs/)).toBeInTheDocument();
  expect(dialog.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  expect(dialog.queryByRole('button', { name: 'Xóa' })).not.toBeInTheDocument();
  expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
});

test('đổi bound của window sang session khác → dispatch BIND_SESSION', async () => {
  const calls: unknown[] = [];
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    calls.push(msg);
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.click(screen.getByRole('button', { name: /bind.*research/i }));
  expect(calls.some((m) => (m as any)?.type === 'BIND_SESSION' && (m as any)?.sessionId === 's2')).toBe(true);
});

test('chưa có session → bấm tạo → SESSION_CREATE + GET_STATE lại (không fire-and-forget)', async () => {
  const calls: any[] = [];
  const emptyState = () => ({
    ...mockState().data,
    sessions: [],
  });
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    calls.push(msg);
    if (msg.type === 'GET_STATE') {
      const created = calls.some((m) => m.type === 'SESSION_CREATE');
      cb?.({ ok: true, data: created ? mockState().data : emptyState() });
    } else if (msg.type === 'SESSION_CREATE') cb?.({ ok: true, data: { id: 's1' } });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /tạo session/i }));
  expect(calls.some((m) => m.type === 'SESSION_CREATE')).toBe(true);
  await screen.findByText('Dev Task');
});

test('bấm nút Help (?) → hiện panel hướng dẫn; bấm lại → ẩn', async () => {
  render(<App />);
  await screen.findByText('Backend');
  const helpBtn = screen.getByRole('button', { name: /help/i });
  fireEvent.click(helpBtn);
  expect(screen.getByText('Hướng dẫn nhanh')).toBeInTheDocument();
  fireEvent.click(helpBtn);
  expect(screen.queryByText('Hướng dẫn nhanh')).not.toBeInTheDocument();
});

test('settings.theme=dark → html[data-theme="dark"]', async () => {
  const darkSettings = () => ({ ...mockState().data, settings: { ...mockState().data.settings, theme: 'dark' } });
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: darkSettings() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  expect(document.documentElement.dataset.theme).toBe('dark');
});

test('tab có url trong keepUrls → hiện toggle đang bật (aria-pressed)', async () => {
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /backend/i, expanded: false }));
  const btn = await screen.findByRole('button', { name: /bỏ giữ lại khi đóng/i });
  expect(btn).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getAllByRole('button', { name: /đóng.*giữ/i })).toHaveLength(1);
});

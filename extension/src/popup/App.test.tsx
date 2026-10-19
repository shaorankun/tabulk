import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { App } from './App';
import { chrome } from 'jest-chrome';

// The mocked state carries no `lang`, so these assertions describe the **default locale, vi** —
// the copy that actually ships. Several matchers here look English ("Sync now", "Bound session")
// only because those keys were already English in the pre-catalog UI and are deliberately kept
// vi === en (decisions.md H12/H15). The four labels that were translated on 2026-10-01 are pinned
// as exact Vietnamese strings rather than /i regexes, so a future copy edit has to be deliberate.

const state = (over: any = {}) => ({
  ok: true,
  data: {
    settings: {
      captureMode: 'auto',
      restoreStyle: 'native',
      snapshotIntervalSec: 60,
      apiBaseUrl: 'http://localhost:3000',
      onboardingDone: true,
      theme: 'system',
    },
    bindings: [{ windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: null }],
    openUrlsBySession: { s1: ['https://a.com'] },
    keepBySession: {},
    tokenPresent: false,
    currentWindowId: 1,
    dirty: true,
    sessions: [],
    ...over,
  },
});

beforeEach(() => {
  document.body.querySelectorAll('[data-toast-root]').forEach((el) => el.remove());
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: unknown, cb?: (r: unknown) => void) => {
    cb?.({ ok: true, data: { ...state().data } });
    return true;
  });
});

test('Sync Now has the primary class (the leading orange + higher than the other buttons — matches the mock)', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((_m: unknown, cb?: (r: unknown) => void) => {
    cb?.({ ok: true, data: { ...state().data, tokenPresent: true } });
    return true;
  });
  render(<App />);
  const syncBtn = await screen.findByRole('button', { name: /sync now/i });
  const otherBtn = screen.getByRole('button', { name: 'Khôi phục tab đã đóng' });
  expect(syncBtn.className).toContain('primary');
  expect(otherBtn.className).not.toContain('primary');
});

test('already bound → the "Bound session" section shows the name + count + a select to change the binding', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((_m: unknown, cb?: (r: unknown) => void) => {
    cb?.({
      ok: true,
      data: {
        ...state().data,
        tokenPresent: true,
        sessions: [
          { id: 's1', name: 'Dev task', updatedAt: 0, tabCount: 18, groupCount: 2 },
          { id: 's2', name: 'Research', updatedAt: 0, tabCount: 12, groupCount: 1 },
        ],
      },
    });
    return true;
  });
  render(<App />);
  const binding = await screen.findByText(/bound session/i);
  const section = binding.closest('.binding') as HTMLElement;
  expect(within(section).getByText('Dev task', { selector: '.name' })).toBeInTheDocument();
  expect(within(section).getByText('18 tabs')).toBeInTheDocument();
  expect(screen.getByLabelText(/change bound session/i)).toBeInTheDocument();
});

test('changing the bound session via the select → dispatches BIND_SESSION', async () => {
  const calls: unknown[] = [];
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    calls.push(m);
    cb?.({
      ok: true,
      data: {
        ...state().data,
        tokenPresent: true,
        sessions: [
          { id: 's1', name: 'Dev task', updatedAt: 0, tabCount: 18, groupCount: 2 },
          { id: 's2', name: 'Research', updatedAt: 0, tabCount: 12, groupCount: 1 },
        ],
      },
    });
    return true;
  });
  render(<App />);
  fireEvent.change(await screen.findByLabelText(/change bound session/i), { target: { value: 's2' } });
  await waitFor(() => {
    expect(calls.some((m) => (m as any)?.type === 'BIND_SESSION' && (m as any)?.sessionId === 's2')).toBe(true);
  });
});

test('session-list: the live bound session dot is lit and the other sessions are muted', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((_m: unknown, cb?: (r: unknown) => void) => {
    cb?.({
      ok: true,
      data: {
        ...state().data,
        tokenPresent: true,
        sessions: [
          { id: 's1', name: 'Dev task', updatedAt: 0, tabCount: 18, groupCount: 2 },
          { id: 's2', name: 'Research', updatedAt: 0, tabCount: 12, groupCount: 1 },
        ],
      },
    });
    return true;
  });
  render(<App />);
  await screen.findByRole('button', { name: /sync now/i });
  const list = document.querySelector('.session-list') as HTMLElement;
  const rows = list.querySelectorAll('.row');
  const dot = (i: number) => rows[i].querySelector('.dot') as HTMLElement;
  expect(dot(0).className).toContain('live');
  expect(dot(1).className).not.toContain('live');
});

test('not logged in → only AuthForm is shown', async () => {
  render(<App />);
  expect(await screen.findByLabelText('Địa chỉ email')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /sync now/i })).not.toBeInTheDocument();
});

test('logged in + dirty → shows the badge + 4 quick buttons', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((_m: unknown, cb?: (r: unknown) => void) => {
    cb?.({ ok: true, data: { ...state().data, tokenPresent: true } });
    return true;
  });
  render(<App />);
  expect(await screen.findByRole('button', { name: /sync now/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Khôi phục tab đã đóng' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Đóng & giữ' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Mở trang quản lý' })).toBeInTheDocument();
  expect(screen.getByText(/chưa sync/i)).toBeInTheDocument();
});

test('clicking Sync Now → dispatches CAPTURE_NOW', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((_m: unknown, cb?: (r: unknown) => void) => {
    cb?.({ ok: true, data: { ...state().data, tokenPresent: true } });
    return true;
  });
  render(<App />);
  const btn = await screen.findByRole('button', { name: /sync now/i });
  fireEvent.click(btn);
  await waitFor(() => {
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'CAPTURE_NOW' }),
      expect.any(Function),
    );
  });
  await waitFor(() => {
    expect(document.body.querySelector('[data-toast-root] .toast')).toHaveTextContent(/đã đồng bộ/i);
  });
});

test('clicking Sync Now → effect: the disabled button shows Syncing while CAPTURE_NOW is running', async () => {
  let resolveCap: (r: unknown) => void = () => undefined;
  const cap = new Promise((r) => {
    resolveCap = r;
  });
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    const typed = m as { type?: string };
    if (typed.type === 'CAPTURE_NOW') cap.then((r) => cb?.(r));
    else cb?.({ ok: true, data: { ...state().data, tokenPresent: true } });
    return true;
  });
  render(<App />);
  const btn = await screen.findByRole('button', { name: /sync now/i });
  fireEvent.click(btn);
  const syncing = await screen.findByRole('button', { name: /syncing/i });
  expect(syncing).toBeDisabled();
  await act(async () => {
    resolveCap({ ok: true });
  });
  expect(await screen.findByRole('button', { name: /sync now/i })).not.toBeDisabled();
});

test('clicking Sync Now fails (ok:false) → error toast', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    const typed = m as { type?: string };
    if (typed.type === 'CAPTURE_NOW') {
      cb?.({ ok: false, error: 'sync-failed' });
    } else if (typed.type === 'GET_STATE') {
      cb?.({ ok: true, data: { ...state().data, tokenPresent: true } });
    } else {
      cb?.({ ok: true, data: { ...state().data, tokenPresent: true } });
    }
    return true;
  });
  render(<App />);
  const btn = await screen.findByRole('button', { name: /sync now/i });
  fireEvent.click(btn);
  await waitFor(() => {
    const t = document.body.querySelector('[data-toast-root] .toast') as HTMLElement;
    expect(t).toBeInTheDocument();
    expect(t.className).toContain('toast--error');
    expect(t).toHaveTextContent(/sync thất bại|sync-failed/i);
  });
});

test('no binding + sessions exist → Sync Now binds to sessions[0] first, then CAPTURE_NOW', async () => {
  const calls: unknown[] = [];
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    calls.push(m);
    const typed = m as { type?: string };
    if (typed.type === 'BIND_SESSION') cb?.({ ok: true, data: { sessionId: 's1' } });
    else cb?.({ ok: true, data: { ...state().data, tokenPresent: true, bindings: [], sessions: [{ id: 's1', name: 'S1', updatedAt: 0 }] } });
    return true;
  });
  render(<App />);
  const btn = await screen.findByRole('button', { name: /sync now/i });
  fireEvent.click(btn);
  await waitFor(() => {
    const nonState = calls.filter((m) => (m as any)?.type !== 'GET_STATE');
    expect(nonState[0]).toEqual({ type: 'BIND_SESSION', sessionId: 's1' });
    expect(nonState[1]).toEqual({ type: 'CAPTURE_NOW' });
  });
});

test('no sessions at all → Sync Now creates a session, binds, then CAPTURE_NOW', async () => {
  const calls: unknown[] = [];
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    calls.push(m);
    const typed = m as { type?: string };
    if (typed.type === 'SESSION_CREATE') cb?.({ ok: true, data: { id: 'new1' } });
    else cb?.({ ok: true, data: { ...state().data, tokenPresent: true, bindings: [], sessions: [] } });
    return true;
  });
  render(<App />);
  const btn = await screen.findByRole('button', { name: /sync now/i });
  fireEvent.click(btn);
  await waitFor(() => {
    const nonState = calls.filter((m) => (m as any)?.type !== 'GET_STATE');
    expect(nonState[0]).toMatchObject({ type: 'SESSION_CREATE' });
    expect(nonState[1]).toEqual({ type: 'BIND_SESSION', sessionId: 'new1' });
    expect(nonState[2]).toEqual({ type: 'CAPTURE_NOW' });
  });
});

test('settings.theme=dark → html[data-theme="dark"] (the popup shares the theme)', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((_m: unknown, cb?: (r: unknown) => void) => {
    cb?.({ ok: true, data: { ...state().data, settings: { ...state().data.settings, theme: 'dark' } } });
    return true;
  });
  render(<App />);
  await screen.findByTestId('loading', { exact: false });
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'));
});
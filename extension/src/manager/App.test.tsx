import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { I18nProvider } from '../shared/i18n/I18nProvider';
import { translate } from '../shared/i18n/translate';
import { emitChange } from '../test/mockStorage';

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
    openUrlsBySession: { s1: openUrls },
    keepBySession: { s1: ['https://closed.example.com'] },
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

/**
 * Below the responsive breakpoint the rail is an overlay drawer instead of a column, because
 * 236px of permanent sidebar plus the topbar's min-content width overflowed a 400px window
 * (measured: 605px of content in a 385px viewport). These pin the behaviour jsdom can see;
 * the breakpoint itself and the resulting geometry are proved by the Playwright spec.
 */
describe('the session rail as a narrow-window drawer', () => {
  const toggle = () => screen.getByRole('button', { name: /danh sách phiên|rail/i });
  const rail = () => document.querySelector('.session-rail') as HTMLElement;

  const renderTwoSessions = async () => {
    (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
      if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
      else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
      else cb?.({ ok: true });
      return true;
    });
    render(<App />);
    await screen.findByText('Dev Task');
  };

  test('closed by default, and the toggle reports it', async () => {
    await renderTwoSessions();
    expect(rail()).not.toHaveClass('open');
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
  });

  test('the toggle opens and closes the rail', async () => {
    await renderTwoSessions();
    fireEvent.click(toggle());
    expect(rail()).toHaveClass('open');
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle());
    expect(rail()).not.toHaveClass('open');
  });

  test('picking a session closes the drawer, so the list the user chose is visible', async () => {
    await renderTwoSessions();
    fireEvent.click(toggle());
    fireEvent.click(within(rail()).getByText('Research').closest('button') as HTMLElement);
    // Selecting a session is the whole point of opening the rail; leaving it over the content
    // would cover the very list they just asked for.
    expect(rail()).not.toHaveClass('open');
  });

  test('Escape closes the drawer', async () => {
    await renderTwoSessions();
    fireEvent.click(toggle());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(rail()).not.toHaveClass('open');
  });

  test('a modal owns Escape, so the drawer is left alone', async () => {
    // Help and Settings are aria-modal focus traps. Escape there means "dismiss the dialog";
    // it must not also toggle a drawer hidden behind it. The dialog does close - that is the
    // Modal's own handler - which is what makes the rail surviving the interesting half.
    await renderTwoSessions();
    fireEvent.click(toggle());
    fireEvent.click(screen.getByRole('button', { name: 'Help' }));
    expect(document.querySelector('.modal')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.querySelector('.modal')).not.toBeInTheDocument();
    expect(rail()).toHaveClass('open');
  });

  test('the scrim is only mounted while the rail is open', async () => {
    await renderTwoSessions();
    expect(document.querySelector('.rail-scrim')).not.toBeInTheDocument();
    fireEvent.click(toggle());
    expect(document.querySelector('.rail-scrim')).toBeInTheDocument();
  });

  test('clicking the scrim closes the rail', async () => {
    await renderTwoSessions();
    fireEvent.click(toggle());
    fireEvent.click(document.querySelector('.rail-scrim')!);
    expect(rail()).not.toHaveClass('open');
  });
});

test('drill-down: clicking a group → the tab list appears (aria-expanded)', async () => {
  render(<App />);
  await screen.findByText('Backend');
  const btn = screen.getByRole('button', { name: /backend/i, expanded: false });
  expect(btn).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(btn);
  expect(btn).toHaveAttribute('aria-expanded', 'true');
  expect(await screen.findByText('MDN docs')).toBeInTheDocument();
});

test('clicking Sync now → dispatches CAPTURE_NOW (not SYNC_FLUSH), and the disabled button shows Syncing while it runs', async () => {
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

test('the meta line never shows "undefined" when the session lacks tabCount/groupCount', async () => {
  render(<App />);
  await screen.findByText('Backend');
  const meta = document.querySelector('.pick-strip') as HTMLElement;
  expect(meta.textContent).not.toMatch(/undefined/i);
});

test('a tab with favIconUrl → the img renders; without one → fallback letter (first letter of the title)', async () => {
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

test('an open tab → ●, a kept-closed tab → its own aria-label', async () => {
  // The fixture's closed tab is in keepUrls, so it is the kept state, not a plain closed one -
  // a plain closed tab still says "closed, saved" (pinned in TabRow.test.tsx).
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /backend/i, expanded: false }));
  expect(await screen.findByLabelText(/đang mở/i)).toBeInTheDocument();
  expect(screen.getByLabelText(/đã đóng.*vẫn giữ/i)).toBeInTheDocument();
});

test('logged-out → the LoggedOut screen', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE')
      cb?.({ ok: true, data: { ...mockState().data, tokenPresent: false } });
    return true;
  });
  render(<App />);
  expect(await screen.findByRole('link', { name: /đăng nhập/i })).toBeInTheDocument();
});

test('closing a tab → storage.onChanged fires → the manager sends GET_STATE again (no reload needed)', async () => {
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
  // MDN is closed and not kept, so it says "closed, saved"; the kept fixture tab keeps its label.
  expect((await screen.findAllByLabelText(/đã đóng.*đã lưu/i)).length).toBe(1);
  expect((await screen.findAllByLabelText(/đã đóng.*vẫn giữ/i)).length).toBe(1);
});

test('a sessionTouchedAt storage change → re-fetches GET_SESSION (refresh after split/tab edit/delete)', async () => {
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

test('a non-sessionTouchedAt change is not a GET_SESSION trigger (e.g. a setting change)', async () => {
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

test('ignores unrelated storage changes such as restoreCursor and savingsQueue', async () => {
  render(<App />);
  await screen.findByText('Backend');
  (gChrome.runtime.sendMessage as jest.Mock).mockClear();
  const listener = (gChrome.storage.onChanged as any).addListener.mock.calls[0][0];
  await act(async () => {
    listener({ restoreCursor: { newValue: {} } }, 'session');
    listener({ savingsQueue: { newValue: [] } }, 'local');
  });
  const getStateCalls = (gChrome.runtime.sendMessage as jest.Mock).mock.calls.filter(
    (c) => (c[0] as { type?: string }).type === 'GET_STATE',
  );
  expect(getStateCalls).toHaveLength(0);
});

test('unmount → removeListener is called (no listener leak)', async () => {
  const { unmount } = render(<App />);
  await screen.findByText('Backend');
  const removes = (gChrome.storage.onChanged as any).removeListener.mock.calls.length;
  unmount();
  expect((gChrome.storage.onChanged as any).removeListener.mock.calls.length).toBeGreaterThan(
    removes,
  );
});

test('the rail head has only the logo, with NO "+" New session icon (row text only — matches the mock)', async () => {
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

test('clicking the Settings gear → opens the SettingsPanel', async () => {
  render(<App />);
  await screen.findByText('Backend');
  expect(screen.queryByText(/cài đặt/i)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /settings/i }));
  expect(await screen.findByText(/cài đặt/i)).toBeInTheDocument();
});

test('clicking the wrench icon → opens the Maintenance panel', async () => {
  render(<App />);
  await screen.findByText('Backend');
  expect(screen.queryByText(/không tìm thấy tab trùng/i)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /bảo trì/i }));
  expect(await screen.findByText(/không tìm thấy tab trùng/i)).toBeInTheDocument();
  expect(screen.getByRole('dialog')).toBeInTheDocument();
});

test('deleting a session → the custom dialog appears → Delete → dispatches SESSION_DELETE then moves active to another session', async () => {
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

test('deleting the active session falls back to the remaining one instead of the ErrorState', async () => {
  let deleted = false;
  const remaining = {
    ...mockState().data,
    currentWindowId: 1,
    bindings: [],
    sessions: [{ id: 's2', name: 'Research', updatedAt: 1758412800000, tabCount: 12, groupCount: 1 }],
  };
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: deleted ? remaining : twoSessionsState() });
    else if (msg.type === 'GET_SESSION') {
      if (msg.sessionId === 's1') cb?.({ ok: false, error: 'session-not-found' });
      else cb?.({ ok: true, data: { ...session, id: 's2', name: 'Research' } });
    } else if (msg.type === 'SESSION_DELETE') {
      deleted = true;
      cb?.({ ok: true, data: { operationId: 'opS' } });
    } else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');

  fireEvent.click(screen.getByRole('button', { name: /delete session.*dev task/i }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^xóa$/i }));
  });

  // The delete refetch races the selection change; a dead id must never reach the detail fetch
  // and paint the ErrorState over the whole manager (this is what made the e2e flake).
  await waitFor(() => expect(document.querySelector('.error-state')).toBeNull());
  expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Research');
  expect(screen.queryByRole('heading', { level: 1, name: 'Dev Task' })).toBeNull();
});

test('a session delete offers Undo on the toast', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'SESSION_DELETE') cb?.({ ok: true, data: { operationId: 'opS' } });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.click(screen.getByRole('button', { name: /delete session.*research/i }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^xóa$/i }));
  });
  const undo = await screen.findByRole('button', { name: translate('vi', 'history.undo') });
  fireEvent.click(undo);
  expect(gChrome.runtime.sendMessage).toHaveBeenCalledWith(
    { type: 'OPERATION_UNDO', id: 'opS' },
    expect.any(Function),
  );
});

test('a failed session delete with no error code falls back to a real message, not undefined', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'SESSION_DELETE') cb?.({ ok: false });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.click(screen.getByRole('button', { name: /delete session.*research/i }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^xóa$/i }));
  });
  const t = document.body.querySelector('[data-toast-root] .toast') as HTMLElement;
  expect(t).toHaveTextContent(translate('vi', 'error.unknownMessage'));
  expect(t).not.toHaveTextContent('undefined');
});

test('deleting a session → Cancel → sends no SESSION_DELETE', async () => {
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

test('loading a session previews it, then sends LOAD_SESSION with the chosen strays', async () => {
  const calls: any[] = [];
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    calls.push(msg);
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'LOAD_PREVIEW')
      cb?.({
        ok: true,
        data: { targetName: 'Research', close: 2, open: 3, strays: 0, targetEmpty: true, alreadyLoaded: false },
      });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  // s1 is live, so the only Load button belongs to s2.
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'session.load') }));
  await screen.findByText(translate('vi', 'load.title'));
  // The rail's Load buttons share the dialog's confirm label in this locale, so scope to the dialog.
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: translate('vi', 'load.confirm') }),
  );
  await waitFor(() =>
    expect(
      calls.some((m) => m.type === 'LOAD_SESSION' && m.sessionId === 's2' && m.strays === 'merge'),
    ).toBe(true),
  );
});

test('a dormant session disables Activate but still allows Keep', async () => {
  // The base fixture has no binding, so every session is dormant.
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /backend/i, expanded: false }));
  expect((await screen.findAllByTitle(translate('vi', 'error.sessionNotLoaded'))).length).toBeGreaterThan(0);
  expect(screen.getByRole('button', { name: translate('vi', 'tab.keepOn') })).not.toBeDisabled();
});

test('selects the session loaded in this window when the binding changes', async () => {
  let bound = 's1';
  const sessionB = {
    id: 's2',
    name: 'Research',
    updatedAt: 1758412800000,
    groups: [
      {
        id: 'g2',
        name: 'Reading',
        tabs: [{ id: 'tb', title: 'Wiki', url: 'https://wiki.example.com', groupId: 'g2' }],
      },
    ],
  };
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE')
      cb?.({
        ok: true,
        data: {
          ...twoSessionsState(),
          bindings: [{ windowId: 1, sessionId: bound, dirty: false, lastSyncAt: null }],
        },
      });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: msg.sessionId === 's2' ? sessionB : session });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByRole('heading', { name: 'Dev Task' });

  bound = 's2';
  const listener = (gChrome.storage.onChanged as any).addListener.mock.calls[0][0];
  await act(async () => {
    listener({ windowBindings: { newValue: [] } });
  });
  expect(await screen.findByRole('heading', { name: 'Research' })).toBeInTheDocument();
});

test('no sessions yet → clicking create → SESSION_CREATE + GET_STATE again (not fire-and-forget)', async () => {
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

test('clicking the Help (?) button → shows the help panel; clicking again → hides it', async () => {
  render(<App />);
  await screen.findByText('Backend');
  const helpBtn = screen.getByRole('button', { name: /help/i });
  fireEvent.click(helpBtn);
  expect(screen.getByText('Hướng dẫn nhanh')).toBeInTheDocument();
  fireEvent.click(helpBtn);
  expect(screen.queryByText('Hướng dẫn nhanh')).not.toBeInTheDocument();
});

test('opens the History panel from the topbar', async () => {
  render(<App />);
  await screen.findByText('Backend');
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'history.openAria') }));
  await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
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

test('a tab whose url is in keepUrls → the toggle renders already on (aria-pressed)', async () => {
  // Bound so the row is live: the close-and-keep affordance only exists for a loaded session.
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /backend/i, expanded: false }));
  const btn = await screen.findByRole('button', { name: /bỏ giữ lại khi đóng/i });
  expect(btn).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getAllByRole('button', { name: /đóng.*giữ/i })).toHaveLength(1);
});

test('clicking a dormant search hit previews a load, then reveals after confirm (W17)', async () => {
  const redirect = {
    id: 'tb',
    title: 'Wiki',
    url: 'https://wiki.example.com',
    sessionId: 's2',
    sessionName: 'Research',
  };
  const sessionB = {
    id: 's2',
    name: 'Research',
    updatedAt: 1758412800000,
    groups: [
      {
        id: 'g2',
        name: 'Reading',
        tabs: [{ id: 'tb', title: 'Wiki', url: 'https://wiki.example.com', groupId: 'g2' }],
      },
    ],
  };
  const calls: any[] = [];
  // GET_SESSION answers per requested id, so the header really switches to Research only when
  // the reveal set activeId to s2 (returning sessionB for every id would make the pin vacuous).
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    calls.push(msg);
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: msg.sessionId === 's2' ? sessionB : session });
    else if (msg.type === 'SEARCH') cb?.({ ok: true, data: [redirect] });
    else if (msg.type === 'LOAD_PREVIEW')
      cb?.({
        ok: true,
        data: { targetName: 'Research', close: 0, open: 1, strays: 0, targetEmpty: false, alreadyLoaded: false },
      });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  const input = await screen.findByRole('searchbox', { name: translate('vi', 'search.aria') });
  fireEvent.change(input, { target: { value: 'wiki' } });
  fireEvent.click(await screen.findByText('Wiki'));

  // W17: a dormant hit previews the load and does not touch the window directly.
  await waitFor(() => expect(calls.some((m) => m.type === 'LOAD_PREVIEW' && m.sessionId === 's2')).toBe(true));
  expect(calls.some((m) => m.type === 'ACTIVATE_TAB')).toBe(false);

  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: translate('vi', 'load.confirm') }),
  );
  await waitFor(() => expect(calls.some((m) => m.type === 'LOAD_SESSION' && m.sessionId === 's2')).toBe(true));

  // The reveal fires only once the session is live: the owning group auto-expands and the row flashes.
  await waitFor(() => {
    const row = document.querySelector('[data-tab-id="tb"]');
    expect(row?.closest('.tab-row')?.classList.contains('flash')).toBe(true);
  });
  expect(await screen.findByRole('heading', { name: 'Research' })).toBeInTheDocument();
});

test('clicking a hit from a session that was deleted meanwhile keeps the current session', async () => {
  const ghost = { id: 'tghost', title: 'Ghost', url: 'https://ghost.example.com', sessionId: 'gone', sessionName: 'Deleted session' };
  // GET_STATE lists only s1, and GET_SESSION fails for 'gone' - the exact shape of a search
  // result whose session was deleted while the dropdown was still open.
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: mockState().data });
    else if (msg.type === 'GET_SESSION')
      cb?.(msg.sessionId === 'gone' ? { ok: false, error: 'session-not-found' } : { ok: true, data: session });
    else if (msg.type === 'SEARCH') cb?.({ ok: true, data: [ghost] });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  const input = await screen.findByRole('searchbox', { name: 'Tìm tab' });
  fireEvent.change(input, { target: { value: 'ghost' } });
  fireEvent.click(await screen.findByText('Ghost'));
  // The switch used to be unconditional: activeId went to the dead id, GET_SESSION failed,
  // and `error` replaced the whole manager with ErrorState - the user lost the screen they
  // were on because of a stale search row. The mock answers synchronously, so after one
  // short wait the terminal state (bug or fix) has already rendered.
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.getByRole('heading', { name: 'Dev Task' })).toBeInTheDocument();
  expect(screen.getByRole('searchbox')).toBeInTheDocument();
});

/**
 * The topbar has advertised a "Ctrl K" badge since 13dc0a6 with no handler behind it. These
 * make the badge true. Cmd on macOS reports the same physical chord as Ctrl, so both are
 * accepted rather than hardcoding one platform.
 */
describe('the Ctrl K badge is not a lie', () => {
  const openGroups = async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /backend/i, expanded: false }));
    return screen.getByRole('searchbox');
  };

  test('the badge names the key the user actually has', async () => {
    // The pin against the badge going back to being a hardcoded string: the handler has always
    // accepted both modifiers, so only the label was platform-blind.
    Object.defineProperty(globalThis.navigator, 'userAgentData', {
      value: { platform: 'macOS' },
      configurable: true,
    });
    render(<App />);
    await screen.findByText('Backend');
    expect(document.querySelector('.kbd')).toHaveTextContent('⌘ K');
    delete (globalThis.navigator as { userAgentData?: unknown }).userAgentData;
  });

  test('Ctrl+K moves focus into the search box', async () => {
    const search = await openGroups();
    expect(document.activeElement).not.toBe(search);
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(search);
  });

  test('Cmd+K does the same on macOS', async () => {
    const search = await openGroups();
    fireEvent.keyDown(document, { key: 'k', metaKey: true });
    expect(document.activeElement).toBe(search);
  });

  test('a bare "k" leaves focus alone', async () => {
    const search = await openGroups();
    fireEvent.keyDown(document, { key: 'k' });
    expect(document.activeElement).not.toBe(search);
  });

  test('it does not steal focus out of an open dialog', async () => {
    // A modal is a focus trap by contract: yanking focus to the topbar would put the user
    // back on the page behind it while the dialog still claims aria-modal.
    await openGroups();
    fireEvent.click(screen.getByRole('button', { name: /help/i }));
    expect(document.querySelector('.modal')).not.toBeNull();
    const before = document.activeElement;
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(before);
    expect(document.activeElement).not.toBe(screen.getByRole('searchbox'));
  });
});

test('Ctrl+P opens the palette, Enter runs the highlighted command, Escape closes it', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');

  // Not a dialog yet: the palette must not exist before the chord. The time-filter
  // select in SearchBar is a combobox too, so `role('combobox')` no longer means
  // "the palette input" - same trap the settings-modal test below already documents.
  expect(document.querySelector('.palette-input')).toBeNull();
  fireEvent.keyDown(document, { key: 'p', ctrlKey: true });
  await waitFor(() => expect(document.querySelector('.palette-input')).not.toBeNull());
  const input = document.querySelector('.palette-input') as HTMLInputElement;

  // Every session except the active one is offered, plus the actions. Scoped to the palette's
  // own list: SearchBar's time-filter select contributes <option>s of its own.
  const list = document.querySelector('.palette-list') as HTMLElement;
  expect(within(list).getAllByRole('option').length).toBeGreaterThan(5);

  // "focus search" hands the other chord to the topbar field. The query is the default locale's
  // copy, folded: the manager opens in Vietnamese, so an English "search in" would match nothing
  // and the palette would never close.
  fireEvent.change(input, { target: { value: 'tim trong phien' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(document.querySelector('.palette-input')).toBeNull());
  expect(document.querySelector('.topbar .search input')).toHaveFocus();

  // And Escape closes without running anything.
  fireEvent.keyDown(document, { key: 'p', ctrlKey: true });
  await waitFor(() => expect(document.querySelector('.palette-input')).not.toBeNull());
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(document.querySelector('.palette-input')).toBeNull());
});

test('the palette reaches the Maintenance panel through openMaintenance', async () => {
  render(<App />);
  await screen.findByText('Backend');
  fireEvent.keyDown(document, { key: 'p', ctrlKey: true });
  await waitFor(() => expect(document.querySelector('.palette-input')).not.toBeNull());
  const input = document.querySelector('.palette-input') as HTMLInputElement;
  // The vi label folds to "bao tri"; the key-returning unit fixture cannot check
  // folding, so this is the place the real copy meets the real matcher.
  fireEvent.change(input, { target: { value: 'bao tri' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(document.querySelector('.palette-input')).toBeNull());
  expect(await screen.findByText(/không tìm thấy tab trùng/i)).toBeInTheDocument();
});

test('Ctrl+P does not open a second dialog while the settings modal is up', async () => {
  render(<App />);
  await screen.findByText('Backend');
  // `manager.settings` is deliberately English in every locale, so the gear's accessible name is
  // "Settings" and not the settings dialog's own title, exactly like the pre-existing gear test
  // above.
  fireEvent.click(screen.getByRole('button', { name: /settings/i }));
  await screen.findByText(/cài đặt/i);
  fireEvent.keyDown(document, { key: 'p', ctrlKey: true });
  // Cannot use `getByRole('combobox')` here: SettingsPanel's <select>s have that role too, so the
  // query would match the open settings dialog and the assertion would pass for the wrong reason.
  expect(document.querySelector('.palette-input')).toBeNull();
});

test('the palette is deliberately unreachable with no sessions: that state owns its own actions', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: { ...twoSessionsState(), sessions: [] } });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  fireEvent.keyDown(document, { key: 'p', ctrlKey: true });
  expect(document.querySelector('.palette-input')).toBeNull();
});

describe('the client-side undo slot listener', () => {
  test('a fresh stale-archive clientHistory entry shows an Undo toast', async () => {
    render(<App />);
    await screen.findByText('Dev Task');
    act(() => {
      emitChange('session', {
        clientHistory: {
          oldValue: { entries: [], cursor: 0 },
          newValue: {
            entries: [{ id: 'e1', kind: 'stale-archive', tabIds: [1], tabs: [], createdAt: 0 }],
            cursor: 1,
          },
        },
      });
    });
    expect(
      await screen.findByRole('button', { name: translate('vi', 'history.undo') }),
    ).toBeInTheDocument();
  });

  test('a redo (an entry id already in oldValue) does not toast', async () => {
    render(<App />);
    await screen.findByText('Dev Task');
    act(() => {
      emitChange('session', {
        clientHistory: {
          oldValue: { entries: [{ id: 'e1' }] },
          newValue: {
            entries: [{ id: 'e1', kind: 'stale-archive', tabIds: [1], tabs: [], createdAt: 0 }],
            cursor: 1,
          },
        },
      });
    });
    expect(screen.queryByRole('button', { name: translate('vi', 'history.undo') })).toBeNull();
  });

  test('a fresh entry of another kind does not toast (P5c-D3: manager actions toast on their own surface)', async () => {
    render(<App />);
    await screen.findByText('Dev Task');
    act(() => {
      emitChange('session', {
        clientHistory: {
          oldValue: { entries: [], cursor: 0 },
          newValue: {
            entries: [{ id: 'e2', kind: 'dedupe-close', tabIds: [], tabs: [], createdAt: 0 }],
            cursor: 1,
          },
        },
      });
    });
    expect(screen.queryByRole('button', { name: translate('vi', 'history.undo') })).toBeNull();
  });
});

test('exporting a session downloads the worker file under the session name', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: mockState().data });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'EXPORT_SESSION') {
      cb?.({ ok: true, data: { filename: 'dev-task-2026-10-23.json', text: '{"k":1}' } });
    } else cb?.({ ok: true });
    return true;
  });
  const origCreate = (URL as any).createObjectURL;
  const origRevoke = (URL as any).revokeObjectURL;
  const createObjectURL = jest.fn(() => 'blob:fake');
  const revokeObjectURL = jest.fn();
  Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
  Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'session.export') }));

  await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
  const sent = (gChrome.runtime.sendMessage as jest.Mock).mock.calls
    .map((c: any[]) => c[0])
    .find((m: any) => m.type === 'EXPORT_SESSION');
  expect(sent).toEqual({ type: 'EXPORT_SESSION', id: 's1' });
  const anchor = click.mock.instances[0] as unknown as HTMLAnchorElement;
  expect(anchor.download).toBe('dev-task-2026-10-23.json');
  click.mockRestore();
  Object.defineProperty(URL, 'createObjectURL', { value: origCreate, configurable: true });
  Object.defineProperty(URL, 'revokeObjectURL', { value: origRevoke, configurable: true });
});
test('importing a file toasts the tab count and refetches the rail', async () => {
  let stateCalls = 0;
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') {
      stateCalls += 1;
      cb?.({ ok: true, data: mockState().data });
    } else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'IMPORT_SESSION') {
      cb?.({ ok: true, data: { id: 'new1', name: 'Imported', groupCount: 2, tabCount: 4 } });
    } else cb?.({ ok: true });
    return true;
  });

  render(<App />);
  await screen.findByText('Dev Task');
  const before = stateCalls;
  const file = new File(['{"format":"tabulk-session"}'], 'work.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: () => Promise.resolve('{"format":"tabulk-session"}') });
  fireEvent.change(document.querySelector('.import-input') as HTMLInputElement, {
    target: { files: [file] },
  });

  await waitFor(() => expect(stateCalls).toBeGreaterThan(before));
  const sent = (gChrome.runtime.sendMessage as jest.Mock).mock.calls
    .map((c: any[]) => c[0])
    .find((m: any) => m.type === 'IMPORT_SESSION');
  expect(sent).toEqual({ type: 'IMPORT_SESSION', text: '{"format":"tabulk-session"}' });
  expect(await screen.findByText(translate('vi', 'import.done', { tabs: 4 }))).toBeInTheDocument();
});

test('an oversized file is refused in the manager, before any message', async () => {
  render(<App />);
  await screen.findByText('Dev Task');
  const file = new File(['x'], 'huge.json', { type: 'application/json' });
  Object.defineProperty(file, 'size', { value: 10 * 1024 * 1024 + 1 });
  fireEvent.change(document.querySelector('.import-input') as HTMLInputElement, {
    target: { files: [file] },
  });
  expect((gChrome.runtime.sendMessage as jest.Mock).mock.calls
    .some((c: any[]) => c[0].type === 'IMPORT_SESSION')).toBe(false);
  expect(await screen.findByText(translate('vi', 'error.exportTooLarge'))).toBeInTheDocument();
});
test('Sort sends SORT_SESSION for the selected session and toasts the counts', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'SORT_SESSION') cb?.({ ok: true, data: { moved: 7, grouped: 2, strays: 1 } });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'layout.aria') }));
  fireEvent.click(screen.getByRole('menuitem', { name: translate('vi', 'layout.sort') }));
  await waitFor(() =>
    expect(gChrome.runtime.sendMessage).toHaveBeenCalledWith(
      { type: 'SORT_SESSION', sessionId: 's1' },
      expect.any(Function),
    ),
  );
  expect(
    await screen.findByText(translate('vi', 'sort.done', { tabs: 7, groups: 2 })),
  ).toBeTruthy();
});

test('a flat sort toasts the flat wording, not a group count of zero', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'SORT_SESSION')
      cb?.({ ok: true, data: { moved: 5, grouped: 0, strays: 0, style: 'flat' } });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'layout.aria') }));
  fireEvent.click(screen.getByRole('menuitem', { name: translate('vi', 'layout.sort') }));
  expect(
    await screen.findByText(translate('vi', 'sort.doneFlat', { tabs: 5 })),
  ).toBeTruthy();
});
test('the layout menu ungroups and groups the loaded window', async () => {
  const calls: any[] = [];
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    calls.push(msg);
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'SET_WINDOW_GROUPING')
      cb?.({
        ok: true,
        data:
          msg.mode === 'ungroup'
            ? { mode: 'ungroup', ungrouped: 3 }
            : { mode: 'group', moved: 3, grouped: 2, strays: 0 },
      });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  const trigger = screen.getByRole('button', { name: translate('vi', 'layout.aria') });

  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitem', { name: translate('vi', 'layout.ungroup') }));
  await screen.findByText(translate('vi', 'group.ungrouped', { tabs: 3 }));
  expect(calls.some((m) => m.type === 'SET_WINDOW_GROUPING' && m.mode === 'ungroup')).toBe(true);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');

  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitem', { name: translate('vi', 'layout.group') }));
  await screen.findByText(translate('vi', 'group.grouped', { tabs: 3, groups: 2 }));
  expect(calls.some((m) => m.type === 'SET_WINDOW_GROUPING' && m.mode === 'group')).toBe(true);
});

test('the layout menu closes on Escape without dispatching anything', async () => {
  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'layout.aria') }));
  expect(screen.getByRole('menu')).toBeTruthy();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
});

test('the layout menu closes on an outside click', async () => {
  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'layout.aria') }));
  expect(screen.getByRole('menu')).toBeTruthy();
  fireEvent.mouseDown(document.body);
  expect(screen.queryByRole('menu')).toBeNull();
});
const toastText = () => document.querySelector('.toast')?.textContent;

test('a refused sync from the topbar names the cause', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'CAPTURE_NOW') cb?.({ ok: false, error: 'no-session-binding' });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.click(screen.getByRole('button', { name: /sync now/i }));
  await waitFor(() =>
    expect(toastText()).toBe(translate('vi', 'error.noSessionBinding')),
  );
});

test('the palette sync action shows the cause too', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'CAPTURE_NOW') cb?.({ ok: false, error: 'not-authenticated' });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.keyDown(document, { key: 'p', ctrlKey: true });
  await waitFor(() => expect(document.querySelector('.palette-input')).not.toBeNull());
  const input = document.querySelector('.palette-input') as HTMLInputElement;
  fireEvent.change(input, { target: { value: 'sync' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() =>
    expect(toastText()).toBe(translate('vi', 'error.notAuthenticated')),
  );
});

test('a refused close-to-save from the palette says why instead of nothing', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'CLOSE_TO_SAVE') cb?.({ ok: false, error: 'window-gone' });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.keyDown(document, { key: 'p', ctrlKey: true });
  await waitFor(() => expect(document.querySelector('.palette-input')).not.toBeNull());
  const input = document.querySelector('.palette-input') as HTMLInputElement;
  fireEvent.change(input, { target: { value: 'giu' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(toastText()).toBe(translate('vi', 'error.windowGone')));
});

test('a refused new session from the palette says why', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'SESSION_CREATE') cb?.({ ok: false });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.keyDown(document, { key: 'p', ctrlKey: true });
  await waitFor(() => expect(document.querySelector('.palette-input')).not.toBeNull());
  const input = document.querySelector('.palette-input') as HTMLInputElement;
  fireEvent.change(input, { target: { value: 'session moi' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(toastText()).toBe(translate('vi', 'error.createFailed')));
});

test('a refused Show window from the load dialog names the cause', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'LOAD_PREVIEW')
      cb?.({
        ok: true,
        data: { targetName: 'Research', close: 0, open: 0, strays: 0, targetEmpty: true, alreadyLoaded: false, loadedInWindowId: 9 },
      });
    else if (msg.type === 'FOCUS_WINDOW') cb?.({ ok: false, error: 'window-gone' });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  const loadBtn = screen.getAllByRole('button', { name: translate('vi', 'session.load') })[0];
  fireEvent.click(loadBtn);
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: translate('vi', 'load.showWindow'),
    }),
  );
  await waitFor(() => expect(toastText()).toBe(translate('vi', 'error.windowGone')));
});
function savingsSummary(days = 30) {
  return {
    totalMb: 1536,
    todayMb: 800,
    last7Mb: 1536,
    firstEventAt: '2026-10-01T10:00:00.000Z',
    daily: Array.from({ length: days }, (_, i) => ({
      date: `2026-10-${String(i + 1).padStart(2, '0')}`,
      savedMb: i === days - 1 ? 800 : 0,
      closedMb: i === days - 1 ? 800 : 0,
      suspendedMb: 0,
      closed: i === days - 1 ? 1 : 0,
      suspended: 0,
      reversed: 0,
    })),
    topDomains: [{ domain: 'youtube.com', savedMb: 800, tabs: 3 }],
  };
}

function withSavings(state: unknown) {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: state });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'GET_SAVINGS') cb?.({ ok: true, data: savingsSummary(msg.days) });
    else cb?.({ ok: true });
    return true;
  });
}

describe('the savings view', () => {
  test('the topbar button shows the dashboard and toggles back', async () => {
    withSavings(mockState().data);
    render(<App />);
    await screen.findByText('Backend');
    const button = screen.getByRole('button', { name: translate('vi', 'savings.title') });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button);
    expect(await screen.findByText('1.5')).toBeInTheDocument();
    expect(button).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button);
    await waitFor(() => expect(document.querySelector('.savings-view')).toBeNull());
    expect(button).toHaveAttribute('aria-pressed', 'false');
  });

  test('selecting a session in the rail returns to the sessions view', async () => {
    withSavings(twoSessionsState());
    render(<App />);
    await screen.findByText('Dev Task');
    fireEvent.click(screen.getByRole('button', { name: translate('vi', 'savings.title') }));
    expect(await screen.findByText('1.5')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: translate('vi', 'manager.railToggleAria') }));
    const rail = document.querySelector('.session-rail') as HTMLElement;
    fireEvent.click(within(rail).getByText('Research').closest('button') as HTMLElement);
    await waitFor(() => expect(document.querySelector('.savings-view')).toBeNull());
    expect(screen.getByRole('button', { name: /backend/i, expanded: false })).toBeInTheDocument();
  });

  test('the palette opens the savings dashboard', async () => {
    withSavings(mockState().data);
    render(<App />);
    await screen.findByText('Backend');
    fireEvent.keyDown(document, { key: 'p', ctrlKey: true });
    await waitFor(() => expect(document.querySelector('.palette-input')).not.toBeNull());
    const input = document.querySelector('.palette-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'tiet kiem' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(document.querySelector('.palette-input')).toBeNull());
    expect(await screen.findByText('1.5')).toBeInTheDocument();
  });
});

test('the pick strip carries the active session and the topbar carries no destructive control', async () => {
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByRole('heading', { name: 'Dev Task' });
  const strip = document.querySelector('.pick-strip') as HTMLElement;
  expect(strip.querySelector('h1')).toHaveTextContent('Dev Task');
  expect(strip.textContent).toMatch(/18/);
  expect(strip.textContent).toMatch(/2/);
  const topbar = document.querySelector('.topbar') as HTMLElement;
  expect(within(topbar).queryByRole('button', { name: /delete session/i })).toBeNull();
});

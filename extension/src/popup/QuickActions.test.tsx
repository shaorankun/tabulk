import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QuickActions } from './QuickActions';
import { translate } from '../shared/i18n/translate';
import { chrome } from 'jest-chrome';

const state = {
  settings: {
    captureMode: 'auto', restoreStyle: 'native', snapshotIntervalSec: 60,
    apiBaseUrl: 'http://localhost:3000', onboardingDone: true, theme: 'system',
  },
  bindings: [{ windowId: 1, sessionId: 's1', dirty: false, lastSyncAt: null }],
  openUrlsBySession: {},
  keepBySession: {},
  tokenPresent: true,
  dirty: false,
  sessions: [{ id: 's1', name: 'S1', updatedAt: 0, tabCount: 1, groupCount: 1 }],
  currentWindowId: 1,
} as any;

const UNDO = translate('vi', 'history.undo');

beforeEach(() => {
  document.body.querySelectorAll('[data-toast-root]').forEach((el) => el.remove());
  (chrome.runtime.sendMessage as jest.Mock).mockClear();
});

test('Restore awaits the response and offers Undo that sends CLIENT_UNDO', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
    (msg: { type: string }, cb?: (r: unknown) => void) => {
      cb?.(msg.type === 'RESTORE' ? { ok: true, data: { created: 2 } } : { ok: true });
      return true;
    },
  );
  render(<QuickActions state={state} bound onSaveWindow={() => undefined} />);
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'popup.restoreMissing') }));
  const undo = await screen.findByRole('button', { name: UNDO });
  fireEvent.click(undo);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    { type: 'CLIENT_UNDO' },
    expect.any(Function),
  );
});

test('Close & keep awaits the response and toasts when it closed something', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
    (msg: { type: string }, cb?: (r: unknown) => void) => {
      cb?.(msg.type === 'CLOSE_TO_SAVE' ? { ok: true, data: { closed: 3 } } : { ok: true });
      return true;
    },
  );
  render(<QuickActions state={state} bound onSaveWindow={() => undefined} />);
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'popup.closeToSave') }));
  expect(await screen.findByRole('button', { name: UNDO })).toBeInTheDocument();
});

test('with no session in this window the live actions are disabled and Save this window appears', () => {
  const unbound = { ...state, bindings: [], openUrlsBySession: {} } as any;
  render(<QuickActions state={unbound} bound={false} onSaveWindow={() => undefined} />);
  const loadFirst = translate('vi', 'popup.loadFirst');
  for (const key of ['popup.syncNow', 'popup.restoreMissing', 'popup.closeToSave'] as const) {
    const btn = screen.getByRole('button', { name: translate('vi', key) });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('title', loadFirst);
  }
  expect(screen.getByRole('button', { name: translate('vi', 'popup.saveWindow') })).toBeInTheDocument();
});

test('Save this window sends SESSION_SAVE_WINDOW', async () => {
  let saved = 0;
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
    (_msg: { type: string }, cb?: (r: unknown) => void) => {
      cb?.({ ok: true, data: { sessionId: 'new1' } });
      return true;
    },
  );
  const unbound = { ...state, bindings: [], openUrlsBySession: {} } as any;
  render(<QuickActions state={unbound} bound={false} onSaveWindow={() => { saved++; }} />);
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'popup.saveWindow') }));
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    { type: 'SESSION_SAVE_WINDOW' },
    expect.any(Function),
  );
  await waitFor(() => expect(saved).toBe(1));
});

test('a refused sync names the cause instead of a bare "Sync failed"', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
    (_msg: { type: string }, cb?: (r: unknown) => void) => {
      cb?.({ ok: false, error: 'no-session-binding' });
      return true;
    },
  );
  render(<QuickActions state={state} bound onSaveWindow={() => undefined} />);
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'popup.syncNow') }));
  await waitFor(() =>
    expect(document.querySelector('.toast')?.textContent).toBe(
      translate('vi', 'error.noSessionBinding'),
    ),
  );
});

test('a refused restore says why nothing was restored and offers no Undo', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
    (_msg: { type: string }, cb?: (r: unknown) => void) => {
      cb?.({ ok: false, error: 'session-not-loaded' });
      return true;
    },
  );
  render(<QuickActions state={state} bound onSaveWindow={() => undefined} />);
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'popup.restoreMissing') }));
  await waitFor(() =>
    expect(document.querySelector('.toast')?.textContent).toBe(
      translate('vi', 'error.sessionNotLoaded'),
    ),
  );
  expect(document.querySelector('.toast button')).toBeFalsy();
});

test('a refused close-to-save says why, not just nothing', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
    (_msg: { type: string }, cb?: (r: unknown) => void) => {
      cb?.({ ok: false, error: 'window-gone' });
      return true;
    },
  );
  render(<QuickActions state={state} bound onSaveWindow={() => undefined} />);
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'popup.closeToSave') }));
  await waitFor(() =>
    expect(document.querySelector('.toast')?.textContent).toBe(translate('vi', 'error.windowGone')),
  );
});

test('a refused Save this window shows its own message', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
    (_msg: { type: string }, cb?: (r: unknown) => void) => {
      cb?.({ ok: false, error: 'no-tabs' });
      return true;
    },
  );
  const unbound = { ...state, bindings: [], openUrlsBySession: {} } as any;
  render(<QuickActions state={unbound} bound={false} onSaveWindow={() => undefined} />);
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'popup.saveWindow') }));
  await waitFor(() =>
    expect(document.querySelector('.toast')?.textContent).toBe(translate('vi', 'error.noTabs')),
  );
});
test('a Save this window failure without a code uses its own sentence', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
    (_msg: { type: string }, cb?: (r: unknown) => void) => {
      cb?.({ ok: false });
      return true;
    },
  );
  const unbound = { ...state, bindings: [], openUrlsBySession: {} } as any;
  render(<QuickActions state={unbound} bound={false} onSaveWindow={() => undefined} />);
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'popup.saveWindow') }));
  await waitFor(() =>
    expect(document.querySelector('.toast')?.textContent).toBe(
      translate('vi', 'popup.saveWindowFailed'),
    ),
  );
});
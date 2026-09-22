import { render, screen, fireEvent } from '@testing-library/react';
import { App } from './App';
import { chrome } from 'jest-chrome';

const state = (over: any = {}) => ({
  ok: true,
  data: {
    settings: {
      captureMode: 'auto',
      restoreStyle: 'native',
      snapshotIntervalSec: 60,
      apiBaseUrl: 'http://localhost:3000',
      onboardingDone: true,
    },
    bindings: [{ windowId: 1, sessionId: 's1', dirty: true, lastSyncAt: null }],
    openUrls: ['https://a.com'],
    tokenPresent: false,
    dirty: true,
    sessions: [],
    ...over,
  },
});

beforeEach(() => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: unknown, cb?: (r: unknown) => void) => {
    cb?.({ ok: true, data: { ...state().data } });
    return true;
  });
});

test('chưa login → chỉ thấy AuthForm', async () => {
  render(<App />);
  expect(await screen.findByLabelText(/email/i)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /sync now/i })).not.toBeInTheDocument();
});

test('đã login + dirty → hiện badge + 3 nút quick', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((_m: unknown, cb?: (r: unknown) => void) => {
    cb?.({ ok: true, data: { ...state().data, tokenPresent: true } });
    return true;
  });
  render(<App />);
  expect(await screen.findByRole('button', { name: /sync now/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /restore missing/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /close-to-save/i })).toBeInTheDocument();
  expect(screen.getByText(/chưa sync/i)).toBeInTheDocument();
});

test('bấm Sync Now → dispatch CAPTURE_NOW', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((_m: unknown, cb?: (r: unknown) => void) => {
    cb?.({ ok: true, data: { ...state().data, tokenPresent: true } });
    return true;
  });
  render(<App />);
  const btn = await screen.findByRole('button', { name: /sync now/i });
  fireEvent.click(btn);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'CAPTURE_NOW' }),
    expect.any(Function),
  );
});
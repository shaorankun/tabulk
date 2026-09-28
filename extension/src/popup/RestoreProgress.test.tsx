import { render, screen, fireEvent, act } from '@testing-library/react';
import { RestoreProgress } from './RestoreProgress';
import type { RestoreCursor } from '../shared/types';

const cursor: RestoreCursor = {
  sessionId: 's1',
  style: 'native',
  windowId: 1,
  groups: [{ backendGroupId: 'g1', name: 'G', colorIndex: 0, urls: [], titles: [] }],
  tabCursor: 12,
  total: 40,
  status: 'running',
};

const sessionStorage = (chrome.storage as any).session;

beforeEach(() => {
  (chrome.runtime.sendMessage as jest.Mock).mockClear();
  sessionStorage.get.mockResolvedValue({ restoreCursor: cursor });
});

test('restoreCursor → renders tabCursor/total as "12 / 40"', async () => {
  render(<RestoreProgress />);
  expect(await screen.findByText(/12 \/ 40/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /hủy/i })).toBeInTheDocument();
});

test('click Cancel → dispatch RESTORE_CANCEL', async () => {
  render(<RestoreProgress />);
  const btn = await screen.findByRole('button', { name: /hủy/i });
  fireEvent.click(btn);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'RESTORE_CANCEL' }),
    expect.any(Function),
  );
});

test('restoreCursor null → renders nothing', async () => {
  sessionStorage.get.mockResolvedValue({ restoreCursor: null });
  const { container } = render(<RestoreProgress />);
  await Promise.resolve();
  expect(container).toBeEmptyDOMElement();
});

test('subscribes to storage.onChanged → reacts when the cursor changes', async () => {
  render(<RestoreProgress />);
  const calls = (chrome.storage.onChanged.addListener as jest.Mock).mock.calls;
  const listener = calls[calls.length - 1][0];
  const updated: RestoreCursor = { ...cursor, tabCursor: 20, total: 40, status: 'running' };
  act(() => listener({ restoreCursor: { newValue: updated } }, 'session'));
  expect(await screen.findByText(/20 \/ 40/i)).toBeInTheDocument();
});
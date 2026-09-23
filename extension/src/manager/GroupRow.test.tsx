import { act, render, screen, fireEvent } from '@testing-library/react';
import { GroupRow } from './GroupRow';
import { chrome } from 'jest-chrome';

const group = {
  id: 'g1',
  name: 'Backend',
  tabs: [
    { id: 't1', title: 'MDN', url: 'https://developer.mozilla.org', groupId: 'g1' },
  ],
};

beforeEach(() => {
  (chrome.runtime.sendMessage as jest.Mock).mockClear();
  (window.confirm as unknown as jest.Mock) = jest.fn().mockReturnValue(true);
});

test('Close nút → confirm() rồi dispatch CLOSE_TO_SAVE {sessionId, groupId}', async () => {
  render(<GroupRow group={group} sessionId="s1" groups={[group]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /đóng tab đã sửa|close group|close/i }));
  expect(window.confirm).toHaveBeenCalled();
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'CLOSE_TO_SAVE', sessionId: 's1', groupId: 'g1' }),
    expect.any(Function),
  );
});

test('confirm() trả false → KHÔNG dispatch', async () => {
  (window.confirm as unknown as jest.Mock) = jest.fn().mockReturnValue(false);
  render(<GroupRow group={group} sessionId="s1" groups={[group]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /close/i }));
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});

test('Split nút → confirm() rồi dispatch GROUP_SPLIT {sessionId, groupId}', async () => {
  render(<GroupRow group={group} sessionId="s1" groups={[group]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /split|t.i t.ch|tự tách/i }));
  expect(window.confirm).toHaveBeenCalled();
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'GROUP_SPLIT', sessionId: 's1', groupId: 'g1' }),
    expect.any(Function),
  );
});

test('confirm() trả false → KHÔNG dispatch GROUP_SPLIT', async () => {
  (window.confirm as unknown as jest.Mock) = jest.fn().mockReturnValue(false);
  render(<GroupRow group={group} sessionId="s1" groups={[group]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /split|t.i t.ch|tự tách/i }));
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});

test('Split thất bại (ok:false) → alert(res.error) để user biết', async () => {
  (window.confirm as unknown as jest.Mock) = jest.fn().mockReturnValue(true);
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((_m: unknown, cb?: (r: unknown) => void) => {
    cb?.({ ok: false, error: 'http-409' });
    return true;
  });
  const alertSpy = jest.spyOn(window, 'alert').mockImplementation(() => {});
  render(<GroupRow group={group} sessionId="s1" groups={[group]} openUrls={[]} />);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /split|t.i t.ch|tự tách/i }));
  });
  expect(alertSpy).toHaveBeenCalledWith('http-409');
  alertSpy.mockRestore();
});
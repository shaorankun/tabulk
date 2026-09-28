import { render, screen, fireEvent } from '@testing-library/react';
import { SessionDetail } from './SessionDetail';
import { chrome } from 'jest-chrome';

const session = {
  id: 's1',
  name: 'Dev Task',
  updatedAt: 0,
  groups: [{ id: 'g1', name: 'Backend', tabs: [] }],
};

beforeEach(() => {
  (chrome.runtime.sendMessage as jest.Mock).mockClear();
});

test('the "+ Add group" button → input → Enter → GROUP_CREATE {sessionId, name}', () => {
  render(<SessionDetail session={session} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /thêm group|add group/i }));
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'Frontend' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'GROUP_CREATE', sessionId: 's1', name: 'Frontend' }),
    expect.any(Function),
  );
});

test('Esc → cancels and does not dispatch', () => {
  render(<SessionDetail session={session} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /thêm group|add group/i }));
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'X' } });
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});
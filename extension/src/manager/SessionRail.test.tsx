import { render, screen, fireEvent } from '@testing-library/react';
import { SessionRail } from './SessionRail';
import { chrome } from 'jest-chrome';

const sessions = [
  { id: 's1', name: 'Dev Task', updatedAt: 1, tabCount: 3, groupCount: 1 },
  { id: 's2', name: 'Research', updatedAt: 2, tabCount: 12, groupCount: 1 },
];

beforeEach(() => {
  (chrome.runtime.sendMessage as jest.Mock).mockClear();
});

test('click tên → input hiện, Enter → SESSION_RENAME {id, name}', () => {
  render(
    <SessionRail
      sessions={sessions}
      activeId="s1"
      liveSessionId={null}
      dirty={false}
      onSelect={jest.fn()}
      onCreated={jest.fn()}
      onDelete={jest.fn()}
      onBind={jest.fn()}
    />,
  );
  fireEvent.click(screen.getByText('Dev Task'));
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'Dev New' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'SESSION_RENAME', id: 's1', name: 'Dev New' }),
    expect.any(Function),
  );
});

test('Esc → hủy, KHÔNG dispatch', () => {
  render(
    <SessionRail
      sessions={sessions}
      activeId="s1"
      liveSessionId={null}
      dirty={false}
      onSelect={jest.fn()}
      onCreated={jest.fn()}
      onDelete={jest.fn()}
      onBind={jest.fn()}
    />,
  );
  fireEvent.click(screen.getByText('Dev Task'));
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'X' } });
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});

test('name rỗng Enter → KHÔNG dispatch', () => {
  render(
    <SessionRail
      sessions={sessions}
      activeId="s1"
      liveSessionId={null}
      dirty={false}
      onSelect={jest.fn()}
      onCreated={jest.fn()}
      onDelete={jest.fn()}
      onBind={jest.fn()}
    />,
  );
  fireEvent.click(screen.getByText('Dev Task'));
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: '  ' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});
import { render, screen, fireEvent } from '@testing-library/react';
import { TabRow } from './TabRow';
import { chrome } from 'jest-chrome';

const groups = [
  { id: 'g1', name: 'Backend', tabs: [] },
  { id: 'g2', name: 'Frontend', tabs: [] },
];

const tab = { id: 't1', title: 'MDN', url: 'https://developer.mozilla.org', groupId: 'g1' };

beforeEach(() => {
  (chrome.runtime.sendMessage as jest.Mock).mockClear();
});

test('changing the move-to select target dispatches TAB_MOVE {id, groupId}', async () => {
  render(<TabRow tab={tab} open={false} groupId="g1" groups={groups} />);
  fireEvent.change(screen.getByLabelText('Move tab to group'), { target: { value: 'g2' } });
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'TAB_MOVE', id: 't1', groupId: 'g2' }),
    expect.any(Function),
  );
});

test('picking the current group does NOT dispatch', async () => {
  render(<TabRow tab={tab} open={true} groupId="g1" groups={groups} />);
  fireEvent.change(screen.getByLabelText('Move tab to group'), { target: { value: 'g1' } });
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});

test('renders the select only when there is more than 1 group', async () => {
  render(<TabRow tab={tab} open={false} groupId="g1" groups={[groups[0]]} />);
  expect(screen.queryByLabelText('Move tab to group')).not.toBeInTheDocument();
});

test('moving → a checkbox appears next to the tab, clicking it → onCheck called with tab.id', () => {
  const onCheck = jest.fn();
  render(
    <TabRow tab={tab} open={false} groupId="g1" groups={groups} moving checked={false} onCheck={onCheck} />,
  );
  const cb = screen.getByRole('checkbox', { name: 'MDN' });
  expect(cb).toBeInTheDocument();
  fireEvent.click(cb);
  expect(onCheck).toHaveBeenCalledWith('t1');
});

test('not moving → no checkbox', () => {
  render(<TabRow tab={tab} open={false} groupId="g1" groups={groups} />);
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
});

test('keep=true → toggle has aria-pressed=true + class keep; clicking → TAB_KEEP keep=false', () => {
  render(<TabRow tab={tab} open={true} groupId="g1" groups={groups} keep />);
  const toggle = screen.getByRole('button', { name: /bỏ giữ lại khi đóng/gi }) as HTMLButtonElement;
  expect(toggle).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('MDN').closest('.tab-row')).toHaveClass('keep');
  fireEvent.click(toggle);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'TAB_KEEP', url: tab.url, keep: false }),
    expect.any(Function),
  );
});

test('keep=false → clicking the toggle sends TAB_KEEP keep=true', () => {
  render(<TabRow tab={tab} open={false} groupId="g1" groups={groups} keep={false} />);
  fireEvent.click(screen.getByRole('button', { name: /giữ lại khi đóng/gi }));
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'TAB_KEEP', url: tab.url, keep: true }),
    expect.any(Function),
  );
});

test('open=true → renders the close-and-keep button and sends TAB_CLOSE_KEEP when clicked', () => {
  render(<TabRow tab={tab} open={true} groupId="g1" groups={groups} />);
  fireEvent.click(screen.getByRole('button', { name: /đóng.*giữ/gi }));
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'TAB_CLOSE_KEEP', url: tab.url }),
    expect.any(Function),
  );
});

test('open=false → has NO close-and-keep button but still shows Restore tab', () => {
  render(<TabRow tab={tab} open={false} groupId="g1" groups={groups} />);
  expect(screen.queryByRole('button', { name: /đóng.*giữ/gi })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /restore tab/i })).toBeInTheDocument();
});

test('keep + closed → the dot is neither muted nor inline-styled (CSS .tab-row.keep .dot supplies the accent)', () => {
  render(<TabRow tab={tab} open={false} keep groupId="g1" groups={groups} />);
  const dot = screen.getByLabelText('đã đóng, đã lưu');
  expect(dot).not.toHaveClass('muted');
  expect(dot).not.toHaveAttribute('style');
});

test('closed without keep → the dot is muted', () => {
  render(<TabRow tab={tab} open={false} keep={false} groupId="g1" groups={groups} />);
  const dot = screen.getByLabelText('đã đóng, đã lưu');
  expect(dot).toHaveClass('muted');
});
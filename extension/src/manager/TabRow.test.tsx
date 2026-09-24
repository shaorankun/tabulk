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

test('select "Di chuyển" → dispatch TAB_MOVE {id, groupId} khi đổi target', async () => {
  render(<TabRow tab={tab} open={false} groupId="g1" groups={groups} />);
  fireEvent.change(screen.getByLabelText('Move tab to group'), { target: { value: 'g2' } });
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'TAB_MOVE', id: 't1', groupId: 'g2' }),
    expect.any(Function),
  );
});

test('chọn đúng group hiện tại → KHÔNG dispatch', async () => {
  render(<TabRow tab={tab} open={true} groupId="g1" groups={groups} />);
  fireEvent.change(screen.getByLabelText('Move tab to group'), { target: { value: 'g1' } });
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});

test('chỉ render select khi có > 1 group', async () => {
  render(<TabRow tab={tab} open={false} groupId="g1" groups={[groups[0]]} />);
  expect(screen.queryByLabelText('Move tab to group')).not.toBeInTheDocument();
});

test('moving → checkbox hiện cạnh tab, bấm → onCheck gọi với tab.id', () => {
  const onCheck = jest.fn();
  render(
    <TabRow tab={tab} open={false} groupId="g1" groups={groups} moving checked={false} onCheck={onCheck} />,
  );
  const cb = screen.getByRole('checkbox', { name: 'MDN' });
  expect(cb).toBeInTheDocument();
  fireEvent.click(cb);
  expect(onCheck).toHaveBeenCalledWith('t1');
});

test('không moving → không có checkbox', () => {
  render(<TabRow tab={tab} open={false} groupId="g1" groups={groups} />);
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
});
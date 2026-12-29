import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { GroupRow } from './GroupRow';
import { translate } from '../shared/i18n/translate';
import { chrome } from 'jest-chrome';

const g1 = {
  id: 'g1',
  name: 'Backend',
  tabs: [
    { id: 't1', title: 'MDN', url: 'https://developer.mozilla.org', groupId: 'g1' },
    { id: 't2', title: 'Prisma', url: 'https://prisma.io', groupId: 'g1' },
  ],
};
const g2 = { id: 'g2', name: 'Frontend', tabs: [], groupId: undefined };

function lastMsg() {
  const calls = (chrome.runtime.sendMessage as jest.Mock).mock.calls;
  return calls[calls.length - 1][0] as { type: string };
}

beforeEach(() => {
  (chrome.runtime.sendMessage as jest.Mock).mockClear();
  document.body.querySelectorAll('[data-toast-root]').forEach((el) => el.remove());
});

test('Close button → the custom dialog appears → confirming → CLOSE_TO_SAVE', async () => {
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /đóng tab đã sửa|close group|close/i }));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /đóng để lưu/i }));
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'CLOSE_TO_SAVE', sessionId: 's1', groupId: 'g1' }),
    expect.any(Function),
  );
});

test('Close → Cancel → does NOT dispatch', () => {
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /close/i }));
  fireEvent.click(screen.getByRole('button', { name: /hủy|cancel/i }));
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});

test('Restore button dispatches RESTORE scoped to this groupId', () => {
  render(<GroupRow group={g1} sessionId="s1" groups={[g1, g2]} openUrls={[]} live />);
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'group.restoreAria') }));
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    { type: 'RESTORE', sessionId: 's1', mode: 'missing', groupId: 'g1' },
    expect.any(Function),
  );
});

test('a dormant session disables Close and Restore but leaves Split and Delete usable', () => {
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} live={false} />);
  const windowActions = screen.getAllByRole('button', {
    name: translate('vi', 'error.sessionNotLoaded'),
  });
  expect(windowActions).toHaveLength(2);
  windowActions.forEach((b) => expect(b).toBeDisabled());
  expect(screen.getByRole('button', { name: translate('vi', 'group.splitAria') })).not.toBeDisabled();
  expect(screen.getByRole('button', { name: translate('vi', 'group.deleteAria') })).not.toBeDisabled();
});

test('Split button → dialog → confirming → GROUP_SPLIT + a toast showing the mode', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    void m;
    cb?.({ ok: true, data: { session: {}, mode: 'ai', groupsCreated: 2 } });
    return true;
  });
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /split|t.i t.ch|tự tách/i }));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /tách/i }));
  });
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'GROUP_SPLIT', sessionId: 's1', groupId: 'g1' }),
    expect.any(Function),
  );
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(document.body.querySelector('[data-toast-root] .toast')).toHaveTextContent(/đã tách → 2 nhóm/i);
  expect(document.body.querySelector('[data-toast-root] .toast')).toHaveTextContent(/\(AI\)/i);
});

test('Split with keyword mode → the toast says "keyword" (not AI)', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    void m;
    cb?.({ ok: true, data: { session: {}, mode: 'keyword', groupsCreated: 1 } });
    return true;
  });
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /split|t.i t.ch|tự tách/i }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /tách/i }));
  });
  const t = document.body.querySelector('[data-toast-root] .toast');
  expect(t).toHaveTextContent(/đã tách → 1 nhóm/i);
  expect(t).toHaveTextContent(/keyword/i);
  expect(t).not.toHaveTextContent(/\(AI\)/);
});

test('a Split response with no mode → the toast has NO mode suffix (never guesses keyword)', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    void m;
    cb?.({ ok: true, data: {} });
    return true;
  });
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /split|t.i t.ch|tự tách/i }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /tách/i }));
  });
  const t = document.body.querySelector('[data-toast-root] .toast') as HTMLElement;
  expect(t).toHaveTextContent(/đã tách → 1 nhóm/i);
  expect(t).not.toHaveTextContent(/keyword/i);
  expect(t).not.toHaveTextContent(/\(AI\)/);
});

test('a failed Split (ok:false) → error toast and NO window.alert', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    if ((m as { type: string }).type === 'GROUP_SPLIT') {
      cb?.({ ok: false, error: 'http-409' });
    } else {
      cb?.({ ok: true });
    }
    return true;
  });
  const alertSpy = jest.spyOn(window, 'alert').mockImplementation(() => {});
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /split|t.i t.ch|tự tách/i }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /tách/i }));
  });
  expect(alertSpy).not.toHaveBeenCalled();
  const t = document.body.querySelector('[data-toast-root] .toast') as HTMLElement;
  expect(t.className).toContain('toast--error');
  expect(t).toHaveTextContent(/http-409|không thể/i);
  alertSpy.mockRestore();
});

test('split failure with a code shows the translated cause, not the raw code', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    if ((m as { type: string }).type === 'GROUP_SPLIT') {
      cb?.({ ok: false, error: 'not-authenticated' });
    } else {
      cb?.({ ok: true });
    }
    return true;
  });
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /split|t.i t.ch|tự tách/i }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /tách/i }));
  });
  const t = document.body.querySelector('[data-toast-root] .toast') as HTMLElement;
  expect(t).toHaveTextContent(translate('vi', 'error.notAuthenticated'));
  // The specific cause is the whole value here: the generic split message would hide it.
  expect(t).not.toHaveTextContent('not-authenticated');
  expect(t).not.toHaveTextContent(translate('vi', 'error.splitFailed'));
});

test('split failure with no code falls back to the generic message', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    if ((m as { type: string }).type === 'GROUP_SPLIT') {
      cb?.({ ok: false });
    } else {
      cb?.({ ok: true });
    }
    return true;
  });
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /split|t.i t.ch|tự tách/i }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /tách/i }));
  });
  expect(document.body.querySelector('[data-toast-root] .toast')).toHaveTextContent(
    translate('vi', 'error.splitFailed'),
  );
});

test('offers Undo on the split-success toast', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    if ((m as { type: string }).type === 'GROUP_SPLIT') {
      cb?.({ ok: true, data: { session: { id: 's1' }, mode: 'ai', groupsCreated: 2, operationId: 'opSplit' } });
    } else {
      cb?.({ ok: true });
    }
    return true;
  });
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /split|t.i t.ch|tự tách/i }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /tách/i }));
  });
  const undo = await screen.findByRole('button', { name: translate('vi', 'history.undo') });
  fireEvent.click(undo);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    { type: 'OPERATION_UNDO', id: 'opSplit' },
    expect.any(Function),
  );
});

test('the Split dialog shows the "into several topic-based groups" copy', async () => {
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /split|t.i t.ch|tự tách/i }));
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveTextContent(/nhiều nhóm theo chủ đề/i);
  expect(dialog).toHaveTextContent(/tách group "Backend"/i);
});

test('Delete group → dialog → confirming → GROUP_DELETE', () => {
  // One of the two tabs is open in the window: only that url travels, because only it has a
  // live copy to close (W18).
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[g1.tabs[0].url]} />);
  fireEvent.click(screen.getByRole('button', { name: /delete group/i }));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /xóa group/i }));
  expect(lastMsg()).toEqual(
    expect.objectContaining({
      type: 'GROUP_DELETE',
      id: 'g1',
      sessionId: 's1',
      urls: ['https://developer.mozilla.org'],
    }),
  );
});

test('offers Undo on the group-delete toast', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    if ((m as { type: string }).type === 'GROUP_DELETE') cb?.({ ok: true, data: { operationId: 'opG' } });
    else cb?.({ ok: true });
    return true;
  });
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[g1.tabs[1].url]} />);
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'group.deleteAria') }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: translate('vi', 'group.deleteConfirmLabel') }));
  });
  const undo = await screen.findByRole('button', { name: translate('vi', 'history.undo') });
  fireEvent.click(undo);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    { type: 'OPERATION_UNDO', id: 'opG' },
    expect.any(Function),
  );
  // W18: confirming the delete closed the group's open tabs, so a successful undo reopens them.
  await waitFor(() =>
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      {
        type: 'RESTORE_TABS',
        urls: ['https://prisma.io'],
        sessionId: 's1',
      },
      expect.any(Function),
    ),
  );
});

test('clicking the group name → inline input, Enter → GROUP_RENAME', () => {
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} />);
  fireEvent.click(screen.getByText('Backend'));
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'Backend v2' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(lastMsg()).toEqual(expect.objectContaining({ type: 'GROUP_RENAME', id: 'g1', name: 'Backend v2' }));
});

test('Esc while renaming → does NOT dispatch GROUP_RENAME', () => {
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} />);
  fireEvent.click(screen.getByText('Backend'));
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'X' } });
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});

test('Move to … turns on move mode → the group opens itself and a checkbox appears in each TabRow → picking 2 + a target group → TAB_MOVE', () => {
  render(<GroupRow group={g1} sessionId="s1" groups={[g1, g2]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /move.*to|chuyển.*group/i }));
  expect(screen.getByLabelText('MDN')).toBeInTheDocument();
  expect(screen.getByLabelText('Prisma')).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('MDN'));
  fireEvent.click(screen.getByLabelText('Prisma'));
  fireEvent.change(screen.getByLabelText(/chọn group đích/i), { target: { value: 'g2' } });
  fireEvent.click(screen.getByRole('button', { name: /move \d+ tab/i }));
  expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(2);
  const types = (chrome.runtime.sendMessage as jest.Mock).mock.calls.map((c) => c[0]);
  expect(types).toEqual([
    expect.objectContaining({ type: 'TAB_MOVE', id: 't1', groupId: 'g2' }),
    expect.objectContaining({ type: 'TAB_MOVE', id: 't2', groupId: 'g2' }),
  ]);
});

test('Move off → the checked tabs are cleared', () => {
  render(<GroupRow group={g1} sessionId="s1" groups={[g1, g2]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /move.*to|chuyển.*group/i }));
  fireEvent.click(screen.getByLabelText('MDN'));
  fireEvent.click(screen.getByRole('button', { name: /move.*to|chuyển.*group/i }));
  fireEvent.click(screen.getByRole('button', { name: /move.*to|chuyển.*group/i }));
  expect(screen.getByRole('button', { name: /move 0 tab/i })).toBeDisabled();
});

test('a revealTabId belonging to this group → auto-opens 2 lists and flashes that tab', async () => {
  Element.prototype.scrollIntoView = jest.fn();
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} revealTabId="t1" revealNonce={1} />);
  await screen.findByText('MDN');
  const row = screen.getByText('MDN').closest('.tab-row') as HTMLElement;
  expect(row).toHaveClass('flash');
  expect(row.getAttribute('data-tab-id')).toBe('t1');
});

test('a revealTabId outside this group → does not open the wrong one', () => {
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} revealTabId="nope" revealNonce={1} />);
  expect(screen.queryByText('MDN')).not.toBeInTheDocument();
});

/* The swatch is the only place the manager shows which Chrome colour a group will get, and it was a
 * hardcoded accent hex: every group wore the same colour regardless of its id, and the value ignored
 * the theme because it was an inline constant rather than a token.
 *
 * These tests mock the shared rule because jsdom cannot observe the result otherwise. cssstyle 16.7
 * drops a var() reference from every colour property it parses - the shorthand and the longhand
 * alike - so the inline style comes back empty and there is nothing left to assert. What is provable
 * here is the wiring: whatever the shared rule returns is what reaches the DOM, which is exactly the
 * part that regressed. The real token names are pinned in tabGroupColor.test.ts, and that the token
 * resolves to a real colour in a real browser is the job of e2e/manager.spec.ts. */

jest.mock('../shared/tabGroupColor', () => ({
  CHROME_GROUP_COLORS: ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'],
  groupColorIndex: jest.fn(() => 4),
  groupSwatchVar: jest.fn(() => 'rgb(1, 2, 3)'),
}));

const groupColorIndex = jest.requireMock('../shared/tabGroupColor').groupColorIndex as jest.Mock;
const groupSwatchVar = jest.requireMock('../shared/tabGroupColor').groupSwatchVar as jest.Mock;

beforeEach(() => {
  groupColorIndex.mockReturnValue(4);
  groupSwatchVar.mockReturnValue('rgb(1, 2, 3)');
});

function swatchBackgrounds() {
  return [...document.querySelectorAll('.swatch')].map((el) => (el as HTMLElement).style.background);
}

test('the swatch colour is whatever the shared rule returns, not a literal in the JSX', () => {
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} />);
  expect(groupColorIndex).toHaveBeenCalledWith('g1');
  expect(groupSwatchVar).toHaveBeenCalledWith(4);
  expect(swatchBackgrounds()).toEqual(['rgb(1, 2, 3)']);
});

test('two groups go through the rule separately, so they can differ', () => {
  groupColorIndex.mockImplementation((id: string) => (id === 'g1' ? 2 : 3));
  groupSwatchVar.mockImplementation((i: number) => `rgb(1, ${i}, 3)`);
  render(
    <>
      <GroupRow group={g1} sessionId="s1" groups={[g1, g2]} openUrls={[]} />
      <GroupRow group={g2} sessionId="s1" groups={[g1, g2]} openUrls={[]} />
    </>,
  );
  expect(swatchBackgrounds()).toEqual(['rgb(1, 2, 3)', 'rgb(1, 3, 3)']);
});

test('expanding the group does not change its swatch', () => {
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[]} />);
  const collapsed = swatchBackgrounds()[0];
  expect(collapsed).not.toBe('');
  // The name span opens the rename input and stops propagation, so the accordion toggle has to be
  // clicked on the title row itself.
  fireEvent.click(document.querySelector('.group-title') as HTMLElement);
  expect(screen.getByText('MDN')).toBeInTheDocument();
  expect(swatchBackgrounds()[0]).toBe(collapsed);
});

test('a failed group delete with no error code falls back to a real message, not undefined', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((m: unknown, cb?: (r: unknown) => void) => {
    if ((m as { type: string }).type === 'GROUP_DELETE') cb?.({ ok: false });
    else cb?.({ ok: true });
    return true;
  });
  render(<GroupRow group={g1} sessionId="s1" groups={[g1]} openUrls={[g1.tabs[1].url]} />);
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'group.deleteAria') }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: translate('vi', 'group.deleteConfirmLabel') }));
  });
  const t = document.body.querySelector('[data-toast-root] .toast') as HTMLElement;
  expect(t).toHaveTextContent(translate('vi', 'error.splitFailed'));
  expect(t).not.toHaveTextContent('undefined');
});

const orderGroup = {
  id: 'g1',
  name: 'Work',
  tabs: [
    { id: 'a', title: 'A', url: 'https://a.com', groupId: 'g1' },
    { id: 'b', title: 'B', url: 'https://b.com', groupId: 'g1' },
    { id: 'c', title: 'C', url: 'https://c.com', groupId: 'g1' },
  ],
};

test('dragging a tab onto another row sends the recomputed id order', async () => {
  render(<GroupRow group={orderGroup} sessionId="s1" groups={[orderGroup]} openUrls={[]} />);
  // The name label starts a rename and stops propagation, so expand through the header row.
  fireEvent.click(document.querySelector('.group-title') as HTMLElement);

  const rowC = document.querySelector('[data-tab-id="c"]') as HTMLElement;
  const rowA = document.querySelector('[data-tab-id="a"]') as HTMLElement;

  fireEvent.dragStart(rowC.querySelector('.drag-handle') as HTMLElement, {
    dataTransfer: { setData: jest.fn(), effectAllowed: '' },
  });
  // clientY below zero, because jsdom's getBoundingClientRect is all zeros: any value >= 0
  // would read as the lower half and the drop would land *after* row A instead of before it.
  fireEvent.dragOver(rowA, { dataTransfer: { dropEffect: '' }, clientY: -1 });
  fireEvent.drop(rowA, { dataTransfer: { getData: () => 'c', dropEffect: '' }, clientY: -1 });

  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    { type: 'GROUP_ORDER', groupId: 'g1', tabIds: ['c', 'a', 'b'] },
    expect.any(Function),
  );
});

test("dropping a tab on its own lower half sends nothing", () => {
  render(<GroupRow group={orderGroup} sessionId="s1" groups={[orderGroup]} openUrls={[]} />);
  fireEvent.click(document.querySelector('.group-title') as HTMLElement);

  const rowB = document.querySelector('[data-tab-id="b"]') as HTMLElement;
  fireEvent(rowB.querySelector('.drag-handle') as HTMLElement, mouseAt('dragstart', 0));
  // jsdom reports a zero-height rect, so any positive clientY is the lower half.
  fireEvent(rowB, mouseAt('drop', 999, { dataTransfer: { getData: () => 'b' } }));

  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});

test('dropping a tab back into its own slot sends nothing', async () => {
  const two = {
    id: 'g1',
    name: 'Work',
    tabs: [
      { id: 'a', title: 'A', url: 'https://a.com', groupId: 'g1' },
      { id: 'b', title: 'B', url: 'https://b.com', groupId: 'g1' },
    ],
  };
  render(<GroupRow group={two} sessionId="s1" groups={[two]} openUrls={[]} />);
  fireEvent.click(document.querySelector('.group-title') as HTMLElement);

  const rowB = document.querySelector('[data-tab-id="b"]') as HTMLElement;
  fireEvent.dragStart(rowB.querySelector('.drag-handle') as HTMLElement, {
    dataTransfer: { setData: jest.fn(), effectAllowed: '' },
  });
  // Dropping a tab onto its own row's upper half: the resulting index equals the current one.
  fireEvent.drop(rowB, { dataTransfer: { getData: () => 'b' }, clientY: -1 });

  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});

test('dragging a tab onto an empty group appends it there', () => {
  const one = {
    id: 'g1',
    name: 'One',
    tabs: [{ id: 'a', title: 'A', url: 'https://a.com', groupId: 'g1' }],
  };
  const empty = { id: 'g2', name: 'Empty', tabs: [] };
  render(<GroupRow group={one} sessionId="s1" groups={[one, empty]} openUrls={[]} />);
  render(<GroupRow group={empty} sessionId="s1" groups={[one, empty]} openUrls={[]} />);
  const headers = document.querySelectorAll('.group-title');
  fireEvent.click(headers[0]);
  fireEvent.click(headers[1]);
  (chrome.runtime.sendMessage as jest.Mock).mockClear();

  const handleA = document.querySelector('[data-tab-id="a"] .drag-handle') as HTMLElement;
  fireEvent(handleA, mouseAt('dragstart', 0));
  const list = document.querySelectorAll('.tab-list');
  fireEvent(list[list.length - 1], mouseAt('drop', 0, { dataTransfer: { getData: () => 'a' } }));

  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    { type: 'TAB_MOVE', id: 'a', groupId: 'g2', position: 0 },
    expect.any(Function),
  );
});

test('dragging a tab downward lands before the row it was dropped on', async () => {
  render(<GroupRow group={orderGroup} sessionId="s1" groups={[orderGroup]} openUrls={[]} />);
  fireEvent.click(document.querySelector('.group-title') as HTMLElement);

  const rowA = document.querySelector('[data-tab-id="a"]') as HTMLElement;
  const rowC = document.querySelector('[data-tab-id="c"]') as HTMLElement;

  fireEvent.dragStart(rowA.querySelector('.drag-handle') as HTMLElement, {
    dataTransfer: { setData: jest.fn(), effectAllowed: '' },
  });
  fireEvent.dragOver(rowC, { dataTransfer: { dropEffect: '' }, clientY: -1 });
  fireEvent.drop(rowC, { dataTransfer: { getData: () => 'a', dropEffect: '' }, clientY: -1 });

  // Without the `- 1` for a downward move this reads ['b', 'c', 'a']: the tab jumps past the
  // row it was dropped on, which is exactly the off-by-one this case exists to pin.
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    { type: 'GROUP_ORDER', groupId: 'g1', tabIds: ['b', 'a', 'c'] },
    expect.any(Function),
  );
});

// jsdom ships no DragEvent, so fireEvent.dragOver/drop cannot carry `clientY` (it is dropped
// from the init). A MouseEvent does carry it, and React reads `clientY` off the native event,
// so the two drag events are dispatched as real MouseEvents with a hand-attached dataTransfer.
function mouseAt(type: string, clientY: number, extra: Record<string, unknown> = {}) {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
  for (const [k, v] of Object.entries(extra)) Object.defineProperty(ev, k, { value: v });
  return ev;
}

test('dragging a tab onto another group sends TAB_MOVE with the drop index', async () => {
  const one = {
    id: 'g1',
    name: 'One',
    tabs: [
      { id: 'a', title: 'A', url: 'https://a.com', groupId: 'g1' },
      { id: 'b', title: 'B', url: 'https://b.com', groupId: 'g1' },
    ],
  };
  const two = {
    id: 'g2',
    name: 'Two',
    tabs: [
      { id: 'x', title: 'X', url: 'https://x.com', groupId: 'g2' },
      { id: 'y', title: 'Y', url: 'https://y.com', groupId: 'g2' },
    ],
  };
  render(<GroupRow group={one} sessionId="s1" groups={[one, two]} openUrls={[]} />);
  render(<GroupRow group={two} sessionId="s1" groups={[one, two]} openUrls={[]} />);
  const headers = document.querySelectorAll('.group-title');
  fireEvent.click(headers[0]);
  fireEvent.click(headers[1]);
  (chrome.runtime.sendMessage as jest.Mock).mockClear();

  const handleB = document.querySelector('[data-tab-id="b"] .drag-handle') as HTMLElement;
  const rowY = document.querySelector('[data-tab-id="y"]') as HTMLElement;
  fireEvent.dragStart(handleB, { dataTransfer: { setData: jest.fn(), effectAllowed: '' } });
  // Lower half of Y: insert after it -> index 2 in the target group.
  fireEvent(rowY, mouseAt('dragover', 999, { dataTransfer: { dropEffect: '' } }));
  fireEvent(rowY, mouseAt('drop', 999, { dataTransfer: { getData: () => 'b' } }));

  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    { type: 'TAB_MOVE', id: 'b', groupId: 'g2', position: 2 },
    expect.any(Function),
  );
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'GROUP_ORDER' }),
    expect.any(Function),
  );
});

test('a keydown inside the header does not toggle the group', () => {
  render(<GroupRow group={orderGroup} sessionId="s1" groups={[orderGroup]} openUrls={[]} />);
  const header = document.querySelector('.group-title') as HTMLElement;
  fireEvent.click(header);
  (chrome.runtime.sendMessage as jest.Mock).mockClear();

  // The header is role=button and its action buttons live inside it, so a bubbled keydown must
  // not be read as "activate the accordion": that cancels the button's own Enter/Space.
  fireEvent.keyDown(
    screen.getByRole('button', { name: translate('vi', 'group.sortAria') }),
    { key: 'Enter' },
  );

  expect(header.getAttribute('aria-expanded')).toBe('true');
});

test('typing a space in the rename input does not toggle the group', () => {
  render(<GroupRow group={orderGroup} sessionId="s1" groups={[orderGroup]} openUrls={[]} />);
  const header = document.querySelector('.group-title') as HTMLElement;
  fireEvent.click(header);
  fireEvent.click(document.querySelector('.group-name-label') as HTMLElement);
  const input = document.querySelector('.group-title input') as HTMLInputElement;

  fireEvent.keyDown(input, { key: ' ' });

  expect(input).toBeInTheDocument();
  expect(header.getAttribute('aria-expanded')).toBe('true');
});

test('Sort sends the domain-sorted id list and is hidden for a single-tab group', async () => {
  const mixed = {
    id: 'g1',
    name: 'Mixed',
    tabs: [
      { id: 'a1', title: 'a1', url: 'https://a.com/1', groupId: 'g1' },
      { id: 'b1', title: 'b1', url: 'https://b.com/1', groupId: 'g1' },
      { id: 'a2', title: 'a2', url: 'https://a.com/2', groupId: 'g1' },
    ],
  };
  render(<GroupRow group={mixed} sessionId="s1" groups={[mixed]} openUrls={[]} />);

  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'group.sortAria') }));

  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    { type: 'GROUP_ORDER', groupId: 'g1', tabIds: ['a1', 'a2', 'b1'] },
    expect.any(Function),
  );

  const one = { id: 'g2', name: 'Only', tabs: [mixed.tabs[0]] };
  render(<GroupRow group={one} sessionId="s1" groups={[one]} openUrls={[]} />);
  expect(
    screen.getAllByRole('button', { name: translate('vi', 'group.sortAria') }),
  ).toHaveLength(1);
});
test('a refused batch move says why once, not once per tab', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
    (m: unknown, cb?: (r: unknown) => void) => {
      cb?.((m as { type?: string }).type === 'TAB_MOVE' ? { ok: false } : { ok: true });
      return true;
    },
  );
  render(<GroupRow group={g1} sessionId="s1" groups={[g1, g2]} openUrls={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /move.*to|chuy?n.*group/i }));
  for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
  fireEvent.click(screen.getByRole('button', { name: /move \d+ tab/i }));
  await waitFor(() =>
    expect(document.querySelector('.toast')?.textContent).toBe(
      translate('vi', 'error.moveFailed'),
    ),
  );
  expect(document.querySelectorAll('.toast')).toHaveLength(1);
});
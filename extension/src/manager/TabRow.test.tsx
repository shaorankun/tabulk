import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TabRow } from './TabRow';
import { translate } from '../shared/i18n/translate';
import { chrome } from 'jest-chrome';

const groups = [
  { id: 'g1', name: 'Backend', tabs: [] },
  { id: 'g2', name: 'Frontend', tabs: [] },
];

const tab = { id: 't1', title: 'MDN', url: 'https://developer.mozilla.org', groupId: 'g1' };

beforeEach(() => {
  (chrome.runtime.sendMessage as jest.Mock).mockClear();
  document.body.querySelectorAll('[data-toast-root]').forEach((el) => el.remove());
});

test('changing the move-to select target dispatches TAB_MOVE {id, groupId}', async () => {
  render(<TabRow sessionId="s1" tab={tab} open={false} groupId="g1" groups={groups} />);
  fireEvent.change(screen.getByLabelText('Move tab to group'), { target: { value: 'g2' } });
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'TAB_MOVE', id: 't1', groupId: 'g2' }),
    expect.any(Function),
  );
});

test('picking the current group does NOT dispatch', async () => {
  render(<TabRow sessionId="s1" tab={tab} open={true} groupId="g1" groups={groups} />);
  fireEvent.change(screen.getByLabelText('Move tab to group'), { target: { value: 'g1' } });
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});

test('renders the select only when there is more than 1 group', async () => {
  render(<TabRow sessionId="s1" tab={tab} open={false} groupId="g1" groups={[groups[0]]} />);
  expect(screen.queryByLabelText('Move tab to group')).not.toBeInTheDocument();
});

test('moving → a checkbox appears next to the tab, clicking it → onCheck called with tab.id', () => {
  const onCheck = jest.fn();
  render(
        <TabRow sessionId="s1" tab={tab} open={false} groupId="g1" groups={groups} moving checked={false} onCheck={onCheck} />,
  );
  const cb = screen.getByRole('checkbox', { name: 'MDN' });
  expect(cb).toBeInTheDocument();
  fireEvent.click(cb);
  expect(onCheck).toHaveBeenCalledWith('t1');
});

test('not moving → no checkbox', () => {
  render(<TabRow sessionId="s1" tab={tab} open={false} groupId="g1" groups={groups} />);
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
});

test('keep=true → toggle has aria-pressed=true + class keep; clicking → TAB_KEEP keep=false', () => {
  render(<TabRow sessionId="s1" tab={tab} open={true} groupId="g1" groups={groups} keep />);
  const toggle = screen.getByRole('button', { name: /bỏ giữ lại khi đóng/gi }) as HTMLButtonElement;
  expect(toggle).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('MDN').closest('.tab-row')).toHaveClass('keep');
  fireEvent.click(toggle);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'TAB_KEEP', url: tab.url, keep: false, sessionId: 's1' }),
    expect.any(Function),
  );
});

test('keep=false → clicking the toggle sends TAB_KEEP keep=true', () => {
  render(<TabRow sessionId="s1" tab={tab} open={false} groupId="g1" groups={groups} keep={false} />);
  fireEvent.click(screen.getByRole('button', { name: /giữ lại khi đóng/gi }));
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'TAB_KEEP', url: tab.url, keep: true, sessionId: 's1' }),
    expect.any(Function),
  );
});

test('open=true → renders the close-and-keep button and sends TAB_CLOSE_KEEP when clicked', () => {
  render(<TabRow sessionId="s1" tab={tab} open={true} groupId="g1" groups={groups} />);
  fireEvent.click(screen.getByRole('button', { name: /đóng.*giữ/gi }));
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'TAB_CLOSE_KEEP', url: tab.url, sessionId: 's1' }),
    expect.any(Function),
  );
});

test('open=false → has NO close-and-keep button but still shows Restore tab', () => {
  render(<TabRow sessionId="s1" tab={tab} open={false} groupId="g1" groups={groups} />);
  expect(screen.queryByRole('button', { name: /đóng.*giữ/gi })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /restore tab/i })).toBeInTheDocument();
});

test('closed + keep → the dot carries the keep class, so it is not mistakable for an open or a plain-closed tab', () => {
  // The close-and-keep dot used to be coloured with --accent, the same orange as a live tab, so
  // the two states were indistinguishable. The state now lives on the dot itself (`.dot.keep`),
  // not on the row, because a row-level rule also matched an open tab and overrode `.dot.live`.
  const { container } = render(<TabRow sessionId="s1" tab={tab} open={false} keep groupId="g1" groups={groups} />);
  const dot = container.querySelector('.dot')!;
  expect(dot).toHaveClass('keep');
  expect(dot).not.toHaveClass('muted');
  expect(dot).not.toHaveClass('live');
  expect(dot).toHaveAttribute('aria-label', 'đã đóng, vẫn giữ');
});

test('open + keep → the dot still reads live: an open tab outranks its keep flag', () => {
  const { container } = render(<TabRow sessionId="s1" tab={tab} open={true} keep groupId="g1" groups={groups} />);
  const dot = container.querySelector('.dot')!;
  expect(dot).toHaveClass('live');
  expect(dot).not.toHaveClass('keep');
});

test('closed without keep → the dot is muted', () => {
  const { container } = render(<TabRow sessionId="s1" tab={tab} open={false} keep={false} groupId="g1" groups={groups} />);
  expect(container.querySelector('.dot')).toHaveClass('muted');
});

/**
 * Clicking a tab title is the manager's "take me there" gesture: the user is looking at a list
 * of 200 saved tabs and wants the one they just spotted, not a description of it. The tests
 * below assert on the default context's locale, which is Vietnamese (I18nProvider's fallback),
 * matching the surrounding tests in this file.
 */
describe('clicking the tab title', () => {
  const titleButton = () => screen.getByRole('button', { name: 'Chuyển tới tab MDN' });
  const toasts = () => document.body.querySelectorAll('[data-toast-root] .toast');

  beforeEach(() => {
    // mockReset, not mockClear: the tests below install their own sendMessage implementations
    // and a surviving one would decide the next test's outcome.
    (chrome.runtime.sendMessage as jest.Mock).mockReset();
    document.querySelectorAll('[data-toast-root]').forEach((el) => el.remove());
  });

  test('the title button carries the full url, because the inline one is truncated', () => {
    // The row prints the url next to the title, but that span is capped at 220px and ellipsises.
    // Hovering is the only place the rest of the url can be read, and the button is now the
    // thing under the pointer, so the url has to live in its title attribute.
    render(<TabRow sessionId="s1" tab={tab} open={true} groupId="g1" groups={groups} />);
    expect(titleButton()).toHaveAttribute('title', 'https://developer.mozilla.org');
  });

  test('an open tab → dispatches ACTIVATE_TAB with its url', () => {
    render(<TabRow sessionId="s1" tab={tab} open={true} groupId="g1" groups={groups} />);
    fireEvent.click(titleButton());
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      { type: 'ACTIVATE_TAB', url: 'https://developer.mozilla.org', sessionId: 's1' },
      expect.any(Function),
    );
  });

  test('a closed tab → a toast explains it, and nothing is dispatched', () => {
    // The manager already knows from openUrls that this one is shut, so there is no reason to
    // spend a round trip asking the background to fail the same way.
    render(<TabRow sessionId="s1" tab={tab} open={false} groupId="g1" groups={groups} />);
    fireEvent.click(titleButton());
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]).toHaveTextContent(/đã đóng/);
    expect(toasts()[0]).toHaveClass('toast--error');
  });

  test('a stale "open" that the background rejects → the same toast, no crash', async () => {
    // The user can close the tab in the browser after the manager last synced, so openUrls is
    // a snapshot. The rejection has to be visible, or the click looks like it did nothing.
    (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
      (_msg: unknown, cb?: (res: unknown) => void) => {
        cb?.({ ok: false, error: 'tab-not-open' });
        return true;
      },
    );
    render(<TabRow sessionId="s1" tab={tab} open={true} groupId="g1" groups={groups} />);
    fireEvent.click(titleButton());
    await waitFor(() => expect(toasts()).toHaveLength(1));
    expect(toasts()[0]).toHaveTextContent(/đã đóng/);
  });

  test('an unknown background error is surfaced, not swallowed', async () => {
    (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
      (_msg: unknown, cb?: (res: unknown) => void) => {
        cb?.({ ok: false, error: 'something-blew-up' });
        return true;
      },
    );
    render(<TabRow sessionId="s1" tab={tab} open={true} groupId="g1" groups={groups} />);
    fireEvent.click(titleButton());
    await waitFor(() => expect(toasts()).toHaveLength(1));
    expect(toasts()[0]).toHaveTextContent('something-blew-up');
  });

  test('a thrown sendMessage does not crash the row', () => {
    (chrome.runtime.sendMessage as jest.Mock).mockImplementation(() => {
      throw new Error('no receiving end');
    });
    render(<TabRow sessionId="s1" tab={tab} open={true} groupId="g1" groups={groups} />);
    expect(() => fireEvent.click(titleButton())).not.toThrow();
  });
});

describe('a dormant session (not loaded in this window)', () => {
  beforeEach(() => {
    (chrome.runtime.sendMessage as jest.Mock).mockReset();
    document.querySelectorAll('[data-toast-root]').forEach((el) => el.remove());
  });

  test('an open tab: Activate and Close-and-keep off, Keep and Remove still on', () => {
    render(<TabRow sessionId="s1" tab={tab} open={true} live={false} groupId="g1" groups={groups} />);
    const windowActions = screen.getAllByRole('button', {
      name: translate('vi', 'error.sessionNotLoaded'),
    });
    expect(windowActions).toHaveLength(2);
    windowActions.forEach((b) => expect(b).toBeDisabled());
    expect(screen.getByRole('button', { name: translate('vi', 'tab.keepOn') })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: translate('vi', 'tab.removeAria') })).not.toBeDisabled();
  });

  test('a closed tab: Restore off, Keep still on', () => {
    render(<TabRow sessionId="s1" tab={tab} open={false} live={false} groupId="g1" groups={groups} />);
    const windowActions = screen.getAllByRole('button', {
      name: translate('vi', 'error.sessionNotLoaded'),
    });
    expect(windowActions).toHaveLength(2);
    windowActions.forEach((b) => expect(b).toBeDisabled());
    expect(screen.getByRole('button', { name: translate('vi', 'tab.keepOn') })).not.toBeDisabled();
  });
});

describe('removing a tab', () => {  beforeEach(() => {
    (chrome.runtime.sendMessage as jest.Mock).mockReset();
    document.querySelectorAll('[data-toast-root]').forEach((el) => el.remove());
  });

  test('offers Undo after a tab is removed', async () => {
    // The response carries the operationId Phase 1 borrowed for the delete; the toast must
    // expose it as an Undo action that sends OPERATION_UNDO back with that id.
    (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
      (_msg: unknown, cb?: (res: unknown) => void) => {
        cb?.({ ok: true, data: { operationId: 'op1' } });
        return true;
      },
    );
    render(<TabRow sessionId="s1" tab={tab} open={false} groupId="g1" groups={groups} />);
    fireEvent.click(screen.getByRole('button', { name: translate('vi', 'tab.removeAria') }));
    // A closed row has no live copy, so no url travels: nothing to close, and an undo must
    // leave it closed (only an open row is reopened - see the W18 test below).
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      { type: 'TAB_DELETE', id: 't1', sessionId: 's1' },
      expect.any(Function),
    );
    const undo = await screen.findByRole('button', { name: translate('vi', 'history.undo') });
    fireEvent.click(undo);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      { type: 'OPERATION_UNDO', id: 'op1' },
      expect.any(Function),
    );
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'RESTORE_TABS' }),
      expect.any(Function),
    );
  });

  test('removing an open tab closes it and a successful undo reopens it (W18)', async () => {
    (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
      (_msg: unknown, cb?: (res: unknown) => void) => {
        cb?.({ ok: true, data: { operationId: 'op1' } });
        return true;
      },
    );
    render(<TabRow sessionId="s1" tab={tab} open={true} groupId="g1" groups={groups} />);
    fireEvent.click(screen.getByRole('button', { name: translate('vi', 'tab.removeAria') }));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      { type: 'TAB_DELETE', id: 't1', sessionId: 's1', url: tab.url },
      expect.any(Function),
    );
    const undo = await screen.findByRole('button', { name: translate('vi', 'history.undo') });
    fireEvent.click(undo);
    await waitFor(() =>
      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
        { type: 'RESTORE_TABS', urls: [tab.url], sessionId: 's1' },
        expect.any(Function),
      ),
    );
  });

  test('no operationId → a plain toast with no Undo button', async () => {
    // The borrow can miss (a race, or a failed log read); the delete still happened, so the
    // success toast must stay - just without an action that could undo the wrong operation.
    (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
      (_msg: unknown, cb?: (res: unknown) => void) => {
        cb?.({ ok: true, data: {} });
        return true;
      },
    );
    render(<TabRow sessionId="s1" tab={tab} open={false} groupId="g1" groups={groups} />);
    fireEvent.click(screen.getByRole('button', { name: translate('vi', 'tab.removeAria') }));
    await waitFor(() =>
      expect(document.body.querySelectorAll('[data-toast-root] .toast')).toHaveLength(1),
    );
    expect(document.body.querySelector('[data-toast-root] .toast button')).toBeNull();
  });

  test('a rejected delete send surfaces an error toast instead of vanishing', async () => {
    // send() rejects when chrome.runtime.lastError is set (a dead SW / invalidated context).
    // Without a .catch the toast never appears and the row looks inert.
    (chrome.runtime.sendMessage as jest.Mock).mockImplementation(() => {
      throw new Error('context invalidated');
    });
    render(<TabRow sessionId="s1" tab={tab} open={false} groupId="g1" groups={groups} />);
    fireEvent.click(screen.getByRole('button', { name: translate('vi', 'tab.removeAria') }));
    await waitFor(() =>
      expect(document.body.querySelectorAll('[data-toast-root] .toast--error')).toHaveLength(1),
    );
    expect(document.body.querySelector('[data-toast-root] .toast--error')).toHaveTextContent(
      'context invalidated',
    );
  });

  test('restoring a closed tab offers Undo that sends CLIENT_UNDO', async () => {
    (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
      (msg: { type: string }, cb?: (res: unknown) => void) => {
        cb?.(msg.type === 'RESTORE_TABS' ? { ok: true, data: { opened: 1 } } : { ok: true });
        return true;
      },
    );
    render(<TabRow sessionId="s1" tab={tab} open={false} groupId="g1" groups={groups} />);
    fireEvent.click(screen.getByRole('button', { name: translate('vi', 'tab.restoreAria') }));
    const undo = await screen.findByRole('button', { name: translate('vi', 'history.undo') });
    fireEvent.click(undo);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      { type: 'CLIENT_UNDO' },
      expect.any(Function),
    );
  });
});

test('a refused move to another group says why', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
    (_m: unknown, cb?: (r: unknown) => void) => {
      cb?.({ ok: false });
      return true;
    },
  );
  render(<TabRow sessionId="s1" tab={tab} open={false} groupId="g1" groups={groups} />);
  fireEvent.change(screen.getByLabelText('Move tab to group'), { target: { value: 'g2' } });
  await waitFor(() =>
    expect(document.querySelector('.toast')?.textContent).toBe(
      translate('vi', 'error.moveFailed'),
    ),
  );
});
test('a refused reopen during undo says why, so the row and the window cannot disagree silently', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
    (m: unknown, cb?: (r: unknown) => void) => {
      const type = (m as { type?: string }).type;
      cb?.(type === 'RESTORE_TABS' ? { ok: false } : { ok: true, data: { operationId: 'op1' } });
      return true;
    },
  );
  render(<TabRow sessionId="s1" tab={tab} open={true} groupId="g1" groups={groups} />);
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'tab.removeAria') }));
  fireEvent.click(await screen.findByRole('button', { name: translate('vi', 'history.undo') }));
  await waitFor(() =>
    expect(document.querySelector('.toast')?.textContent).toBe(
      translate('vi', 'popup.restoreFailed'),
    ),
  );
});
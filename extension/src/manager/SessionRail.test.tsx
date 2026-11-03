import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { SessionRail } from './SessionRail';
import { translate } from '../shared/i18n/translate';
import { chrome } from 'jest-chrome';

const sessions = [
  { id: 's1', name: 'Dev Task', updatedAt: 1, tabCount: 3, groupCount: 1 },
  { id: 's2', name: 'Research', updatedAt: 2, tabCount: 12, groupCount: 1 },
];

beforeEach(() => {
  (chrome.runtime.sendMessage as jest.Mock).mockClear();
  document.body.querySelectorAll('[data-toast-root]').forEach((el) => el.remove());
});

test('clicking the name → input appears, Enter → SESSION_RENAME {id, name}', () => {
  render(
    <SessionRail
      sessions={sessions}
      activeId="s1"
      liveSessionId={null}
      dirty={false}
      onSelect={jest.fn()}
      onCreated={jest.fn()}
      onDelete={jest.fn()}
      onLoad={jest.fn()}
      onExport={jest.fn()}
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

test('Esc → cancels and does NOT dispatch', () => {
  render(
    <SessionRail
      sessions={sessions}
      activeId="s1"
      liveSessionId={null}
      dirty={false}
      onSelect={jest.fn()}
      onCreated={jest.fn()}
      onDelete={jest.fn()}
      onLoad={jest.fn()}
      onExport={jest.fn()}
    />,
  );
  fireEvent.click(screen.getByText('Dev Task'));
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'X' } });
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});

test('Enter on an empty name → does NOT dispatch', () => {
  render(
    <SessionRail
      sessions={sessions}
      activeId="s1"
      liveSessionId={null}
      dirty={false}
      onSelect={jest.fn()}
      onCreated={jest.fn()}
      onDelete={jest.fn()}
      onLoad={jest.fn()}
      onExport={jest.fn()}
    />,
  );
  fireEvent.click(screen.getByText('Dev Task'));
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: '  ' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});

test('a non-live session offers Load; the live one does not', () => {
  const onLoad = jest.fn();
  render(
    <SessionRail
      sessions={sessions}
      activeId="s1"
      liveSessionId="s1"
      dirty={false}
      onSelect={jest.fn()}
      onCreated={jest.fn()}
      onDelete={jest.fn()}
      onLoad={onLoad}
      onExport={jest.fn()}
    />,
  );
  // s1 is loaded in this window, so only s2 gets a Load button.
  const loads = screen.getAllByRole('button', { name: translate('vi', 'session.load') });
  expect(loads).toHaveLength(1);
  fireEvent.click(loads[0]);
  expect(onLoad).toHaveBeenCalledWith('s2');
});

test('the export action reports the row id and does not select it', () => {
  const onExport = jest.fn();
  const onSelect = jest.fn();
  render(
    <SessionRail
      sessions={sessions}
      activeId="s1"
      liveSessionId={null}
      dirty={false}
      onSelect={onSelect}
      onCreated={jest.fn()}
      onDelete={jest.fn()}
      onLoad={jest.fn()}
      onExport={onExport}
    />,
  );
  const row = screen.getByText('Research').closest('li') as HTMLElement;
  fireEvent.click(within(row).getByRole('button', { name: translate('vi', 'session.export') }));
  expect(onExport).toHaveBeenCalledWith('s2');
  expect(onSelect).not.toHaveBeenCalled();
});
const rail = (extra: Record<string, unknown> = {}) => (
  <SessionRail
    sessions={sessions}
    activeId="s1"
    liveSessionId={null}
    dirty={false}
    onSelect={jest.fn()}
    onCreated={jest.fn()}
    onDelete={jest.fn()}
    onLoad={jest.fn()}
    onExport={jest.fn()}
    {...extra}
  />
);

const failWith = (error?: string) =>
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation(
    (_m: unknown, cb?: (r: unknown) => void) => {
      cb?.({ ok: false, error });
      return true;
    },
  );

test('a refused rename shows the reason instead of going quiet', async () => {
  failWith('not-authenticated');
  render(rail());
  fireEvent.click(screen.getByText('Dev Task'));
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'Dev New' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() =>
    expect(document.querySelector('.toast')?.textContent).toBe(
      translate('vi', 'error.notAuthenticated'),
    ),
  );
});

test('a refused new session shows its own sentence', async () => {
  failWith();
  render(rail());
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'manager.newSession') }));
  await waitFor(() =>
    expect(document.querySelector('.toast')?.textContent).toBe(
      translate('vi', 'error.createFailed'),
    ),
  );
});
test('the loaded bin is marked by state, not by colour alone', () => {
  render(
    <SessionRail
      sessions={sessions}
      activeId="s1"
      liveSessionId="s2"
      dirty={false}
      onSelect={jest.fn()}
      onCreated={jest.fn()}
      onDelete={jest.fn()}
      onLoad={jest.fn()}
      onExport={jest.fn()}
    />,
  );
  const loaded = screen.getByText('Research').closest('li') as HTMLElement;
  const dormant = screen.getByText('Dev Task').closest('li') as HTMLElement;
  expect(loaded).toHaveAttribute('data-loaded', 'true');
  expect(dormant).not.toHaveAttribute('data-loaded', 'true');
  expect(loaded.querySelector('.bin-no')).toHaveTextContent('02');
});

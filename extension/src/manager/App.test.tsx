import { render, screen, fireEvent } from '@testing-library/react';
import { App } from './App';
import { chrome } from 'jest-chrome';

const session = {
  id: 's1',
  name: 'Dev Task',
  updatedAt: 1758412800000,
  groups: [
    {
      id: 'g1',
      name: 'Backend',
      tabs: [
        { id: 't1', title: 'MDN docs', url: 'https://developer.mozilla.org', groupId: 'g1' },
        { id: 't2', title: 'Closed tab', url: 'https://closed.example.com', groupId: 'g1' },
      ],
    },
  ],
};

const mockState = (openUrls: string[]) => ({
  ok: true,
  data: {
    settings: {
      captureMode: 'auto',
      restoreStyle: 'native',
      snapshotIntervalSec: 60,
      apiBaseUrl: 'http://localhost:3000',
      onboardingDone: true,
    },
    bindings: [],
    openUrls,
    tokenPresent: true,
    dirty: false,
    sessions: [{ id: 's1', name: 'Dev Task', updatedAt: 1758412800000 }],
  },
});

beforeEach(() => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: mockState(['https://developer.mozilla.org']).data });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else cb?.({ ok: true });
    return true;
  });
});

test('drill-down: click group → tab list hiện (aria-expanded)', async () => {
  render(<App />);
  await screen.findByText('Backend');
  const btn = screen.getByRole('button', { name: /backend/i });
  expect(btn).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(btn);
  expect(btn).toHaveAttribute('aria-expanded', 'true');
  expect(await screen.findByText('MDN docs')).toBeInTheDocument();
});

test('tab có favIconUrl → img hiển thị; thiếu → fallback letter (chữ cái đầu title)', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: mockState(['https://developer.mozilla.org']).data });
    else if (msg.type === 'GET_SESSION')
      cb?.({
        ok: true,
        data: {
          ...session,
          groups: [
            {
              ...session.groups[0],
              tabs: [
                {
                  id: 't1',
                  title: 'MDN docs',
                  url: 'https://developer.mozilla.org',
                  groupId: 'g1',
                  favIconUrl: 'https://developer.mozilla.org/favicon.ico',
                },
                { id: 't2', title: 'Closed tab', url: 'https://closed.example.com', groupId: 'g1' },
              ],
            },
          ],
        },
      });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /backend/i }));
  const img = (await screen.findByAltText('favicon')) as HTMLImageElement;
  expect(img.src).toContain('developer.mozilla.org/favicon.ico');
  expect(screen.getByText('C')).toBeInTheDocument();
});

test('tab đang mở → ●, tab đã đóng-nhưng-lưu → ○ + aria-label', async () => {
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /backend/i }));
  expect(await screen.findByLabelText(/đang mở/i)).toBeInTheDocument();
  expect(screen.getByLabelText(/đã đóng.*đã lưu/i)).toBeInTheDocument();
});

test('logged-out → màn LoggedOut', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    if (msg.type === 'GET_STATE')
      cb?.({ ok: true, data: { ...mockState([]).data, tokenPresent: false } });
    return true;
  });
  render(<App />);
  expect(await screen.findByText(/đăng nhập/i)).toBeInTheDocument();
});
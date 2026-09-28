import { captureWindow } from './capture';
import { ChromeAdapter } from '../chromeAdapter';

const mk = (urls: string[]): ChromeAdapter =>
  ({
    queryWindowTabs: async () => urls.map((u, i) => ({ title: `t${i}`, url: u })),
  }) as unknown as ChromeAdapter;

test('filters chrome:// + non-http and dedupes urls while keeping order', async () => {
  const tabs = await captureWindow(
    mk(['https://a.com', 'chrome://extensions', 'file:///x', 'https://b.com', 'https://a.com', '']),
    1,
  );
  expect(tabs.map((t) => t.url)).toEqual(['https://a.com', 'https://b.com']);
});

test('keeps the title', async () => {
  const tabs = await captureWindow(mk(['https://a.com']), 1);
  expect(tabs[0].title).toBe('t0');
});

test('keeps favIconUrl (the favicon is tracked on its own)', async () => {
  const adapter: ChromeAdapter = {
    queryWindowTabs: async () => [
      { title: 'fb', url: 'https://facebook.com', favIconUrl: 'https://facebook.com/favicon.ico' },
    ],
  } as unknown as ChromeAdapter;
  const tabs = await captureWindow(adapter, 1);
  expect(tabs[0].favIconUrl).toBe('https://facebook.com/favicon.ico');
});
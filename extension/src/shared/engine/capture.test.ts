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

const withGroups = (
  tabs: { title: string; url: string; groupId: number }[],
  groups: { id: number; title: string }[],
): ChromeAdapter =>
  ({
    queryWindowTabs: async () => tabs,
    queryWindowGroups: async () => groups,
  }) as unknown as ChromeAdapter;

test('maps each tab groupId to the group title', async () => {
  const tabs = await captureWindow(
    withGroups(
      [
        { title: 'A', url: 'https://a.com', groupId: 7 },
        { title: 'B', url: 'https://b.com', groupId: -1 },
      ],
      [{ id: 7, title: 'Research' }],
    ),
    1,
  );
  expect(tabs.map((t) => t.groupTitle)).toEqual(['Research', undefined]);
  // Absent, not present-and-undefined: types.ts documents the contract that way, and a consumer
  // using `'groupTitle' in tab` or Object.keys must be able to tell ungrouped from grouped.
  expect('groupTitle' in tabs[0]).toBe(true);
  expect('groupTitle' in tabs[1]).toBe(false);
});

test('an untitled Chrome group is treated as ungrouped, not as a group named empty', async () => {
  const tabs = await captureWindow(
    withGroups([{ title: 'A', url: 'https://a.com', groupId: 3 }], [{ id: 3, title: '' }]),
    1,
  );
  expect(tabs[0].groupTitle).toBeUndefined();
  expect(Object.keys(tabs[0])).not.toContain('groupTitle');
});

test('a failing tabGroups.query degrades to ungrouped instead of failing the capture', async () => {
  const adapter = {
    queryWindowTabs: async () => [{ title: 'A', url: 'https://a.com', groupId: 7 }],
    queryWindowGroups: async () => {
      throw new Error('no tabGroups permission');
    },
  } as unknown as ChromeAdapter;
  const tabs = await captureWindow(adapter, 1);
  expect(tabs).toHaveLength(1);
  expect(tabs[0].groupTitle).toBeUndefined();
  expect('groupTitle' in tabs[0]).toBe(false);
});

test('queryWindowGroups is called once per capture, not once per tab', async () => {
  let calls = 0;
  const adapter = {
    queryWindowTabs: async () => [
      { title: 'A', url: 'https://a.com', groupId: 7 },
      { title: 'B', url: 'https://b.com', groupId: 7 },
      { title: 'C', url: 'https://c.com', groupId: 9 },
    ],
    queryWindowGroups: async () => {
      calls += 1;
      return [
        { id: 7, title: 'Research' },
        { id: 9, title: 'Docs' },
      ];
    },
  } as unknown as ChromeAdapter;
  await captureWindow(adapter, 1);
  expect(calls).toBe(1);
});
test('includes lastAccessedAt from chrome tab', async () => {
  const adapter = {
    queryWindowTabs: async () => [
      { url: 'https://example.com', title: 'Example', groupId: -1, lastAccessed: 1696161600000 },
    ],
    queryWindowGroups: async () => [],
  };
  const result = await captureWindow(adapter as any, 1);
  expect(result[0].lastAccessedAt).toBe(new Date(1696161600000).toISOString());
});

test('omits lastAccessedAt when chrome tab has no lastAccessed', async () => {
  const adapter = {
    queryWindowTabs: async () => [
      { url: 'https://example.com', title: 'Example', groupId: -1 },
    ],
    queryWindowGroups: async () => [],
  };
  const result = await captureWindow(adapter as any, 1);
  expect(result[0].lastAccessedAt).toBeUndefined();
});

test('keeps a 2048-char favicon and drops oversized base64 favicons', async () => {
  const exact = 'x'.repeat(2048);
  const oversized = `data:image/png;base64,${'A'.repeat(2027)}`;
  const adapter = {
    queryWindowTabs: async () => [
      { url: 'https://a.com', title: 'A', favIconUrl: exact, groupId: -1 },
      { url: 'https://b.com', title: 'B', favIconUrl: oversized, groupId: -1 },
    ],
    queryWindowGroups: async () => [],
  };
  const result = await captureWindow(adapter as any, 1);
  expect(result[0].favIconUrl).toBe(exact);
  expect(result[1].favIconUrl).toBeUndefined();
});

test('captures http://localhost URLs', async () => {
  const tabs = await captureWindow(mk(['http://localhost:3000/app']), 1);
  expect(tabs.map((t) => t.url)).toEqual(['http://localhost:3000/app']);
});

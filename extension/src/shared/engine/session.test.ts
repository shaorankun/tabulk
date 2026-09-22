import { suggestBinding } from './session';

const sess = (id: string, urls: string[]) => ({
  id,
  name: id,
  updatedAt: 0,
  groups: [
    {
      id: 'g',
      name: 'G',
      tabs: urls.map((u, i) => ({ id: String(i), title: 't', url: u, groupId: 'g' })),
    },
  ],
});

test('overlap ≥3 → suggest session đó (Task 4 / Review Focus #3)', () => {
  const sessions = [
    sess('dev', ['https://a.com', 'https://b.com', 'https://c.com']),
    sess('shop', ['https://z.com']),
  ];
  const windowTabs = [
    { title: 'a', url: 'https://a.com' },
    { title: 'b', url: 'https://b.com' },
    { title: 'c', url: 'https://c.com' },
    { title: 'n', url: 'https://new.com' },
  ];
  expect(suggestBinding(sessions, windowTabs)?.id).toBe('dev');
});

test('overlap <3 → null (không tự bind)', () => {
  const sessions = [sess('dev', ['https://a.com', 'https://b.com'])];
  const windowTabs = [
    { title: 'a', url: 'https://a.com' },
    { title: 'b', url: 'https://b.com' },
  ];
  expect(suggestBinding(sessions, windowTabs)).toBeNull();
});

test('chọn session overlap cao nhất', () => {
  const sessions = [
    sess('low', ['https://a.com']),
    sess('high', ['https://a.com', 'https://b.com', 'https://c.com']),
  ];
  const windowTabs = [
    { title: 'a', url: 'https://a.com' },
    { title: 'b', url: 'https://b.com' },
    { title: 'c', url: 'https://c.com' },
  ];
  expect(suggestBinding(sessions, windowTabs)?.id).toBe('high');
});
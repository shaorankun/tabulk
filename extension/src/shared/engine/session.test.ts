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

test('suggests the session when the overlap is ≥3 (Task 4 / Review Focus #3)', () => {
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

test('returns null for an overlap <3 (never binds on its own)', () => {
  const sessions = [sess('dev', ['https://a.com', 'https://b.com'])];
  const windowTabs = [
    { title: 'a', url: 'https://a.com' },
    { title: 'b', url: 'https://b.com' },
  ];
  expect(suggestBinding(sessions, windowTabs)).toBeNull();
});

test('picks the session with the highest overlap', () => {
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
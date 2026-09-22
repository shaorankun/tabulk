import { mergeTabs } from './merge';

const existing = [
  { url: 'https://closed-but-saved.com', title: 'closed', favIconUrl: 'https://x/fav.ico' },
];
const incoming = [
  { title: 'closed', url: 'https://closed-but-saved.com', favIconUrl: 'https://x/fav.ico' }, // không đổi
  { title: 'new', url: 'https://brand-new.com' }, // mới
];

test('url đã lưu (tab đã đóng) KHÔNG bị xóa — chỉ bỏ qua thêm (Review Focus #1)', () => {
  const r = mergeTabs(existing, incoming);
  expect(r.toAdd.map((t) => t.url)).toEqual(['https://brand-new.com']);
  expect(r.toRefresh).toHaveLength(0);
  expect(r.duplicates).toBe(1);
  expect(r).not.toHaveProperty('remove');
  expect(r).not.toHaveProperty('deleted');
});

test('same url nhưng title/favIconUrl đổi → toRefresh, không tạo bản sao', () => {
  const r = mergeTabs(existing, [
    { title: 'closed v2', url: 'https://closed-but-saved.com', favIconUrl: 'https://x/new.ico' },
  ]);
  expect(r.toAdd).toHaveLength(0);
  expect(r.toRefresh).toEqual([
    { url: 'https://closed-but-saved.com', title: 'closed v2', favIconUrl: 'https://x/new.ico' },
  ]);
  expect(r.duplicates).toBe(0);
});

test('dedupe trong incoming: cùng url 2 lần → 1 add 1 duplicate', () => {
  const r = mergeTabs(
    [],
    [
      { title: 'a', url: 'https://x.com' },
      { title: 'a', url: 'https://x.com' },
    ],
  );
  expect(r.toAdd).toHaveLength(1);
  expect(r.duplicates).toBe(1);
  expect(r.toRefresh).toHaveLength(0);
});

test('tất cả mới → add hết, duplicate 0', () => {
  const r = mergeTabs(
    [],
    [
      { title: 'a', url: 'https://x.com' },
      { title: 'b', url: 'https://y.com' },
    ],
  );
  expect(r.toAdd).toHaveLength(2);
  expect(r.duplicates).toBe(0);
});
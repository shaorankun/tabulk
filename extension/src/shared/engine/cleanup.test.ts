import { planCleanup, GRACE_MS } from './cleanup';

const existing = [
  { id: 't-open', url: 'https://open.com' },
  { id: 't-new', url: 'https://new-closed.com' },
  { id: 't-old', url: 'https://old-closed.com' },
  { id: 't-keep', url: 'https://keep.com' },
];

const base = (over?: Partial<Parameters<typeof planCleanup>[0]>) =>
  planCleanup({
    existing,
    openUrls: ['https://open.com'],
    keepUrls: ['https://keep.com'],
    closedSince: {
      'https://old-closed.com': 1700000000000, // đóng từ rất lâu
      'https://dead.com': 1699999999000, // stale — URL không còn trong existing
    },
    now: 1700000009000, // cách old-closed đúng 9000ms nhưng dang dùng graceMs=5000
    graceMs: 5000,
    ...over,
  });

test('GRACE_MS mặc định = 120s', () => {
  expect(GRACE_MS).toBe(120_000);
});

test('tab đang mở → không xóa, không track closedSince', () => {
  const r = base();
  expect(r.toDelete).not.toContain('t-open');
  expect('https://open.com' in r.closedSinceNext).toBe(false);
});

test('keep → giữ, không track closedSince', () => {
  const r = base();
  expect(r.toDelete).not.toContain('t-keep');
  expect('https://keep.com' in r.closedSinceNext).toBe(false);
});

test('tab đóng + chưa có closedSince (mới đóng) → giữ + ghi timestamp', () => {
  const r = base();
  expect(r.toDelete).not.toContain('t-new');
  expect(r.closedSinceNext['https://new-closed.com']).toBe(1700000009000);
});

test('tab đóng + đã quá grace → xóa + drop entry', () => {
  const r = base();
  expect(r.toDelete).toContain('t-old');
  expect('https://old-closed.com' in r.closedSinceNext).toBe(false);
});

test('tab đóng + có closedSince nhưng chưa quá grace → giữ + giữ nguyên timestamp cũ', () => {
  const r = base({ closedSince: { 'https://old-closed.com': 1700000005000 } }); // 4000ms trước now → chưa đụng grace 5000
  expect(r.toDelete).not.toContain('t-old');
  expect(r.closedSinceNext['https://old-closed.com']).toBe(1700000005000);
});

test('urL không còn trong existing → entry stale rơi khỏi closedSinceNext', () => {
  const r = base();
  expect('https://dead.com' in r.closedSinceNext).toBe(false);
  expect(r.toDelete).not.toContain('t-dead');
});

test('cùng URL có tab open lẫn tab đóng → không xóa bất kỳ (open wins)', () => {
  const r = planCleanup({
    existing: [
      { id: 'a-open', url: 'https://same.com' },
      { id: 'b-closed', url: 'https://same.com' },
    ],
    openUrls: ['https://same.com'],
    keepUrls: [],
    closedSince: { 'https://same.com': 1600000000000 },
    now: 1700000000000,
    graceMs: 0,
  });
  expect(r.toDelete).toEqual([]);
  expect('https://same.com' in r.closedSinceNext).toBe(false);
});

test('grace 0 = xóa ngay khi đã có timestamp (test override)', () => {
  const r = base({ graceMs: 0 });
  expect(r.toDelete).toContain('t-old');
});
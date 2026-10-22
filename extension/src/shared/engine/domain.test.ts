import { domainKey, planDomainSort } from './domain';

describe('domainKey', () => {
  it.each([
    ['https://www.youtube.com/watch?v=1', 'youtube.com'],
    ['https://m.youtube.com/watch?v=1', 'youtube.com'],
    ['https://music.youtube.com/', 'youtube.com'],
    ['https://a.b.example.co.uk/x', 'example.co.uk'],
    ['https://shop.example.com/x', 'example.com'],
    ['https://example.com./x', 'example.com'],
    ['https://sub.example.com./x', 'example.com'],
    ['https://localhost:3000/x', 'localhost'],
    ['http://127.0.0.1:3000/x', '127.0.0.1'],
    ['chrome://extensions', 'extensions'],
    ['not a url at all', 'not a url at all'],
  ])('%s -> %s', (url, expected) => {
    expect(domainKey(url)).toBe(expected);
  });
});

describe('planDomainSort', () => {
  it('groups same-domain tabs at the first appearance and stays stable inside a domain', () => {
    const tabs = [
      { url: 'https://a.com/1', title: 'a1' },
      { url: 'https://b.com/1', title: 'b1' },
      { url: 'https://a.com/2', title: 'a2' },
      { url: 'https://c.com/1', title: 'c1' },
      { url: 'https://b.com/2', title: 'b2' },
    ];
    expect(planDomainSort(tabs).map((t) => t.title)).toEqual([
      'a1',
      'a2',
      'b1',
      'b2',
      'c1',
    ]);
  });

  it('returns [] and a single tab unchanged', () => {
    expect(planDomainSort([])).toEqual([]);
    const one = [{ url: 'https://a.com', title: 'only' }];
    expect(planDomainSort(one)).toEqual(one);
  });
});

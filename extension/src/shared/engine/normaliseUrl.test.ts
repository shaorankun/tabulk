import { normaliseUrl } from './normaliseUrl';

describe('normaliseUrl', () => {
  it('strips the fragment', () => {
    expect(normaliseUrl('https://example.com/page#section')).toBe('https://example.com/page');
  });

  it('strips a trailing slash from the pathname', () => {
    expect(normaliseUrl('https://example.com/page/')).toBe('https://example.com/page');
  });

  it('keeps the root path slash', () => {
    expect(normaliseUrl('https://example.com/')).toBe('https://example.com/');
  });

  it('removes utm_* query params', () => {
    expect(normaliseUrl('https://example.com/page?utm_source=twitter&utm_medium=social&real=1'))
      .toBe('https://example.com/page?real=1');
  });

  it('sorts remaining query params', () => {
    expect(normaliseUrl('https://example.com/page?z=2&a=1'))
      .toBe('https://example.com/page?a=1&z=2');
  });

  it('lowercases the hostname', () => {
    expect(normaliseUrl('https://EXAMPLE.COM/Page')).toBe('https://example.com/Page');
  });

  it('drops empty search after removing all params', () => {
    expect(normaliseUrl('https://example.com/page?utm_source=twitter'))
      .toBe('https://example.com/page');
  });

  it('is idempotent', () => {
    const url = 'https://example.com/page/?utm_source=x&b=2&a=1#frag';
    expect(normaliseUrl(normaliseUrl(url))).toBe(normaliseUrl(url));
  });

  it('returns an invalid URL unchanged', () => {
    expect(normaliseUrl('not-a-url')).toBe('not-a-url');
  });

  it('handles a URL with no path', () => {
    expect(normaliseUrl('https://example.com')).toBe('https://example.com/');
  });

  it('removes utm_campaign but keeps fbclid', () => {
    expect(normaliseUrl('https://example.com/page?utm_campaign=sale&fbclid=abc'))
      .toBe('https://example.com/page?fbclid=abc');
  });
});

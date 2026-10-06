import { normaliseUrl } from './normaliseUrl';

describe('normaliseUrl', () => {
  it('strips tracking params', () => {
    const input = 'https://example.com/page?ref=abc&utm_source=google&utm_medium=cpc&keep=1&fbclid=123';
    expect(normaliseUrl(input)).toBe('https://example.com/page?keep=1');
  });

  it('lowercases host and strips www', () => {
    const input = 'https://WWW.Example.com/Path/';
    expect(normaliseUrl(input)).toBe('https://example.com/Path');
  });

  it('preserves hash except #0', () => {
    expect(normaliseUrl('https://example.com/a#0')).toBe('https://example.com/a');
    expect(normaliseUrl('https://example.com/a#section')).toBe('https://example.com/a#section');
  });

  it('is idempotent', () => {
    const input = 'https://www.example.com/path/?utm_source=x&ref=y#0';
    const n1 = normaliseUrl(input);
    const n2 = normaliseUrl(n1);
    expect(n2).toBe(n1);
    expect(n2).toBe('https://example.com/path');
  });

  it('handles non-http schemes', () => {
    const input = 'chrome://extensions/';
    expect(normaliseUrl(input)).toBe('chrome://extensions/');
  });

  it('handles trailing slash on root', () => {
    expect(normaliseUrl('https://example.com/')).toBe('https://example.com/');
  });
});

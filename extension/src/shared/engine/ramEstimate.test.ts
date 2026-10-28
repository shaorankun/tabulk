import { DOMAIN_ESTIMATES, estimateTabMb, hostOf } from './ramEstimate';

test('a video host estimates the live and suspended figures from the table', () => {
  expect(estimateTabMb({ url: 'https://www.youtube.com/watch?v=1' })).toBe(320);
  expect(estimateTabMb({ url: 'https://youtube.com/watch?v=1', discarded: true })).toBe(40);
});

test('matching is on a dot boundary, not a substring', () => {
  expect(estimateTabMb({ url: 'https://notyoutube.com/' })).toBe(90);
});

test('a subdomain of a listed host matches', () => {
  expect(estimateTabMb({ url: 'https://music.youtube.com/' })).toBe(320);
});

test('an unknown http host falls back to the default', () => {
  expect(estimateTabMb({ url: 'https://example.com/' })).toBe(90);
  expect(estimateTabMb({ url: 'https://example.com/', discarded: true })).toBe(20);
});

test('non-http urls have no estimate', () => {
  expect(estimateTabMb({ url: 'chrome://settings' })).toBeNull();
  expect(estimateTabMb({ url: 'not a url' })).toBeNull();
});

test('hostOf strips www and lowercases', () => {
  expect(hostOf('https://WWW.Example.COM/x')).toBe('example.com');
});

test('every table row is well formed and in range', () => {
  for (const rule of DOMAIN_ESTIMATES) {
    expect(rule.match.length).toBeGreaterThan(0);
    expect(rule.live).toBeGreaterThanOrEqual(20);
    expect(rule.suspended).toBeGreaterThanOrEqual(20);
    expect(rule.live).toBeLessThanOrEqual(500);
  }
});

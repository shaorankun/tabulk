import { relativeTime } from './relativeTime';

describe('relativeTime', () => {
  const now = 1_700_000_000_000;
  it('just now under a minute', () => {
    expect(relativeTime(now - 30_000, now)).toEqual({ key: 'history.time.justNow', count: 0 });
  });
  it('minutes', () => {
    expect(relativeTime(now - 5 * 60_000, now)).toEqual({ key: 'history.time.minutesAgo', count: 5 });
  });
  it('hours', () => {
    expect(relativeTime(now - 3 * 3_600_000, now)).toEqual({ key: 'history.time.hoursAgo', count: 3 });
  });
  it('days', () => {
    expect(relativeTime(now - 2 * 86_400_000, now)).toEqual({ key: 'history.time.daysAgo', count: 2 });
  });
});

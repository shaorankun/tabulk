import { en, vi, type MessageKey } from './messages';
import { translate, resolve, interpolate } from './translate';

describe('translate', () => {
  it('returns the Vietnamese string by default', () => {
    expect(translate('vi', 'common.cancel')).toBe('Hủy');
  });

  it('returns the English string when asked', () => {
    expect(translate('en', 'common.cancel')).toBe('Cancel');
  });

  it('interpolates named parameters', () => {
    expect(translate('en', 'group.deleteConfirmMessage', { name: 'Backend', count: 3 })).toBe(
      'Delete "Backend" with 3 saved tabs?',
    );
  });

  it('picks the singular form when count is 1', () => {
    expect(translate('en', 'group.splitDone', { count: 1 })).toBe('Split into 1 group');
    expect(translate('en', 'group.moveSubmit', { count: 1 })).toBe('Move 1 tab');
  });

  it('picks the plural form for 0 and for 2', () => {
    expect(translate('en', 'group.splitDone', { count: 0 })).toBe('Split into 0 groups');
    expect(translate('en', 'group.splitDone', { count: 2 })).toBe('Split into 2 groups');
  });

  it('picks the singular form in Vietnamese too', () => {
    expect(translate('vi', 'group.splitDone', { count: 1 })).toBe('Đã tách → 1 nhóm');
  });

  it('leaves a parameter-free string untouched', () => {
    expect(translate('en', 'search.placeholder')).toBe('Search tabs in this session…');
  });

  it('falls back to English when the requested catalog is missing the key', () => {
    expect(resolve('vi', 'common.cancel', undefined, { 'common.cancel': undefined })).toBe(
      'Cancel',
    );
  });

  it('returns the key itself when it is unknown', () => {
    expect(resolve('en', 'nope.missing')).toBe('nope.missing');
  });

  it('does not resolve keys named after Object.prototype members', () => {
    for (const key of ['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__']) {
      expect(resolve('en', key)).toBe(key);
    }
  });

  it('leaves an unmatched placeholder in place', () => {
    expect(interpolate('Delete "{name}"', {})).toBe('Delete "{name}"');
  });
});

describe('catalog parity', () => {
  const enKeys = Object.keys(en).sort();
  const viKeys = Object.keys(vi).sort();

  it('has identical key sets', () => {
    expect(viKeys).toEqual(enKeys);
  });

  it('has no empty values', () => {
    for (const [key, value] of Object.entries(vi)) {
      const texts = typeof value === 'string' ? [value] : [value.one, value.other];
      for (const text of texts) expect(text.trim().length).toBeGreaterThan(0);
    }
  });

  it('gives every plural entry both forms', () => {
    for (const [key, value] of Object.entries(en)) {
      if (typeof value === 'string') continue;
      expect(vi[key as MessageKey]).toEqual({ one: expect.any(String), other: expect.any(String) });
    }
  });
});

describe('interpolate does not read the prototype chain', () => {
  // `token in params` would substitute Object.prototype members. The lookup paths
  // were hardened against this twice; interpolate is the third place it can happen.
  it('leaves an inherited property as an unreplaced token', () => {
    expect(interpolate('Delete "{toString}"', {})).toBe('Delete "{toString}"');
  });

  it('leaves __proto__ and constructor unreplaced', () => {
    expect(interpolate('x {__proto__} y {constructor}', {})).toBe('x {__proto__} y {constructor}');
  });

  it('still substitutes an own property of the same name', () => {
    expect(interpolate('Deleted {toString}', { toString: 'the row' })).toBe('Deleted the row');
  });
});

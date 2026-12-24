import { describe, expect, it } from 'vitest';
import { en, translate, vi, type MessageKey } from './messages';

const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('i18n catalog parity', () => {
  it('has identical keys in en and vi', () => {
    expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
  });

  it('contains no empty strings in either locale', () => {
    for (const key of Object.keys(en) as MessageKey[]) {
      expect(en[key].trim().length, `en.${key}`).toBeGreaterThan(0);
      expect(vi[key].trim().length, `vi.${key}`).toBeGreaterThan(0);
    }
  });

  it('keeps placeholder variables aligned across en and vi', () => {
    for (const key of Object.keys(en) as MessageKey[]) {
      expect(placeholders(vi[key]), key).toEqual(placeholders(en[key]));
    }
  });

  it('interpolates parameters via translate()', () => {
    expect(translate('en', 'preview.tabsCount', { count: 7 })).toBe('7 tabs');
    expect(translate('vi', 'preview.tabsCount', { count: 7 })).toBe('7 tab');
  });
});

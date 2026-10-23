import { describe, it, expect } from 'vitest';
import {
  InvalidExportError,
  ExportTooLargeError,
  MAX_IMPORT_TABS,
  parseSessionExport,
} from './session-export.js';

const base = () => ({
  format: 'tabulk-session',
  version: 1,
  exportedAt: '2026-10-23T00:00:00.000Z',
  session: { name: 'Work' },
  groups: [{ name: 'Alpha', tabs: [{ url: 'https://a.com/1', title: 'A1' }] }],
});

const pathOf = (input: unknown): string => {
  try {
    parseSessionExport(input);
  } catch (e) {
    return (e as InvalidExportError).path;
  }
  throw new Error('expected a rejection');
};

describe('parseSessionExport', () => {
  it('normalises a valid document and defaults the optional tab fields', () => {
    const doc = parseSessionExport({
      ...base(),
      groups: [
        {
          name: '  Alpha  ',
          tabs: [{ url: 'https://a.com/1' }, { url: 'chrome://extensions', title: '  ' }],
        },
      ],
    });
    expect(doc.groups).toEqual([
      {
        name: 'Alpha',
        tabs: [
          { url: 'https://a.com/1', title: 'https://a.com/1', favIconUrl: null },
          { url: 'chrome://extensions', title: 'chrome://extensions', favIconUrl: null },
        ],
      },
    ]);
    expect(doc.keep).toBeUndefined();
  });

  it('rejects bad shape, naming the offending path', () => {
    expect(pathOf(null)).toBe('document');
    expect(pathOf({ ...base(), format: 'other' })).toBe('format');
    expect(pathOf({ ...base(), version: 2 })).toBe('version');
    expect(pathOf({ ...base(), session: { name: '   ' } })).toBe('session.name');
    expect(pathOf({ ...base(), groups: 'nope' })).toBe('groups');
    expect(pathOf({ ...base(), groups: [{ name: '', tabs: [] }] })).toBe('groups[0].name');
    expect(pathOf({ ...base(), groups: [{ name: 'g', tabs: [{ url: 'nope' }] }] })).toBe(
      'groups[0].tabs[0].url',
    );
    expect(pathOf({ ...base(), groups: [{ name: 'g', tabs: [{}] }] })).toBe(
      'groups[0].tabs[0].url',
    );
  });

  it('rejects more tabs than the cap', () => {
    const tabs = Array.from({ length: MAX_IMPORT_TABS + 1 }, (_, i) => ({
      url: `https://a.com/${i}`,
    }));
    expect(() => parseSessionExport({ ...base(), groups: [{ name: 'g', tabs }] })).toThrow(
      ExportTooLargeError,
    );
  });

  it('records the tab count it validated', () => {
    expect(parseSessionExport(base()).groups[0].tabs).toHaveLength(1);
  });
});

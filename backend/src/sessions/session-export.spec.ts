import { describe, it, expect } from 'vitest';
import {
  InvalidExportError,
  ExportTooLargeError,
  MAX_IMPORT_GROUPS,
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
          tabs: [{ url: 'https://a.com/1' }, { url: 'http://localhost:3000/page', title: '  ' }],
        },
      ],
    });
    expect(doc.groups).toEqual([
      {
        name: 'Alpha',
        tabs: [
          { url: 'https://a.com/1', title: 'https://a.com/1', favIconUrl: null },
          {
            url: 'http://localhost:3000/page',
            title: 'http://localhost:3000/page',
            favIconUrl: null,
          },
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

  it('rejects non-http(s) URL schemes', () => {
    for (const url of [
      'javascript:alert(1)',
      'data:text/html,<script>',
      'file:///etc/passwd',
      'chrome://extensions',
    ]) {
      expect(pathOf({ ...base(), groups: [{ name: 'g', tabs: [{ url }] }] })).toBe(
        'groups[0].tabs[0].url',
      );
    }
  });

  it('sanitises unsafe or oversized favIconUrl values while keeping valid ones', () => {
    const validDataIcon = 'data:image/png;base64,iVBORw0KGgo=';
    const doc = parseSessionExport({
      ...base(),
      groups: [
        {
          name: 'g',
          tabs: [
            { url: 'https://a.com/1', favIconUrl: 'https://a.com/fav.ico' },
            { url: 'https://a.com/2', favIconUrl: validDataIcon },
            { url: 'https://a.com/3', favIconUrl: 'javascript:alert(1)' },
            { url: 'https://a.com/4', favIconUrl: 'https://a.com/' + 'x'.repeat(2050) },
          ],
        },
      ],
    });
    expect(doc.groups[0].tabs.map((t) => t.favIconUrl)).toEqual([
      'https://a.com/fav.ico',
      validDataIcon,
      null,
      null,
    ]);
  });

  it('rejects more groups than the cap', () => {
    const groups = Array.from({ length: MAX_IMPORT_GROUPS + 1 }, (_, i) => ({
      name: `g-${i}`,
      tabs: [],
    }));
    expect(() => parseSessionExport({ ...base(), groups })).toThrow(ExportTooLargeError);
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

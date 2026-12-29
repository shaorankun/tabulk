export const EXPORT_FORMAT = 'tabulk-session';
export const EXPORT_VERSION = 1;
export const MAX_IMPORT_TABS = 20_000;
export const MAX_IMPORT_GROUPS = 2_000;
export const MAX_FAVICON_URL_LENGTH = 2048;
/** The HTTP body limit main.ts applies; 413 is what the client sees above it (IE7). */
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

export interface ExportedTab {
  url: string;
  title: string;
  favIconUrl: string | null;
}

export interface ExportedGroup {
  name: string;
  tabs: ExportedTab[];
}

export interface SessionExportDoc {
  format: string;
  version: number;
  exportedAt: string;
  session: { name: string };
  groups: ExportedGroup[];
  keep?: string[];
  closedSince?: Record<string, number>;
}

export class InvalidExportError extends Error {
  constructor(readonly path: string) {
    super(path);
    this.name = 'InvalidExportError';
  }
}

export class ExportTooLargeError extends Error {
  constructor(
    readonly count: number,
    readonly max: number,
  ) {
    super(`export-too-large: ${count} > ${max}`);
    this.name = 'ExportTooLargeError';
  }
}

const asRecord = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : null;

const SAFE_DATA_IMAGE_RE =
  /^data:image\/(png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/i;

const isHttpUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const isSafeFavIconUrl = (value: string): boolean =>
  value.length <= MAX_FAVICON_URL_LENGTH &&
  (isHttpUrl(value) || SAFE_DATA_IMAGE_RE.test(value));

/**
 * Validates an import document and normalises the optional tab fields. Every rejection names the
 * path it failed on because the file is meant to be hand-edited (IE7).
 */
export function parseSessionExport(input: unknown): SessionExportDoc {
  const doc = asRecord(input);
  if (!doc) throw new InvalidExportError('document');
  if (doc.format !== EXPORT_FORMAT) throw new InvalidExportError('format');
  if (doc.version !== EXPORT_VERSION) throw new InvalidExportError('version');

  const session = asRecord(doc.session);
  const name = typeof session?.name === 'string' ? session.name.trim() : '';
  if (!name || name.length > 120) throw new InvalidExportError('session.name');

  if (!Array.isArray(doc.groups)) throw new InvalidExportError('groups');
  if (doc.groups.length > MAX_IMPORT_GROUPS) {
    throw new ExportTooLargeError(doc.groups.length, MAX_IMPORT_GROUPS);
  }
  let count = 0;
  const groups = doc.groups.map((rawGroup, gi): ExportedGroup => {
    const groupPath = `groups[${gi}]`;
    const group = asRecord(rawGroup);
    if (!group) throw new InvalidExportError(groupPath);
    const groupName = typeof group.name === 'string' ? group.name.trim() : '';
    if (!groupName || groupName.length > 200) {
      throw new InvalidExportError(`${groupPath}.name`);
    }
    if (!Array.isArray(group.tabs)) throw new InvalidExportError(`${groupPath}.tabs`);
    const tabs = group.tabs.map((rawTab, ti): ExportedTab => {
      const tabPath = `${groupPath}.tabs[${ti}]`;
      const tab = asRecord(rawTab);
      if (!tab) throw new InvalidExportError(tabPath);
      if (typeof tab.url !== 'string' || !isHttpUrl(tab.url)) {
        throw new InvalidExportError(`${tabPath}.url`);
      }
      const title =
        typeof tab.title === 'string' && tab.title.trim() ? tab.title.trim() : tab.url;
      const favIconUrl =
        typeof tab.favIconUrl === 'string' && isSafeFavIconUrl(tab.favIconUrl)
          ? tab.favIconUrl
          : null;
      count += 1;
      return { url: tab.url, title, favIconUrl };
    });
    return { name: groupName, tabs };
  });

  if (count > MAX_IMPORT_TABS) throw new ExportTooLargeError(count, MAX_IMPORT_TABS);

  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: typeof doc.exportedAt === 'string' ? doc.exportedAt : new Date().toISOString(),
    session: { name },
    groups,
  };
}
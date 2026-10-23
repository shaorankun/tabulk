export const EXPORT_FORMAT = 'tabulk-session';
export const EXPORT_VERSION = 1;
export const MAX_IMPORT_TABS = 20_000;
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

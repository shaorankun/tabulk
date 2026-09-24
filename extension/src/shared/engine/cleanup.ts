export const GRACE_MS = 120_000;

export interface CleanupInput {
  existing: { id: string; url: string }[];
  openUrls: string[];
  keepUrls: string[];
  closedSince: Record<string, number>;
  now: number;
  graceMs?: number;
}

export interface CleanupResult {
  toDelete: string[];
  closedSinceNext: Record<string, number>;
}

export function planCleanup(input: CleanupInput): CleanupResult {
  const graceMs = input.graceMs ?? GRACE_MS;
  const open = new Set(input.openUrls);
  const keep = new Set(input.keepUrls);
  const toDelete: string[] = [];
  const closedSinceNext: Record<string, number> = {};

  for (const tab of input.existing) {
    if (open.has(tab.url)) continue;
    if (keep.has(tab.url)) continue;
    const firstSeen = input.closedSince[tab.url];
    if (firstSeen === undefined) {
      closedSinceNext[tab.url] = input.now;
      continue;
    }
    if (input.now - firstSeen >= graceMs) {
      toDelete.push(tab.id);
    } else {
      closedSinceNext[tab.url] = firstSeen;
    }
  }

  return { toDelete, closedSinceNext };
}

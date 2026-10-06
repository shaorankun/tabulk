import type { BackendGroup, BackendTab } from '../types';
import { normaliseUrl } from './normaliseUrl';

export interface DuplicateCluster {
  /** The normalised URL shared by all tabs in this cluster. */
  normalisedUrl: string;
  /** The tab to keep — the most recently accessed. */
  keep: BackendTab;
  /** The tabs to offer for removal, sorted by lastAccessedAt desc. */
  duplicates: BackendTab[];
}

export interface MaintenanceReport {
  duplicates: DuplicateCluster[];
  staleTabs: BackendTab[];
  staleThresholdDays: number;
  generatedAt: number;
}

function accessTime(tab: BackendTab): number {
  return tab.lastAccessedAt ? new Date(tab.lastAccessedAt).getTime() : 0;
}

export function runMaintenance(
  groups: BackendGroup[],
  staleThresholdDays: number,
  now: number = Date.now(),
): MaintenanceReport {
  const allTabs = groups.flatMap((g) => g.tabs);

  // --- Duplicates ---
  const byNorm = new Map<string, BackendTab[]>();
  for (const t of allTabs) {
    const key = normaliseUrl(t.url);
    const arr = byNorm.get(key);
    if (arr) arr.push(t);
    else byNorm.set(key, [t]);
  }

  const duplicates: DuplicateCluster[] = [];
  for (const [normalisedUrl, tabs] of byNorm) {
    if (tabs.length < 2) continue;
    // Sort by lastAccessedAt descending; the first is the keep
    tabs.sort((a, b) => accessTime(b) - accessTime(a));
    duplicates.push({
      normalisedUrl,
      keep: tabs[0],
      duplicates: tabs.slice(1),
    });
  }

  // --- Stale ---
  const staleTabs: BackendTab[] = [];
  if (staleThresholdDays !== -1) {
    const cutoff = now - staleThresholdDays * 86_400_000;
    for (const t of allTabs) {
      if (!t.lastAccessedAt) continue; // null = unknown, not old
      if (new Date(t.lastAccessedAt).getTime() < cutoff) {
        staleTabs.push(t);
      }
    }
    // Sort stale by access time ascending (oldest first)
    staleTabs.sort((a, b) => accessTime(a) - accessTime(b));
  }

  return { duplicates, staleTabs, staleThresholdDays, generatedAt: now };
}

import type { ApiClient } from '../shared/apiClient';
import {
  runMaintenance,
  toLiveTab,
  clusterLiveDuplicates,
  planStaleArchive,
  ARCHIVED_GROUP_TITLE,
  TAB_GROUP_ID_NONE,
  type LiveTab,
} from '../shared/engine/maintenance';
import { setSessionReport } from '../shared/storage';
import type { Settings } from '../shared/types';
import { appendClientAction } from './adapters';

/**
 * Group every entry's copies into the per-window `Archived` group: one group per window
 * per run (seeded from existing Archived groups in `live`), created through tabs.group -
 * chrome.tabGroups has no create method (P2b) - and titled through tabGroups.update. A failed
 * title write ungroups what it just grouped so no half-created untitled group survives, and the
 * row url comes back in failedUrls (M7) instead of vanishing from the panel.
 */
export async function executeArchivePlan(
  entries: { url: string; tabs: LiveTab[] }[],
  titles: Map<number, string | undefined>,
  live: LiveTab[] = [],
): Promise<{ failedUrls: string[]; archived: { id: number; url: string; windowId: number }[] }> {
  const failedUrls: string[] = [];
  const archived: { id: number; url: string; windowId: number }[] = [];
  const windowArchivedId = new Map<number, number>();
  for (const tab of live) {
    if (
      tab.groupId !== TAB_GROUP_ID_NONE &&
      titles.get(tab.groupId) === ARCHIVED_GROUP_TITLE &&
      !windowArchivedId.has(tab.windowId)
    ) {
      windowArchivedId.set(tab.windowId, tab.groupId);
    }
  }
  for (const entry of entries) {
    const pending = entry.tabs.filter((t) => titles.get(t.groupId) !== ARCHIVED_GROUP_TITLE);
    if (!pending.length) continue;
    const byId = new Map(pending.map((t) => [t.id, t]));
    const byWindow = new Map<number, number[]>();
    for (const t of pending) {
      const ids = byWindow.get(t.windowId);
      if (ids) ids.push(t.id);
      else byWindow.set(t.windowId, [t.id]);
    }
    let entryFailed = false;
    for (const [windowId, ids] of byWindow) {
      const push = () => {
        for (const id of ids) archived.push({ id, url: byId.get(id)!.url, windowId });
      };
      try {
        const cached = windowArchivedId.get(windowId);
        if (cached !== undefined) {
          await chrome.tabs.group({ tabIds: ids, groupId: cached });
          push();
          continue;
        }
        const groupId = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId } });
        try {
          await chrome.tabGroups.update(groupId, { title: ARCHIVED_GROUP_TITLE });
        } catch (titleError) {
          try {
            await chrome.tabs.ungroup(ids);
          } catch {
            // best effort: the copies may already be gone
          }
          throw titleError;
        }
        windowArchivedId.set(windowId, groupId);
        push();
      } catch {
        entryFailed = true;
      }
    }
    if (entryFailed) failedUrls.push(entry.url);
  }
  return { failedUrls, archived };
}

/**
 * Re-fetch the session after cleanup/sync and store the maintenance report.
 * Best-effort on purpose: a failed sweep must never change the handler's
 * response, so the previous report simply stays until the next pass.
 */
export async function sweepAndStoreReport(
  client: ApiClient,
  token: string,
  sessionId: string,
  settings: Settings,
  windowId: number | null,
): Promise<void> {
  try {
    const fresh = await client.getSession(token, sessionId);
    const rowReport = runMaintenance(fresh.groups, settings.staleThresholdDays ?? 30);
    let live: LiveTab[] = [];
    if (windowId !== null) {
      try {
        live = (await chrome.tabs.query({ windowId }))
          .map(toLiveTab)
          .filter((t): t is LiveTab => t !== null);
      } catch {
        // no live view: the row-only report below still gets written
      }
    }
    const liveDuplicates = clusterLiveDuplicates(live);

    let staleTabs = rowReport.staleTabs;
    const titles = new Map<number, string | undefined>();
    if (rowReport.staleTabs.length > 0) {
      // Read every group title in the window even with auto-archive off: both so the panel knows
      // which rows are already archived and so executeArchivePlan reuses an existing Archived group.
      const grouped = new Set(
        live.map((t) => t.groupId).filter((id) => id !== TAB_GROUP_ID_NONE),
      );
      for (const id of grouped) {
        try {
          titles.set(id, (await chrome.tabGroups.get(id)).title);
        } catch {
          titles.set(id, undefined); // unknown: the plan lists the row instead of archiving
        }
      }
      const plan = planStaleArchive(
        rowReport.staleTabs,
        live,
        titles,
        settings.autoArchiveStale,
      );
      const archiveEntries = plan.archive.map((entry) => ({
        url: entry.row.url,
        tabs: entry.tabs,
      }));
      const { failedUrls, archived } = archiveEntries.length
        ? await executeArchivePlan(archiveEntries, titles, live)
        : {
            failedUrls: [] as string[],
            archived: [] as { id: number; url: string; windowId: number }[],
          };
      const failedSet = new Set(failedUrls);
      staleTabs = [
        ...plan.listed,
        ...plan.archive.filter((entry) => failedSet.has(entry.row.url)).map((entry) => entry.row),
      ];
      if (archived.length) {
        await appendClientAction({
          kind: 'stale-archive',
          tabIds: archived.map((a) => a.id),
          tabs: archived.map((a) => ({ url: a.url, windowId: a.windowId })),
          sessionId,
        });
      }
    }

    staleTabs = staleTabs.map((row) => {
      const copies = live.filter((t) => t.url === row.url);
      return {
        ...row,
        live: copies.length > 0,
        archivable: copies.some((t) => titles.get(t.groupId) !== ARCHIVED_GROUP_TITLE),
        archived:
          copies.length > 0 &&
          copies.every((t) => titles.get(t.groupId) === ARCHIVED_GROUP_TITLE),
      };
    });

    await setSessionReport(sessionId, { ...rowReport, staleTabs, liveDuplicates });
  } catch {
    // keep the previous report
  }
}

import { UiToSw, SwResponse, StatePayload, LoadPreview } from '../shared/protocol';
import { captureWindow } from '../shared/engine/capture';
import { mergeTabs } from '../shared/engine/merge';
import { planRestore, executeRestore, RestoreAdapter } from '../shared/engine/restore';
import {
  applyWindowSort,
  planUngroup,
  planWindowSort,
  type WindowSortAdapter,
} from '../shared/engine/windowSort';
import { chromeAdapter } from '../shared/chromeAdapter';
import { apiClientFor } from '../shared/apiClient';
import type { ApiClient, ApiError } from '../shared/apiClient';
import { exportFilename, MAX_IMPORT_BYTES } from '../shared/exportFile';
import { planCleanup } from '../shared/engine/cleanup';
import { observeWindow, isHttpUrl, planLoad } from '../shared/engine/load';
import { applyClientAction, ChromeUndoAdapter } from '../shared/engine/clientUndo';
import { pushClientEntry, newClientEntryId, stepClientHistory, replaceClientEntry, resolveEntryTabs, canStep, needsLiveIds } from '../shared/engine/clientHistory';
import {
  runMaintenance,
  toLiveTab,
  pickKeeper,
  clusterLiveDuplicates,
  planStaleArchive,
  ARCHIVED_GROUP_TITLE,
  TAB_GROUP_ID_NONE,
  type LiveTab,
  type LiveDuplicateCluster,
} from '../shared/engine/maintenance';
import type {
  BackendTab,
  BackendSession,
  CapturedTab,
  Settings,
  ClientHistoryEntry,
  RestoreCursor,
  TabIdentity,
  WindowBinding,
} from '../shared/types';
import { syncBadge } from './badge';
import { scheduleFlush } from './alarms';
import { flushSavings, recordReopened, recordSavings } from './savings';
import {
  getSettings,
  getToken,
  setToken,
  clearToken,
  clearAccountData,
  normalizeApiBaseUrl,
  getBindings,
  updateBindings,
  getBindingForSession,
  removeBindingForWindow,
  getBuffer,
  pushBuffer,
  removeBufferItem,
  getRestoreCursor,
  setRestoreCursor,
  getKeepTabUrls,
  setKeepTabUrls,
  getKeepBySession,
  getSessionKeep,
  setSessionKeep,
  seedSessionKeep,
  getSessionClosedSince,
  setSessionClosedSince,
  setSessionReport,
  setSetting,
  getClientHistory,
  setClientHistory,
} from '../shared/storage';

const COMMIT_POLL_MS = 200;

/** True once the tab has a committed url, so discarding it keeps its url and title (LS3). */
const waitForCommit = async (tabId: number, timeoutMs: number): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.url) return true;
    } catch {
      return false;
    }
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, COMMIT_POLL_MS));
  }
};

const discardTab = async (tabId: number): Promise<void> => {
  await chrome.tabs.discard(tabId);
};

const restorationAdapter: RestoreAdapter = {
  createTab: async ({ windowId, url }) => {
    const tab = await chrome.tabs.create({ windowId, url, active: false });
    return tab.id ?? -1;
  },
  groupTabs: async (tabIds, chromeGroupId) => {
    const groupId = await chrome.tabs.group({
      tabIds,
      ...(chromeGroupId ? { groupId: Number(chromeGroupId) } : {}),
    });
    return String(groupId);
  },
  updateGroup: async (chromeGroupId, opts) => {
    await chrome.tabGroups.update(Number(chromeGroupId), {
      title: opts.title,
      color: opts.color as chrome.tabGroups.ColorEnum,
    });
  },
  waitForCommit,
  discard: discardTab,
};

const clientUndoAdapter: ChromeUndoAdapter = {
  remove: async (ids) => {
    await chrome.tabs.remove(ids);
  },
  create: async ({ windowId, url }) => {
    if (!isHttpUrl(url)) return null;
    let tab: chrome.tabs.Tab;
    try {
      tab = await chrome.tabs.create({ windowId, url });
    } catch {
      // The window is gone (a durable entry after a restart): open in the current window.
      tab = await chrome.tabs.create({ url });
    }
    return typeof tab.id === 'number' ? tab.id : null;
  },
  ungroup: async (ids) => {
    await chrome.tabs.ungroup(ids);
  },
  group: async (ids, windowId) => {
    const groupId = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId } });
    await chrome.tabGroups.update(groupId, { title: ARCHIVED_GROUP_TITLE });
  },
};

const windowSortAdapter: WindowSortAdapter = {
  queryTabs: async (windowId) =>
    (await chrome.tabs.query({ windowId })).map((t, i) => ({
      id: t.id ?? -1,
      url: t.url ?? '',
      pinned: t.pinned === true,
      groupId: t.groupId ?? TAB_GROUP_ID_NONE,
      index: t.index ?? i,
    })),
  move: async (windowId, tabIds, index) => {
    const moved = await chrome.tabs.move(tabIds, { windowId, index });
    // Starting inside the pinned prefix resolves with fewer tabs and changes nothing (measured
    // on Edge 156), so a short result is a failed sort, not a successful one.
    if (moved.length !== tabIds.length) throw new Error('move-incomplete');
  },
  group: async (windowId, tabIds) =>
    chrome.tabs.group({ tabIds, createProperties: { windowId } }),
  groupInto: async (groupId, tabIds) => {
    await chrome.tabs.group({ tabIds, groupId });
  },
  updateGroup: async (groupId, opts) => {
    await chrome.tabGroups.update(groupId, {
      title: opts.title,
      color: opts.color as chrome.tabGroups.ColorEnum,
    });
  },
  ungroup: async (tabIds) => {
    await chrome.tabs.ungroup(tabIds);
  },
};

/** The live tabs reduced to what resolution needs; a tab without a numeric id is skipped. */
async function liveTabsSnapshot(): Promise<TabIdentity[]> {
  const tabs = (await chrome.tabs.query({})) ?? [];
  return tabs
    .filter((t) => typeof t.id === 'number')
    .map((t) => ({ id: t.id as number, url: t.url ?? '', windowId: t.windowId }));
}

/** The binding only counts as loaded when it still carries the session it was bound to. */
async function loadedBinding(sessionId: string): Promise<WindowBinding | null> {
  const binding = await getBindingForSession(sessionId);
  return binding?.sessionId ? binding : null;
}

/**
 * W18: deleting a row of a loaded session removes its open copy from that session's window.
 * Otherwise the tab stays open and the next capture re-adds the row, so the delete looks
 * undone a sync later. Best effort: the backend delete already happened, so a failure here
 * must not turn the response into an error.
 */
async function closeUrlsInSessionWindow(sessionId: string, urls: string[]): Promise<number> {
  if (!sessionId || !urls.length) return 0;
  const binding = await loadedBinding(sessionId);
  if (!binding) return 0;
  const wanted = new Set(urls);
  const open = await chrome.tabs.query({ windowId: binding.windowId }).catch(() => []);
  const closing = open.filter(
    (t) => typeof t.id === 'number' && t.url && wanted.has(t.url),
  );
  if (!closing.length) return 0;
  try {
    await chrome.tabs.remove(closing.map((t) => t.id as number));
  } catch {
    return 0;
  }
  await recordSavings('close', closing.map((t) => ({ url: t.url, discarded: t.discarded })));
  return closing.length;
}

async function cleanupSession(
  token: string,
  client: ApiClient,
  session: { groups: { tabs: { id: string; url: string }[] }[] },
  binding: WindowBinding | null,
): Promise<number> {
  // Dormant sessions are never cleaned (W5): no binding means no live window to observe.
  if (!binding?.sessionId) return 0;
  const sessionId = binding.sessionId;
  let open: chrome.tabs.Tab[] = [];
  try {
    open = await chrome.tabs.query({ windowId: binding.windowId });
  } catch {
    return 0;
  }
  const openUrls = [...new Set(open.map((t) => t.url ?? '').filter(isHttpUrl))];
  const existing = session.groups.flatMap((g) => g.tabs.map((t) => ({ id: t.id, url: t.url })));
  const keepUrls = await seedSessionKeep(sessionId, existing.map((t) => t.url));
  const previousClosed = await getSessionClosedSince(sessionId);
  const { observed, closedSince } = observeWindow({
    previous: binding.observedUrls ?? [],
    windowUrls: openUrls,
    closedSince: previousClosed,
  });
  const { toDelete, closedSinceNext } = planCleanup({
    existing,
    openUrls,
    keepUrls,
    closedSince,
    observedUrls: observed,
    now: Date.now(),
  });
  await setSessionClosedSince(sessionId, closedSinceNext);
  // A legacy binding starts with no observedUrls: this first pass observes the window and
  // deletes nothing, because every observed url is open (W5/W14).
  await updateBindings((list) => {
    const idx = list.findIndex(
      (b) => b.windowId === binding.windowId && b.sessionId === sessionId,
    );
    if (idx === -1) return list;
    const next = [...list];
    next[idx] = { ...next[idx], observedUrls: observed };
    return next;
  });
  const byId = new Map(existing.map((t) => [t.id, t.url]));
  for (const id of toDelete) {
    try {
      await client.deleteTab(token, id, 'cleanup');
      // Only a delete the backend accepted counts as saved memory.
      await recordSavings('close', [{ url: byId.get(id) }]);
    } catch {
      // skip: cleanup must not fail capture/sync, retry on the next pass
    }
  }
  if (toDelete.length) {
    await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
  }
  return toDelete.length;
}

interface CaptureOutcome {
  tabs: CapturedTab[];
  session: BackendSession;
  result?: { added: number; duplicates: number; total: number };
  error?: 'queued-offline' | 'session-expired';
}

/**
 * Reads a window and merges it into one session. A network or auth failure queues the payload
 * instead of failing the capture, exactly as the old inline CAPTURE_NOW body did.
 */
async function captureIntoSession(
  token: string,
  client: ApiClient,
  windowId: number,
  sessionId: string,
): Promise<CaptureOutcome> {
  const tabs = await captureWindow(chromeAdapter, windowId);
  const session = await client.getSession(token, sessionId);
  const existing = session.groups.flatMap((g) =>
    g.tabs.map((t) => ({ url: t.url, title: t.title, favIconUrl: t.favIconUrl, groupName: g.name })),
  );
  const { toAdd, toRefresh, toMove } = mergeTabs(existing, tabs);
  try {
    const result = await client.syncMerge(token, sessionId, [...toAdd, ...toRefresh, ...toMove]);
    return { tabs, session, result };
  } catch (e: any) {
    if (e?.kind === 'network' || e?.kind === 'auth') {
      await pushBuffer({ sessionId, tabs: [...toAdd, ...toRefresh, ...toMove], queuedAt: Date.now() });
      if (e.kind === 'auth') await clearToken();
      return { tabs, session, error: e.kind === 'auth' ? 'session-expired' : 'queued-offline' };
    }
    throw e;
  }
}

/** Merges already-captured tabs into a session; a network failure queues them (W3). */
async function syncTabsInto(
  token: string,
  client: ApiClient,
  sessionId: string,
  tabs: CapturedTab[],
): Promise<void> {
  const session = await client.getSession(token, sessionId);
  const existing = session.groups.flatMap((g) =>
    g.tabs.map((t) => ({ url: t.url, title: t.title, favIconUrl: t.favIconUrl, groupName: g.name })),
  );
  const { toAdd, toRefresh, toMove } = mergeTabs(existing, tabs);
  try {
    await client.syncMerge(token, sessionId, [...toAdd, ...toRefresh, ...toMove]);
  } catch (e: any) {
    if (e?.kind === 'network') {
      await pushBuffer({ sessionId, tabs: [...toAdd, ...toRefresh, ...toMove], queuedAt: Date.now() });
      return;
    }
    throw e; // auth and http abort the load, nothing has been closed yet
  }
}

/** The live window tabs reduced to what `planLoad` needs. */
function tabPlanInput(tabs: chrome.tabs.Tab[]): { id: number; url?: string }[] {
  return tabs
    .filter((t) => typeof t.id === 'number')
    .map((t) => ({ id: t.id as number, url: t.url }));
}

/** Appends one reversible Chrome-only mutation to the session client history (P5d-D1). */
async function appendClientAction(entry: Omit<ClientHistoryEntry, 'id' | 'createdAt'>): Promise<void> {
  const history = (await getClientHistory()) ?? { entries: [], cursor: 0 };
  await setClientHistory(
    pushClientEntry(history, { ...entry, id: newClientEntryId(), createdAt: Date.now() }),
  );
}

/**
 * Group every entry's copies into the per-window `Archived` group: one group per window
 * per run (the run-local Map is the cache), created through tabs.group - chrome.tabGroups
 * has no create method (P2b) - and titled through tabGroups.update. A failed title write
 * ungroups what it just grouped so no half-created untitled group survives, and the row
 * url comes back in failedUrls (M7) instead of vanishing from the panel.
 */
async function executeArchivePlan(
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
    // Already in the Archived group: grouping it again would create a second group with the
    // same title, so it is left where it is and never recorded as a new archive (W19).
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
 * The live half (open tabs -> liveDuplicates) has its own inner guard: if the
 * live query throws, the row-only report below still gets written.
 */
async function sweepAndStoreReport(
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
        live
          .map((t) => t.groupId)
          .filter((id) => id !== TAB_GROUP_ID_NONE),
      );
      for (const id of grouped) {
        try {
          titles.set(id, (await chrome.tabGroups.get(id)).title);
        } catch {
          titles.set(id, undefined); // unknown: the plan lists the row instead of archiving
        }
      }
      const plan = planStaleArchive(
        rowReport.staleTabs, live, titles, settings.autoArchiveStale,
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

    // A row with a live copy is archivable unless every copy already sits in the Archived
    // group - clicking again would only churn it. A ghost has nothing to move. The panel uses
    // both flags to disable an action that would do nothing.
    staleTabs = staleTabs.map((row) => {
      const copies = live.filter((t) => t.url === row.url);
      return {
        ...row,
        live: copies.length > 0,
        archivable: copies.some((t) => titles.get(t.groupId) !== ARCHIVED_GROUP_TITLE),
        // Every open copy already sits in Archived: the row is done, not pending (W19).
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

/**
 * The delete is 204 and the split response carries no operation id, so read the newest log row
 * right after the mutation and only attach it when the kind matches. A mismatch or a failed read
 * degrades to no Undo, never to undoing an unrelated operation (P5b-D4).
 */
async function borrowOperationId(
  client: ApiClient,
  token: string,
  kind: 'tab-delete' | 'split' | 'group-delete' | 'session-delete',
): Promise<string | undefined> {
  try {
    const rows = await client.getOperations(token, 1);
    return rows[0]?.kind === kind ? rows[0].id : undefined;
  } catch {
    return undefined;
  }
}

export async function handleMessage(
  msg: UiToSw,
  senderWindowId?: number,
): Promise<SwResponse> {
  try {
    switch (msg.type) {
      case 'GET_STATE': {
        const settings = await getSettings();
        const bindings = await getBindings();
        const token = await getToken();
        const safeApiBaseUrl = normalizeApiBaseUrl(settings.apiBaseUrl);
        let sessions: StatePayload['sessions'] = [];
        let tokenPresent = Boolean(token);
        if (token && safeApiBaseUrl) {
          const client = apiClientFor(safeApiBaseUrl);
          try {
            sessions = await client.getSessions(token);
          } catch (e) {
            if ((e as { kind?: string })?.kind === 'auth') {
              await clearToken();
              tokenPresent = false;
            }
            sessions = [];
          }
        }
        const windowId = senderWindowId ?? (await chrome.windows.getCurrent()).id ?? -1;
        const openUrlsBySession: Record<string, string[]> = {};
        await Promise.all(
          bindings.map(async (b) => {
            if (!b.sessionId) return;
            const tabs = await chrome.tabs.query({ windowId: b.windowId }).catch(() => []);
            openUrlsBySession[b.sessionId] = [
              ...new Set(tabs.map((t) => t.url ?? '').filter(isHttpUrl)),
            ];
          }),
        );
        const keepBySession = await getKeepBySession();
        const activeBinding = bindings.find((b) => b.windowId === windowId);
        const activeSession = activeBinding
          ? sessions.find((s) => s.id === activeBinding.sessionId)
          : undefined;
        const data: StatePayload = {
          settings,
          bindings,
          tokenPresent,
          sessions,
          currentWindowId: windowId,
          groupCount: activeSession?.groupCount ?? 0,
          openUrlsBySession,
          keepBySession,
          dirty: bindings.some((b) => b.dirty),
        };
        return { ok: true, data };
      }
      case 'CAPTURE_NOW': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const windowId =
          msg.windowId ?? senderWindowId ?? (await chrome.windows.getCurrent()).id ?? -1;
        const bindings = await getBindings();
        const binding = bindings.find((b) => b.windowId === windowId) ?? null;
        if (!binding?.sessionId) return { ok: false, error: 'no-session-binding' };
        const sessionId = binding.sessionId;
        const client = apiClientFor(settings.apiBaseUrl);
        let outcome: CaptureOutcome;
        try {
          outcome = await captureIntoSession(token, client, windowId, sessionId);
        } catch (e) {
          // A dead window (closed since the binding) removes the binding, W10.
          if (!(await chrome.windows.get(windowId).catch(() => null))) {
            await removeBindingForWindow(windowId);
            await syncBadge();
            return { ok: false, error: 'window-gone' };
          }
          throw e;
        }
        if (outcome.error) return { ok: false, error: outcome.error };
        const result = outcome.result!;
        // A load can rebind this window while the capture is in flight. The capture is still
        // valid (it saved the outgoing session), but writing the snapshot's binding back would
        // undo the load, and cleanup would then act on the wrong session's window.
        if ((await getBindings()).find((b) => b.windowId === windowId)?.sessionId === sessionId) {
          await updateBindings((list) => {
            const idx = list.findIndex(
              (b) => b.windowId === windowId && b.sessionId === sessionId,
            );
            if (idx === -1) return list;
            const next = [...list];
            next[idx] = { ...next[idx], dirty: false, lastSyncAt: Date.now() };
            return next;
          });
          await syncBadge();
          await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
          await cleanupSession(token, client, outcome.session, binding);
          await sweepAndStoreReport(client, token, sessionId, settings, windowId);
        }
        await flushSavings();
        return { ok: true, data: { ...result } };
      }
      case 'LOAD_PREVIEW': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        const session = await client.getSession(token, msg.sessionId);
        const windowId = senderWindowId ?? (await chrome.windows.getCurrent()).id ?? -1;
        const bindings = await getBindings();
        const mine = bindings.find((b) => b.windowId === windowId) ?? null;
        const other = bindings.find(
          (b) => b.sessionId === msg.sessionId && b.windowId !== windowId,
        ) ?? null;
        const loadedInWindowId = other && (await chrome.windows.get(other.windowId).catch(() => null))
          ? other.windowId
          : undefined;
        const targetUrls = session.groups.flatMap((g) => g.tabs.map((t) => t.url));
        if (mine?.sessionId === msg.sessionId) {
          return {
            ok: true,
            data: {
              targetName: session.name, close: 0, open: 0, strays: 0,
              targetEmpty: targetUrls.length === 0, alreadyLoaded: true,
            } satisfies LoadPreview,
          };
        }
        const tabs = await chrome.tabs.query({ windowId }).catch(() => []);
        const plan = planLoad({
          targetUrls,
          windowTabs: tabs
            .filter((t) => typeof t.id === 'number')
            .map((t) => ({ id: t.id as number, url: t.url })),
          fromBound: Boolean(mine?.sessionId),
        });
        return {
          ok: true,
          data: {
            targetName: session.name,
            close: plan.close.length,
            open: plan.open.length,
            strays: plan.strays.length,
            targetEmpty: targetUrls.length === 0,
            alreadyLoaded: false,
            ...(loadedInWindowId !== undefined ? { loadedInWindowId } : {}),
          } satisfies LoadPreview,
        };
      }
      case 'LOAD_SESSION': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        const windowId = senderWindowId ?? (await chrome.windows.getCurrent()).id ?? -1;
        const session = await client.getSession(token, msg.sessionId);
        let bindings = await getBindings();
        const other = bindings.find(
          (b) => b.sessionId === msg.sessionId && b.windowId !== windowId,
        );
        if (other) {
          if (await chrome.windows.get(other.windowId).catch(() => null)) {
            await chrome.windows.update(other.windowId, { focused: true });
            return { ok: true, data: { closed: 0, opened: 0, reused: 0, focused: true } };
          }
          bindings = await updateBindings((list) =>
            list.filter((b) => b.windowId !== other.windowId),
          );
        }
        const mine = bindings.find((b) => b.windowId === windowId) ?? null;
        if (mine?.sessionId === msg.sessionId) {
          return { ok: true, data: { closed: 0, opened: 0, reused: 0 } };
        }

        // Capture the outgoing session before anything is closed: a failure here aborts the
        // load with the window untouched, so no tab is lost to a half-done swap (W3).
        if (mine?.sessionId) {
          try {
            const outcome = await captureIntoSession(token, client, windowId, mine.sessionId);
            if (outcome.error === 'session-expired') return { ok: false, error: 'load-capture-failed' };
          } catch {
            return { ok: false, error: 'load-capture-failed' };
          }
        }

        let targetUrls = session.groups.flatMap((g) => g.tabs.map((t) => t.url));
        let tabs = await chrome.tabs.query({ windowId }).catch(() => []);
        let plan = planLoad({
          targetUrls, windowTabs: tabPlanInput(tabs), fromBound: Boolean(mine?.sessionId),
        });
        let savedSessionId: string | undefined;

        if (!mine?.sessionId && plan.strays.length) {
          const strayUrls = new Set(
            tabs.filter((t) => t.id != null && plan.strays.includes(t.id)).map((t) => t.url ?? ''),
          );
          const captured = (await captureWindow(chromeAdapter, windowId))
            .filter((t) => strayUrls.has(t.url));
          try {
            if (msg.strays === 'new') {
              const created = await client.createSession(
                token, `Session ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
              );
              savedSessionId = created.id;
              await syncTabsInto(token, client, created.id, captured);
            } else if (msg.strays === 'merge') {
              await syncTabsInto(token, client, msg.sessionId, captured);
              targetUrls = [...new Set([...targetUrls, ...strayUrls])];
            }
          } catch {
            return { ok: false, error: 'load-capture-failed' };
          }
          tabs = await chrome.tabs.query({ windowId }).catch(() => []);
          plan = planLoad({
            targetUrls, windowTabs: tabPlanInput(tabs), fromBound: Boolean(mine?.sessionId),
          });
        }

        let keepAliveId: number | null = null;
        if (plan.close.length) {
          // Closing the last tab destroys the Chrome window before target tabs can open.
          if (plan.close.length >= tabs.length) {
            const keepAlive = await chrome.tabs.create({ windowId, active: false }).catch(() => null);
            keepAliveId = typeof keepAlive?.id === 'number' ? keepAlive.id : null;
          }
          const closing = tabs.filter((t) => t.id != null && plan.close.includes(t.id));
          try {
            await chrome.tabs.remove(plan.close);
            await recordSavings('close', closing.map((t) => ({ url: t.url, discarded: t.discarded })));
          } catch {
            // best effort: a tab that will not close is captured into the target next time
          }
        }

        const keptUrls = tabs
          .filter((t) => t.id != null && plan.keep.includes(t.id))
          .map((t) => t.url ?? '')
          .filter(isHttpUrl);
        const binding: WindowBinding = {
          windowId,
          sessionId: msg.sessionId,
          dirty: false,
          lastSyncAt: null,
          observedUrls: keptUrls,
        };
        // Rebind before opening: if the worker dies mid-open, the outgoing session is already safe
        // and the target's unopened urls are not observed, so cleanup can never delete them (W5).
        await updateBindings((list) => [
          ...list.filter((b) => b.windowId !== windowId && b.sessionId !== msg.sessionId),
          binding,
        ]);
        await setSessionClosedSince(msg.sessionId, {});
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });

        const groups = planRestore(session, keptUrls, 'missing');
        let opened = 0;
        if (groups.length) {
          const cursor: RestoreCursor = {
            sessionId: msg.sessionId,
            style: settings.restoreStyle,
            windowId,
            groups,
            tabCursor: 0,
            total: groups.reduce((n, g) => n + g.urls.length, 0),
            status: 'running',
          };
          const final = await executeRestore(restorationAdapter, cursor, {
            suspend: { enabled: settings.suspendBackgroundTabs },
            shouldCancel: async () => (await getRestoreCursor())?.status === 'cancelled',
            onProgress: (c) => void setRestoreCursor(c),
            onSuspended: (tabs) => void recordSavings('suspend', tabs),
          });
          if (final.status === 'done') await setRestoreCursor(null);
          opened = final.tabCursor;
          await recordReopened(groups.flatMap((g) => g.urls).map((url) => ({ url })));
        }
        if (keepAliveId !== null && opened > 0) {
          await chrome.tabs.remove(keepAliveId).catch(() => {});
        }

        const after = await chrome.tabs.query({ windowId }).catch(() => []);
        const observed = observeWindow({
          previous: keptUrls,
          windowUrls: after.map((t) => t.url ?? '').filter(isHttpUrl),
          closedSince: {},
        }).observed;
        await updateBindings((list) => [
          ...list.filter((b) => b.windowId !== windowId),
          { ...binding, observedUrls: observed },
        ]);
        return {
          ok: true,
          data: { closed: plan.close.length, opened, reused: plan.keep.length, savedSessionId },
        };
      }
      case 'SESSION_SAVE_WINDOW': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        // The popup has no sender.tab, so its window is the one that hosts the popup.
        const windowId = senderWindowId ?? (await chrome.windows.getCurrent()).id ?? -1;
        const tabs = await captureWindow(chromeAdapter, windowId);
        if (!tabs.length) return { ok: false, error: 'no-tabs' };
        const name = `Window ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
        const created = await client.createSession(token, name);
        await syncTabsInto(token, client, created.id, tabs);
        const observed = observeWindow({
          previous: [],
          windowUrls: tabs.map((t) => t.url),
          closedSince: {},
        }).observed;
        await updateBindings((list) => [
          ...list.filter((b) => b.windowId !== windowId && b.sessionId !== created.id),
          { windowId, sessionId: created.id, dirty: false, lastSyncAt: Date.now(), observedUrls: observed },
        ]);
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true, data: { sessionId: created.id } };
      }
      case 'SYNC_FLUSH': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const safeApiBaseUrl = normalizeApiBaseUrl(settings.apiBaseUrl);
        if (!safeApiBaseUrl) return { ok: false, error: 'invalid-api-url' };
        const client = apiClientFor(safeApiBaseUrl);
        let flushed = 0;
        for (;;) {
          const buf = await getBuffer();
          if (!buf.length) break;
          const head = buf[0];
          try {
            const session = await client.getSession(token, head.sessionId);
            // Same shape as the CAPTURE_NOW mapping above, and it has to be: merge.ts
            // can only tell a move from a duplicate when the backend group name is known,
            // so a replay without it resends every grouped buffered tab as a move.
            const existing = session.groups.flatMap((g) =>
              g.tabs.map((t) => ({ url: t.url, title: t.title, favIconUrl: t.favIconUrl, groupName: g.name })),
            );
            const { toAdd, toRefresh, toMove } = mergeTabs(existing, head.tabs);
            await client.syncMerge(token, head.sessionId, [...toAdd, ...toRefresh, ...toMove]);
            await removeBufferItem(head);
            flushed++;
          } catch (e: unknown) {
            const err = e as Partial<ApiError> | undefined;
            if (err?.kind === 'auth') {
              await clearToken();
              break;
            }
            if (
              err?.kind === 'server' &&
              typeof err.status === 'number' &&
              err.status >= 400 &&
              err.status < 500 &&
              err.status !== 408 &&
              err.status !== 429
            ) {
              await removeBufferItem(head);
              continue;
            }
            break;
          }
        }
        await flushSavings();
        return { ok: true, data: { flushed } };
      }
      case 'FLUSH_SAVINGS':
        return { ok: true, data: { sent: await flushSavings() } };
      case 'GET_SAVINGS': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const { apiBaseUrl } = await getSettings();
        try {
          const data = await apiClientFor(apiBaseUrl).getSavingsSummary(
            token,
            msg.days,
            msg.tzOffsetMinutes,
          );
          return { ok: true, data };
        } catch (e) {
          const kind = (e as ApiError).kind;
          return {
            ok: false,
            error:
              kind === 'auth'
                ? 'session-expired'
                : kind === 'network'
                  ? 'queued-offline'
                  : 'savings-load-failed',
          };
        }
      }
      case 'RESTORE': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const createdIds: number[] = [];
        const createdTabs: { url: string; windowId: number }[] = [];
        // Wrap the real adapter so every tab it creates is captured for the history entry.
        const restoreWithIds: RestoreAdapter = {
          ...restorationAdapter,
          createTab: async (opts) => {
            const id = await restorationAdapter.createTab(opts);
            if (id >= 0) {
              createdIds.push(id);
              createdTabs.push({ url: opts.url, windowId: opts.windowId });
            }
            return id;
          },
        };
        const binding = await getBindingForSession(msg.sessionId);
        if (!binding?.sessionId) return { ok: false, error: 'session-not-loaded' };
        const existing = await getRestoreCursor();
        // A cursor from another window (or a window that has since closed) is stale: resuming
        // it would finish the previous restore into the wrong place.
        const prev =
          !msg.groupId &&
          existing?.status === 'running' &&
          existing.sessionId === msg.sessionId &&
          existing.windowId === binding.windowId &&
          (await chrome.windows.get(binding.windowId).catch(() => null))
            ? existing
            : null;
        if (prev) {
          const final = await executeRestore(restoreWithIds, prev, {
            suspend: { enabled: settings.suspendBackgroundTabs },
            shouldCancel: async () => (await getRestoreCursor())?.status === 'cancelled',
            onProgress: (c) => {
              void setRestoreCursor(c);
            },
            onSuspended: (tabs) => void recordSavings('suspend', tabs),
          });
          await setRestoreCursor(final);
          if (final.status === 'done') await setRestoreCursor(null);
          if (createdIds.length) {
            await appendClientAction({
              kind: 'restore', tabIds: createdIds, tabs: createdTabs, sessionId: msg.sessionId,
            });
            await recordReopened(createdTabs);
          }
          return {
            ok: true,
            data: {
              created: Math.max(0, final.tabCursor - prev.tabCursor),
              status: final.status,
              windowId: prev.windowId,
            },
          };
        }
        const client = apiClientFor(settings.apiBaseUrl);
        const session = await client.getSession(token, msg.sessionId);
        const targetSession = msg.groupId
          ? { ...session, groups: session.groups.filter((g) => g.id === msg.groupId) }
          : session;
        if (msg.groupId && !targetSession.groups.length) {
          return { ok: false, error: 'group-not-found' };
        }
        const openTabs = await chrome.tabs.query({ windowId: binding.windowId }).catch(() => []);
        const openUrls = [...new Set(openTabs.map((t) => t.url ?? '').filter(isHttpUrl))];
        const groups = planRestore(targetSession, openUrls, msg.mode);
        if (!groups.length) return { ok: true, data: { created: 0 } };
        const groupsTotal = groups.reduce((n, g) => n + g.urls.length, 0);
        const cursor = {
          sessionId: msg.sessionId,
          style: settings.restoreStyle,
          windowId: binding.windowId,
          groups,
          tabCursor: 0,
          total: groupsTotal,
          status: 'running' as const,
        };
        await setRestoreCursor(cursor);
        const final = await executeRestore(restoreWithIds, cursor, {
          suspend: { enabled: settings.suspendBackgroundTabs },
          shouldCancel: async () => (await getRestoreCursor())?.status === 'cancelled',
          onProgress: (c) => {
            void setRestoreCursor(c);
          },
          onSuspended: (tabs) => void recordSavings('suspend', tabs),
        });
        await setRestoreCursor(final);
        if (final.status === 'done') await setRestoreCursor(null);
        if (createdIds.length) {
          await appendClientAction({ kind: 'restore', tabIds: createdIds, tabs: createdTabs, sessionId: msg.sessionId });
          await recordReopened(createdTabs);
        }
        return { ok: true, data: { created: final.tabCursor, status: final.status } };
      }
      case 'RESTORE_CANCEL': {
        const c = await getRestoreCursor();
        if (c) await setRestoreCursor({ ...c, status: 'cancelled' });
        return { ok: true };
      }
      case 'CLOSE_TO_SAVE': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        const windowId = senderWindowId ?? (await chrome.windows.getCurrent()).id ?? -1;
        const bindings = await getBindings();
        const mine = bindings.find((b) => b.windowId === windowId) ?? null;
        if (!mine?.sessionId) return { ok: false, error: 'session-not-loaded' };
        const sessionId = mine.sessionId;
        const outcome = await captureIntoSession(token, client, windowId, sessionId);
        if (outcome.error) return { ok: false, error: outcome.error };
        const group = msg.groupId
          ? outcome.session.groups.find((g) => g.id === msg.groupId)
          : null;
        if (msg.groupId && !group) return { ok: false, error: 'group-not-found' };
        // Include freshly captured tabs because outcome.session is the pre-sync snapshot.
        const freshUrls = (group
          ? outcome.tabs.filter((t) => (t.groupTitle || 'Synced') === group.name)
          : outcome.tabs
        ).map((t) => t.url);
        const targets = new Set([
          ...(group ? group.tabs : outcome.session.groups.flatMap((g) => g.tabs)).map((t) => t.url),
          ...freshUrls,
        ]);
        const tabs = await chrome.tabs.query({ windowId }).catch(() => []);
        const closing = tabs.filter(
          (t) => typeof t.id === 'number' && !!t.url && targets.has(t.url),
        );
        if (closing.length) {
          // Keep an empty window alive when closing all tabs from the popup (W13).
          if (closing.length >= tabs.length) {
            await chrome.tabs.create({ windowId, active: true }).catch(() => null);
          }
          try {
            await chrome.tabs.remove(closing.map((t) => t.id as number));
          } catch {
            // one unclosable tab should not abort the rest
          }
          await recordSavings('close', closing.map((t) => ({ url: t.url, discarded: t.discarded })));
        }
        const closedUrls = new Set(closing.map((t) => t.url as string));
        await updateBindings((list) =>
          list.map((b) =>
            b.windowId === windowId
              ? {
                  ...b,
                  dirty: false,
                  lastSyncAt: Date.now(),
                  observedUrls: (b.observedUrls ?? []).filter((u) => !closedUrls.has(u)),
                }
              : b,
          ),
        );
        if (closing.length) {
          await appendClientAction({
            kind: 'close-to-save',
            tabIds: closing.map((t) => t.id as number),
            tabs: closing.map((t) => ({ url: t.url as string, windowId })),
            sessionId,
          });
        }
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true, data: { closed: closing.length } };
      }
      case 'GET_SESSION': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        const binding = await getBindingForSession(msg.sessionId);
        let session: BackendSession;
        try {
          session = await client.getSession(token, msg.sessionId);
        } catch (e) {
          // A deleted session is an ordinary outcome of the refetch that races a delete, not
          // a failure: hand the manager a stable code so it can drop the dead selection
          // instead of painting the ErrorState over the whole page (W20).
          if ((e as ApiError).status === 404) return { ok: false, error: 'session-not-found' };
          throw e;
        }
        await cleanupSession(token, client, session, binding);
        await sweepAndStoreReport(
          client, token, msg.sessionId, settings, binding?.windowId ?? null,
        );
        return { ok: true, data: session };
      }
      case 'RESTORE_TABS': {
        const binding = await loadedBinding(msg.sessionId);
        if (!binding) return { ok: false, error: 'session-not-loaded' };
        const open = await chrome.tabs.query({ windowId: binding.windowId });
        const openUrls = new Set(open.map((t) => t.url ?? ''));
        const targets = [...new Set(msg.urls.filter((u) => isHttpUrl(u) && !openUrls.has(u)))];
        const created: { id: number; url: string; windowId: number }[] = [];
        for (const url of targets) {
          const createdTab = await chrome.tabs.create({ windowId: binding.windowId, url });
          if (typeof createdTab.id === 'number') {
            created.push({ id: createdTab.id, url, windowId: binding.windowId });
          }
        }
        if (created.length) {
          await appendClientAction({
            kind: 'restore',
            tabIds: created.map((c) => c.id),
            tabs: created.map((c) => ({ url: c.url, windowId: c.windowId })),
            sessionId: msg.sessionId,
          });
          await recordReopened(created);
        }
        if (targets.length) await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true, data: { opened: targets.length } };
      }
      case 'ACTIVATE_TAB': {
        // No authentication on purpose: this only moves the user's own focus around, and a
        // logged-out manager still has a rail full of sessions worth browsing.
        const binding = await loadedBinding(msg.sessionId);
        if (!binding) return { ok: false, error: 'session-not-loaded' };
        const tabs = await chrome.tabs.query({ windowId: binding.windowId });
        const matches = tabs.filter(
          (t) => t.url === msg.url && /^https?:\/\//.test(t.url ?? ''),
        );
        // Duplicate urls are normal (two tabs of the same site), and the tab the user is
        // already looking at is the one they meant. Tab.id is optional in the API, so a
        // match without one is not a candidate.
        const usable = matches.filter((t) => typeof t.id === 'number');
        const target = usable.find((t) => t.active) ?? usable[0];
        if (!target) return { ok: false, error: 'tab-not-open' };
        await chrome.tabs.update(target.id!, { active: true });
        if (target.discarded) await recordReopened([{ url: target.url }]);
        // tabs.update({active}) only changes the active tab *within* its window; it does not
        // raise that window. Without this the tab lights up in a window still behind us.
        await chrome.windows.update(target.windowId, { focused: true });
        return { ok: true };
      }
      case 'SESSION_CREATE': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        const session = await client.createSession(token, msg.name);
        return { ok: true, data: session };
      }
      case 'SESSION_DELETE': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        await client.deleteSession(token, msg.id);
        // A binding to a session that no longer exists would make the window loaded into nothing.
        await updateBindings((list) => {
          const next = list.filter((b) => b.sessionId !== msg.id);
          return next.length === list.length ? list : next;
        });
        const operationId = await borrowOperationId(client, token, 'session-delete');
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true, data: operationId ? { operationId } : {} };
      }
      case 'SESSION_RENAME': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        const session = await client.renameSession(token, msg.id, msg.name);
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true, data: session };
      }
      case 'GROUP_CREATE': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        const group = await client.createGroup(token, msg.sessionId, msg.name);
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true, data: group };
      }
      case 'GROUP_RENAME': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        await client.renameGroup(token, msg.id, msg.name);
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true };
      }
      case 'GROUP_DELETE': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        await client.deleteGroup(token, msg.id);
        const operationId = await borrowOperationId(client, token, 'group-delete');
        const closed = await closeUrlsInSessionWindow(msg.sessionId ?? '', msg.urls ?? []);
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return {
          ok: true,
          data: { ...(operationId ? { operationId } : {}), ...(closed ? { closed } : {}) },
        };
      }
      case 'TAB_DELETE': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        await client.deleteTab(token, msg.id);
        const operationId = await borrowOperationId(client, token, 'tab-delete');
        const closed = await closeUrlsInSessionWindow(
          msg.sessionId ?? '',
          msg.url ? [msg.url] : [],
        );
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return {
          ok: true,
          data: { ...(operationId ? { operationId } : {}), ...(closed ? { closed } : {}) },
        };
      }
      case 'TAB_MOVE': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        const tab = await client.moveTab(token, msg.id, msg.groupId, msg.position);
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true, data: tab };
      }
      case 'SORT_SESSION': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const binding = await getBindingForSession(msg.sessionId);
        if (!binding?.sessionId) return { ok: false, error: 'session-not-loaded' };
        const win = await chrome.windows.get(binding.windowId).catch(() => null);
        if (!win || win.type !== 'normal') return { ok: false, error: 'window-gone' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        try {
          const session = await client.getSession(token, msg.sessionId);
          const [tabs, groups] = await Promise.all([
            windowSortAdapter.queryTabs(binding.windowId),
            chrome.tabGroups.query({ windowId: binding.windowId }).then((gs) =>
              gs.map((g) => ({ id: g.id, title: g.title ?? '', color: g.color ?? 'grey' })),
            ),
          ]);
          const plan = planWindowSort({ session, tabs, groups });
          const style = settings.restoreStyle;
          const result = await applyWindowSort(windowSortAdapter, binding.windowId, plan, style);
          return { ok: true, data: { ...result, style } };
        } catch {
          return { ok: false, error: 'sort-failed' };
        }
      }
      case 'SET_WINDOW_GROUPING': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const binding = await getBindingForSession(msg.sessionId);
        if (!binding?.sessionId) return { ok: false, error: 'session-not-loaded' };
        const win = await chrome.windows.get(binding.windowId).catch(() => null);
        if (!win || win.type !== 'normal') return { ok: false, error: 'window-gone' };
        try {
          const tabs = await windowSortAdapter.queryTabs(binding.windowId);
          if (msg.mode === 'ungroup') {
            const ids = planUngroup(tabs);
            if (ids.length) await windowSortAdapter.ungroup(ids);
            return { ok: true, data: { mode: 'ungroup', ungrouped: ids.length } };
          }
          const settings = await getSettings();
          const client = apiClientFor(settings.apiBaseUrl);
          const session = await client.getSession(token, msg.sessionId);
          const groups = await chrome.tabGroups
            .query({ windowId: binding.windowId })
            .then((gs) => gs.map((g) => ({ id: g.id, title: g.title ?? '', color: g.color ?? 'grey' })));
          const plan = planWindowSort({ session, tabs, groups });
          const result = await applyWindowSort(windowSortAdapter, binding.windowId, plan, 'native');
          return { ok: true, data: { mode: 'group', ...result } };
        } catch {
          return { ok: false, error: 'grouping-failed' };
        }
      }
      case 'GROUP_ORDER': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        try {
          await client.reorderGroup(token, msg.groupId, msg.tabIds);
          return { ok: true };
        } finally {
          // Mark the session on failure too: a 400 means this client's list is stale (another
          // window or a capture changed the group), so the manager must refetch rather than stay
          // wedged on the order it tried to send - the toast already promises a reload.
          await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        }
      }
      case 'EXPORT_SESSION': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        const doc = await client.exportSession(token, msg.id);
        // keep/closedSince are this browser's state, not the backend's (IE2).
        const keep = await getSessionKeep(msg.id);
        const closedSince = await getSessionClosedSince(msg.id);
        const sessionName = (doc as { session?: { name?: string } }).session?.name ?? 'session';
        return {
          ok: true,
          data: {
            filename: exportFilename(sessionName),
            text: JSON.stringify({ ...doc, keep, closedSince }),
          },
        };
      }
      case 'IMPORT_SESSION': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        if (msg.text.length > MAX_IMPORT_BYTES) return { ok: false, error: 'export-too-large' };

        let parsed: { keep?: unknown; closedSince?: unknown };
        try {
          parsed = JSON.parse(msg.text) as { keep?: unknown; closedSince?: unknown };
        } catch {
          return { ok: false, error: 'invalid-export' };
        }

        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        let result: { id: string; name: string; groupCount: number; tabCount: number };
        try {
          result = await client.importSession(token, msg.text);
        } catch (e) {
          const failure = e as { status?: number; message?: string };
          if (failure.status === 413) return { ok: false, error: 'export-too-large' };
          if (failure.message?.startsWith('invalid-export')) {
            return { ok: false, error: 'invalid-export' };
          }
          if (failure.message === 'export-too-large') {
            return { ok: false, error: 'export-too-large' };
          }
          throw e;
        }

        const keep = Array.isArray(parsed.keep)
          ? parsed.keep.filter((u): u is string => typeof u === 'string' && isHttpUrl(u))
          : [];
        if (keep.length) await setSessionKeep(result.id, keep);
        const closedSince: Record<string, number> = {};
        if (
          parsed.closedSince &&
          typeof parsed.closedSince === 'object' &&
          !Array.isArray(parsed.closedSince)
        ) {
          for (const [k, v] of Object.entries(parsed.closedSince)) {
            if (isHttpUrl(k) && typeof v === 'number' && Number.isFinite(v) && v >= 0) {
              closedSince[k] = v;
            }
          }
        }
        if (Object.keys(closedSince).length) {
          await setSessionClosedSince(result.id, closedSince);
        }

        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true, data: result };
      }
      case 'TAB_KEEP': {
        const keep = await getSessionKeep(msg.sessionId);
        const next = msg.keep
          ? keep.includes(msg.url)
            ? keep
            : [...keep, msg.url]
          : keep.filter((u) => u !== msg.url);
        await setSessionKeep(msg.sessionId, next);
        return { ok: true };
      }
      case 'TAB_CLOSE_KEEP': {
        const binding = await loadedBinding(msg.sessionId);
        if (!binding) return { ok: false, error: 'session-not-loaded' };
        const keep = await getSessionKeep(msg.sessionId);
        if (!keep.includes(msg.url)) await setSessionKeep(msg.sessionId, [...keep, msg.url]);
        const open = await chrome.tabs.query({ windowId: binding.windowId });
        const ids = open
          .filter((t) => t.url === msg.url && t.id != null)
          .map((t) => t.id!);
        if (ids.length) {
          try {
            await chrome.tabs.remove(ids);
          } catch {
            // the tab closed itself between the query and the remove — still keep the keep set + sessionTouchedAt so the UI refreshes
          }
        }
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true, data: { closed: ids.length } };
      }
      case 'TAB_CLOSE_DUPES': {
        const binding = await loadedBinding(msg.sessionId);
        if (!binding) return { ok: false, error: 'session-not-loaded' };
        const open = await chrome.tabs.query({ windowId: binding.windowId });
        const copies = open
          .map(toLiveTab)
          .filter((t): t is LiveTab => t !== null)
          .filter((t) => t.url === msg.url);
        let closed = 0;
        if (copies.length >= 2) {
          const keeper = pickKeeper(copies);
          const extras = copies.filter((t) => t.id !== keeper.id);
          const toRemove = extras.map((t) => t.id);
          closed = toRemove.length;
          try {
            await chrome.tabs.remove(toRemove);
          } catch {
            // a copy closed itself between query and remove - count what we tried, like TAB_CLOSE_KEEP
          }
          await appendClientAction({
            kind: 'dedupe-close',
            tabIds: toRemove,
            tabs: extras.map((t) => ({ url: t.url, windowId: t.windowId })),
            sessionId: msg.sessionId,
          });
          await recordSavings('close', extras);
        }
        // Same refresh chain TAB_DELETE uses: the App listener sees sessionTouchedAt and
        // refetches, which reruns the sweep and drops this cluster from the open panel.
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true, data: { closed } };
      }
      case 'ARCHIVE_STALE': {
        const binding = await loadedBinding(msg.sessionId);
        if (!binding) return { ok: false, error: 'session-not-loaded' };
        const wanted = new Set(msg.urls);
        if (!wanted.size) return { ok: true, data: { archived: 0 } };
        const live = (await chrome.tabs.query({ windowId: binding.windowId }).catch(() => []))
          .map(toLiveTab)
          .filter((t): t is LiveTab => t !== null);
        const entries = [...wanted]
          .map((url) => ({ url, tabs: live.filter((t) => t.url === url) }))
          .filter((entry) => entry.tabs.length > 0);
        if (!entries.length) return { ok: true, data: { archived: 0 } };
        // Group titles, so a tab already under Archived is not moved into a second Archived
        // group (idempotent click); an unreadable title is treated as unknown, which archives.
        const titles = new Map<number, string | undefined>();
        for (const id of new Set(live.map((t) => t.groupId))) {
          if (id === TAB_GROUP_ID_NONE) continue;
          try {
            titles.set(id, (await chrome.tabGroups.get(id)).title);
          } catch {
            titles.set(id, undefined);
          }
        }
        // The same grouping the sweep uses (one Archived group per window, titled through
        // tabGroups.update); the rows stay in the session - archive never deletes (W19).
        const { archived } = await executeArchivePlan(entries, titles, live);
        if (archived.length) {
          await appendClientAction({
            kind: 'stale-archive',
            tabIds: archived.map((a) => a.id),
            tabs: archived.map((a) => ({ url: a.url, windowId: a.windowId })),
            sessionId: msg.sessionId,
          });
          await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        }
        return { ok: true, data: { archived: archived.length } };
      }
      case 'GROUP_SPLIT': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        const split = await client.splitGroup(token, msg.sessionId, msg.groupId);
        const operationId = await borrowOperationId(client, token, 'split');
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true, data: operationId ? { ...split, operationId } : split };
      }
      case 'SEARCH': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        const results = await client.search(token, {
          q: msg.q,
          sessionId: msg.sessionId,
          since: msg.since,
          until: msg.until,
        });
        return { ok: true, data: results };
      }
      case 'OPERATIONS_LIST': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        const operations = await client.getOperations(token, msg.limit);
        return { ok: true, data: operations };
      }
      case 'OPERATION_UNDO': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        const result = await client.undoOperation(token, msg.id);
        await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        return { ok: true, data: result };
      }
      case 'AUTH_LOGIN':
      case 'AUTH_REGISTER': {
        const settings = await getSettings();
        const client = apiClientFor(settings.apiBaseUrl);
        const token =
          msg.type === 'AUTH_LOGIN'
            ? await client.login(msg.email, msg.password)
            : await client.register(msg.email, msg.password);
        await setToken(token);
        return { ok: true };
      }
      case 'AUTH_LOGOUT':
        await clearToken();
        await clearAccountData();
        void chrome.action.setBadgeText({ text: '' });
        return { ok: true };
      case 'FOCUS_WINDOW': {
        const win = await chrome.windows.get(msg.windowId).catch(() => null);
        if (!win) return { ok: false, error: 'window-gone' };
        await chrome.windows.update(msg.windowId, { focused: true });
        return { ok: true };
      }
      case 'OPEN_MANAGER':
        await chrome.tabs.create({ url: chrome.runtime.getURL('src/manager/index.html') });
        return { ok: true };
      case 'SET_SETTING': {
        // A static import, deliberately. This used to load both helpers at runtime, to break
        // a module cycle, which cannot work here: a service worker forbids dynamic import
        // outright, so the settings panel silently refused to save anything. The cycle is
        // gone - alarms.ts no longer imports this module - so the plain imports at the top
        // are safe, and sw-imports.test.ts keeps a runtime load from creeping back.
        if (msg.key === 'apiBaseUrl') {
          const normalized = normalizeApiBaseUrl(msg.value);
          if (!normalized) return { ok: false, error: 'invalid-api-url' };
          const prev = await getSettings();
          const prevNormalized = normalizeApiBaseUrl(prev.apiBaseUrl);
          const originChanged =
            !prevNormalized || new URL(prevNormalized).origin !== new URL(normalized).origin;
          if (originChanged) {
            await clearToken();
            await clearAccountData();
            void chrome.action.setBadgeText({ text: '' });
          }
          await setSetting('apiBaseUrl', normalized);
          return { ok: true };
        }
        await setSetting(msg.key, msg.value as never);
        if (msg.key === 'snapshotIntervalSec') {
          scheduleFlush(Number(msg.value));
        }
        return { ok: true };
      }
      case 'CLIENT_UNDO':
      case 'CLIENT_HISTORY_STEP': {
        const direction = msg.type === 'CLIENT_HISTORY_STEP' ? msg.direction : 'undo';
        const history = (await getClientHistory()) ?? { entries: [], cursor: 0 };
        const { entry, next: moved } = stepClientHistory(history, direction);
        if (!entry) return { ok: false, error: 'undo-failed' };
        const binding = entry.sessionId ? await getBindingForSession(entry.sessionId) : null;
        let resolved = { entry, found: 0 };
        let before: TabIdentity[] = [];
        try {
          const live = await liveTabsSnapshot();
          before = binding ? live.filter((t) => t.windowId === binding.windowId) : live;
          // W2: resolve inside the session's own window. A same-url tab in another window
          // belongs to another session, and this action must never touch it.
          resolved = resolveEntryTabs(entry, before);
        } catch {
          resolved = { entry, found: 0 };
        }
        // A step that touches live tabs only makes sense inside the session's own window: a
        // dormant session has no window, and a legacy entry (written before W6) has no session
        // at all, so its stored window may now belong to a different session. This runs before
        // the live-id check: a dormant session cannot be stepped whether or not its tabs exist.
        if (entry.sessionId && !binding) return { ok: false, error: 'session-not-loaded' };
        if (!entry.sessionId && needsLiveIds(entry.kind, direction)) {
          return { ok: false, error: 'session-not-loaded' };
        }
        if (!canStep(resolved.entry, direction, resolved.found)) {
          return { ok: false, error: 'undo-failed' };
        }
        const acting = binding
          ? {
              ...resolved.entry,
              tabs: (resolved.entry.tabs ?? []).map((t) => ({ ...t, windowId: binding.windowId })),
            }
          : resolved.entry;
        let next = moved;
        try {
          const { createdIds } = await applyClientAction(clientUndoAdapter, acting, direction);
          if (createdIds.length) {
            next = replaceClientEntry(next, { ...entry, tabIds: createdIds });
          }
        } catch {
          return { ok: false, error: 'undo-failed' };
        }
        await setClientHistory(next);
        // A step that closed or opened tabs is itself a memory event: derive it from the ids
        // that appeared and disappeared, so every kind is covered without per-kind rules.
        if (entry.kind !== 'stale-archive') {
          try {
            const afterAll = await liveTabsSnapshot();
            const after = binding
              ? afterAll.filter((t) => t.windowId === binding.windowId)
              : afterAll;
            const beforeIds = new Set(before.map((t) => t.id));
            const afterIds = new Set(after.map((t) => t.id));
            await recordReopened(after.filter((t) => !beforeIds.has(t.id)));
            await recordSavings('close', before.filter((t) => !afterIds.has(t.id)));
          } catch {
            // best effort: a failed snapshot must not fail the undo
          }
        }
        // stale-archive only moved Chrome groups; writing sessionTouchedAt would make the
        // manager refetch GET_SESSION, whose sweep would reverse the step we just made.
        if (entry.kind !== 'stale-archive') {
          await chrome.storage.local.set({ sessionTouchedAt: Date.now() });
        }
        return { ok: true, data: { kind: entry.kind } };
      }
      case 'CLIENT_HISTORY_LIST': {
        const history = (await getClientHistory()) ?? { entries: [], cursor: 0 };
        let liveTabs: TabIdentity[] = [];
        try {
          liveTabs = await liveTabsSnapshot();
        } catch {
          liveTabs = [];
        }
        const found: Record<string, number> = {};
        const bindings = await getBindings();
        const windowOf = new Map(
          bindings
            .filter((b) => b.sessionId)
            .map((b) => [b.sessionId as string, b.windowId]),
        );
        const entries = history.entries.map((entry) => {
          try {
            // W2: an entry is resolved inside its own session's window only, so a same-url tab
            // in another window can never be adopted (and then closed) by an undo or redo.
            const windowId = entry.sessionId ? windowOf.get(entry.sessionId) : undefined;
            const pool = windowId === undefined
              ? liveTabs
              : liveTabs.filter((t) => t.windowId === windowId);
            const resolved = resolveEntryTabs(entry, pool);
            found[entry.id] = resolved.found;
            return resolved.entry;
          } catch {
            // A malformed stored entry must not take the whole list down (Review Focus 3).
            found[entry.id] = 0;
            return entry;
          }
        });
        // A client action can only be stepped while its session is loaded somewhere: the
        // history survives a restart, the in-memory binding does not (W11).
        const loaded = new Set(
          bindings.map((b) => b.sessionId).filter((id): id is string => Boolean(id)),
        );
        const needsLoad: Record<string, boolean> = {};
        for (const entry of entries) {
          needsLoad[entry.id] = entry.sessionId ? !loaded.has(entry.sessionId) : true;
        }
        return { ok: true, data: { entries, cursor: history.cursor, found, needsLoad } };
      }
      default:
        return { ok: false, error: 'unknown message' };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
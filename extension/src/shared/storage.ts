import type { MaintenanceReport } from './engine/maintenance';
import {
  Settings,
  SyncBufferItem,
  WindowBinding,
  RestoreCursor,
  ClientHistory,
  SavingsEvent,
} from './types';

export const DEFAULT_SETTINGS: Settings = {
  captureMode: 'auto',
  restoreStyle: 'native',
  snapshotIntervalSec: 60,
  apiBaseUrl: 'http://localhost:3000',
  onboardingDone: false,
  theme: 'system',
  lang: 'vi',
  staleThresholdDays: 30,
  autoArchiveStale: true,
  suspendBackgroundTabs: true,
};

export async function getSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.sync.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
}

export async function setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  const s = await getSettings();
  await chrome.storage.sync.set({ settings: { ...s, [key]: value } });
}

export const getToken = async () =>
  ((await chrome.storage.local.get('token')).token as string | undefined);
export const setToken = async (t: string) => chrome.storage.local.set({ token: t });
export const clearToken = async () => chrome.storage.local.remove('token');

export const getBindings = async (): Promise<WindowBinding[]> =>
  ((await chrome.storage.local.get('windowBindings')).windowBindings as WindowBinding[]) ?? [];
export const setBindings = async (b: WindowBinding[]) =>
  chrome.storage.local.set({ windowBindings: b });

// Read-modify-write passes run one after another: Chrome fires every tabs.onRemoved of a
// closing window before windows.onRemoved, and without one chain the later write puts back the
// binding the other pass just dropped (W10).
let bindingUpdates: Promise<unknown> = Promise.resolve();

export const updateBindings = (
  change: (current: WindowBinding[]) => WindowBinding[],
): Promise<WindowBinding[]> => {
  const next = bindingUpdates.then(async () => {
    const list = await getBindings();
    const changed = change(list);
    // Returning the same array means "nothing to do": no write, so no storage.onChanged event.
    if (changed !== list) await setBindings(changed);
    return changed;
  });
  bindingUpdates = next.catch(() => undefined);
  return next;
};

export const getBindingForWindow = async (windowId: number): Promise<WindowBinding | null> =>
  (await getBindings()).find((b) => b.windowId === windowId) ?? null;

export const getBindingForSession = async (sessionId: string): Promise<WindowBinding | null> =>
  (await getBindings()).find((b) => b.sessionId === sessionId) ?? null;

export const removeBindingForWindow = async (windowId: number) => {
  await updateBindings((list) => {
    const next = list.filter((b) => b.windowId !== windowId);
    return next.length === list.length ? list : next;
  });
};

export const clearAllBindings = async () => chrome.storage.local.set({ windowBindings: [] });

export const ACCOUNT_LOCAL_KEYS = [
  'windowBindings',
  'syncBuffer',
  'savingsQueue',
  'clientHistory',
  'keepBySession',
  'closedSinceBySession',
  'maintenanceBySession',
  'keepTabUrls',
  'closedSince',
  'sessionTouchedAt',
] as const;

export function normalizeApiBaseUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  const isLocalHost =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '[::1]';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalHost)) {
    return null;
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

export const getBuffer = async (): Promise<SyncBufferItem[]> =>
  ((await chrome.storage.local.get('syncBuffer')).syncBuffer as SyncBufferItem[]) ?? [];

let bufferUpdates: Promise<unknown> = Promise.resolve();

function serialBuffer<T>(op: () => Promise<T>): Promise<T> {
  const next = bufferUpdates.then(op);
  bufferUpdates = next.catch(() => undefined);
  return next;
}

export const updateBuffer = (
  change: (current: SyncBufferItem[]) => SyncBufferItem[],
): Promise<SyncBufferItem[]> =>
  serialBuffer(async () => {
    const list = await getBuffer();
    const changed = change(list);
    if (changed !== list) await chrome.storage.local.set({ syncBuffer: changed });
    return changed;
  });

export const pushBuffer = (item: SyncBufferItem): Promise<SyncBufferItem[]> =>
  updateBuffer((buf) => [...buf, item]);

export const shiftBuffer = (): Promise<SyncBufferItem | undefined> =>
  serialBuffer(async () => {
    const buf = await getBuffer();
    if (!buf.length) return undefined;
    await chrome.storage.local.set({ syncBuffer: buf.slice(1) });
    return buf[0];
  });

export const replaceBuffer = (items: SyncBufferItem[]): Promise<void> =>
  serialBuffer(async () => {
    await chrome.storage.local.set({ syncBuffer: items });
  });

export const removeBufferItem = (target: SyncBufferItem): Promise<SyncBufferItem[]> =>
  updateBuffer((buf) => {
    const targetTabs = JSON.stringify(target.tabs);
    const idx = buf.findIndex(
      (item) =>
        item.sessionId === target.sessionId &&
        item.queuedAt === target.queuedAt &&
        JSON.stringify(item.tabs) === targetTabs,
    );
    if (idx === -1) return buf;
    return [...buf.slice(0, idx), ...buf.slice(idx + 1)];
  });

export const getRestoreCursor = async (): Promise<RestoreCursor | null> =>
  ((await chrome.storage.session.get('restoreCursor')).restoreCursor as RestoreCursor | undefined) ??
  null;
export const setRestoreCursor = async (c: RestoreCursor | null) =>
  chrome.storage.session.set({ restoreCursor: c });

export const getKeepTabUrls = async (): Promise<string[]> => {
  const v = (await chrome.storage.local.get('keepTabUrls')).keepTabUrls;
  return Array.isArray(v)
    ? v.filter((u): u is string => typeof u === 'string' && u.length > 0).sort()
    : [];
};

export const setKeepTabUrls = async (urls: string[]) => {
  await chrome.storage.local.set({ keepTabUrls: [...new Set(urls)].sort() });
};

export const getClosedSince = async (): Promise<Record<string, number>> => {
  const v = (await chrome.storage.local.get('closedSince')).closedSince;
  return v && typeof v === 'object' ? (v as Record<string, number>) : {};
};

export const setClosedSince = async (m: Record<string, number>) => {
  await chrome.storage.local.set({ closedSince: m });
};

async function objectRecord<T>(key: string): Promise<Record<string, T>> {
  const value = (await chrome.storage.local.get(key))[key];
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, T>)
    : {};
}

export const getKeepBySession = () => objectRecord<string[]>('keepBySession');

export const getSessionKeep = async (sessionId: string): Promise<string[]> =>
  (await getKeepBySession())[sessionId] ?? [];

export const setSessionKeep = async (sessionId: string, urls: string[]) => {
  const map = await getKeepBySession();
  await chrome.storage.local.set({
    keepBySession: { ...map, [sessionId]: [...new Set(urls)].sort() },
  });
};

/** Seeds a session's keep set from the legacy global set exactly once (W6). */
export const seedSessionKeep = async (
  sessionId: string,
  sessionUrls: string[],
): Promise<string[]> => {
  const map = await getKeepBySession();
  if (sessionId in map) return map[sessionId];
  const legacy = await getKeepTabUrls();
  const seeded = legacy.filter((u) => sessionUrls.includes(u));
  await setSessionKeep(sessionId, seeded);
  return seeded;
};

export const getSessionClosedSince = async (sessionId: string): Promise<Record<string, number>> =>
  (await objectRecord<Record<string, number>>('closedSinceBySession'))[sessionId] ?? {};

export const setSessionClosedSince = async (
  sessionId: string,
  value: Record<string, number>,
) => {
  const map = await objectRecord<Record<string, number>>('closedSinceBySession');
  await chrome.storage.local.set({
    closedSinceBySession: { ...map, [sessionId]: value },
  });
};

export const getMaintenanceBySession = () =>
  objectRecord<MaintenanceReport>('maintenanceBySession');

export const setSessionReport = async (sessionId: string, report: MaintenanceReport) => {
  const map = await getMaintenanceBySession();
  const next = Object.entries({ ...map, [sessionId]: report })
    .sort((a, b) => (b[1].generatedAt ?? 0) - (a[1].generatedAt ?? 0))
    .slice(0, 10);
  await chrome.storage.local.set({ maintenanceBySession: Object.fromEntries(next) });
};

export const getClientHistory = async (): Promise<ClientHistory | null> => {
  const v = (await chrome.storage.local.get('clientHistory')).clientHistory as
    | ClientHistory
    | undefined;
  return v && Array.isArray(v.entries) ? v : null;
};

export const setClientHistory = async (history: ClientHistory | null) => {
  if (history === null) await chrome.storage.local.remove('clientHistory');
  else await chrome.storage.local.set({ clientHistory: history });
};

export const STATE_REFRESH_KEYS = new Set([
  'settings',
  'token',
  'windowBindings',
  'sessionTouchedAt',
  'keepBySession',
  'keepTabUrls',
]);

export function isStateRefreshChange(
  changes: Record<string, unknown>,
  areaName?: string,
): boolean {
  if (areaName === 'session') return false;
  return Object.keys(changes).some((k) => STATE_REFRESH_KEYS.has(k));
}

export function onSettingsChanged(listener: () => void): () => void {
  const handler = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) => {
    if (areaName === 'sync' && changes.settings) listener();
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}

export const SAVINGS_QUEUE_MAX = 2000;

let savingsUpdates: Promise<unknown> = Promise.resolve();

export const getSavingsQueue = async (): Promise<SavingsEvent[]> =>
  ((await chrome.storage.local.get('savingsQueue')).savingsQueue as SavingsEvent[]) ?? [];

function serialSavings<T>(op: () => Promise<T>): Promise<T> {
  const next = savingsUpdates.then(op);
  savingsUpdates = next.catch(() => undefined);
  return next;
}

export function appendSavings(events: SavingsEvent[]): Promise<void> {
  if (!events.length) return Promise.resolve();
  return serialSavings(async () => {
    const list = await getSavingsQueue();
    await chrome.storage.local.set({
      savingsQueue: [...list, ...events].slice(-SAVINGS_QUEUE_MAX),
    });
  });
}

export function dropSavings(ids: string[]): Promise<void> {
  if (!ids.length) return Promise.resolve();
  const drop = new Set(ids);
  return serialSavings(async () => {
    const list = await getSavingsQueue();
    await chrome.storage.local.set({
      savingsQueue: list.filter((e) => !drop.has(e.id)),
    });
  });
}

export async function clearAccountData(): Promise<void> {
  await Promise.all([
    updateBindings(() => []),
    updateBuffer(() => []),
    serialSavings(async () => {
      await chrome.storage.local.remove('savingsQueue');
    }),
  ]);
  await chrome.storage.local.remove([...ACCOUNT_LOCAL_KEYS]);
  await chrome.storage.session.remove('restoreCursor');
}
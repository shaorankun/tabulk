import {
  Settings,
  SyncBufferItem,
  WindowBinding,
  RestoreCursor,
  ClientUndoRecord,
  ClientHistory,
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

export const getBuffer = async (): Promise<SyncBufferItem[]> =>
  ((await chrome.storage.local.get('syncBuffer')).syncBuffer as SyncBufferItem[]) ?? [];
export const pushBuffer = async (item: SyncBufferItem) =>
  chrome.storage.local.set({ syncBuffer: [...(await getBuffer()), item] });
export const shiftBuffer = async (): Promise<SyncBufferItem | undefined> => {
  const buf = await getBuffer();
  if (!buf.length) return undefined;
  await chrome.storage.local.set({ syncBuffer: buf.slice(1) });
  return buf[0];
};
export const replaceBuffer = async (items: SyncBufferItem[]) =>
  chrome.storage.local.set({ syncBuffer: items });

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

export const getClientUndo = async (): Promise<ClientUndoRecord | null> =>
  ((await chrome.storage.local.get('clientUndo')).clientUndo as ClientUndoRecord | undefined) ??
  null;

export const setClientUndo = async (record: ClientUndoRecord | null) => {
  await chrome.storage.local.set({ clientUndo: record });
};

export const getClientHistory = async (): Promise<ClientHistory | null> => {
  const v = (await chrome.storage.session.get('clientHistory')).clientHistory as
    | ClientHistory
    | undefined;
  return v && Array.isArray(v.entries) ? v : null;
};

export const setClientHistory = async (history: ClientHistory | null) => {
  if (history === null) await chrome.storage.session.remove('clientHistory');
  else await chrome.storage.session.set({ clientHistory: history });
};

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
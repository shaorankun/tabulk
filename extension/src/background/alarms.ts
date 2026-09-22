import { handleMessage } from './handlers';
import { getSettings } from '../shared/storage';

export function scheduleFlush(sec: number) {
  void chrome.alarms.create('capture-flush', {
    periodInMinutes: Math.max(0.5, sec / 60),
  });
}

export async function flushIfDirty(): Promise<void> {
  const settings = await getSettings();
  if (settings.captureMode !== 'auto') return;
  const state = await handleMessage({ type: 'GET_STATE' });
  if (!state.ok || !(state.data as { dirty: boolean }).dirty) return;
  await handleMessage({ type: 'CAPTURE_NOW' });
  await handleMessage({ type: 'SYNC_FLUSH' });
}
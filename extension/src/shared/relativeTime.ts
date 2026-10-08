import type { MessageKey } from './i18n/messages';

/** Milliseconds to a catalog key + count; no `Intl`, so the text is fully translatable. */
export function relativeTime(fromMs: number, nowMs: number): { key: MessageKey; count: number } {
  const diff = Math.max(0, nowMs - fromMs);
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return { key: 'history.time.justNow', count: 0 };
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return { key: 'history.time.minutesAgo', count: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { key: 'history.time.hoursAgo', count: hours };
  const days = Math.floor(hours / 24);
  return { key: 'history.time.daysAgo', count: days };
}

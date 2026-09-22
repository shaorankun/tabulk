import { BackendSession, CapturedTab } from '../types';

export function suggestBinding(
  sessions: BackendSession[],
  windowTabs: CapturedTab[],
  threshold = 3,
): BackendSession | null {
  const openUrls = new Set(windowTabs.map((t) => t.url));
  let best: BackendSession | null = null;
  let bestScore = 0;
  for (const s of sessions) {
    const urls = s.groups.flatMap((g) => g.tabs.map((t) => t.url));
    const score = urls.filter((u) => openUrls.has(u)).length;
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return bestScore >= threshold ? best : null;
}
import { CapturedTab } from '../types';
import { ChromeAdapter } from '../chromeAdapter';

export async function captureWindow(
  adapter: ChromeAdapter,
  windowId: number,
): Promise<CapturedTab[]> {
  const raw = await adapter.queryWindowTabs(windowId);
  const seen = new Set<string>();
  const out: CapturedTab[] = [];
  for (const t of raw) {
    if (!/^https?:\/\//.test(t.url) || seen.has(t.url)) continue;
    seen.add(t.url);
    out.push({ title: t.title || t.url, url: t.url, favIconUrl: t.favIconUrl ?? undefined });
  }
  return out;
}
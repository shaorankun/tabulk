import { CapturedTab } from '../types';

export interface ExistingTab {
  url: string;
  title: string;
  favIconUrl?: string;
}

export function mergeTabs(
  existing: ExistingTab[],
  incoming: CapturedTab[],
): { toAdd: CapturedTab[]; toRefresh: ExistingTab[]; duplicates: number } {
  const byUrl = new Map(existing.map((t) => [t.url, t] as const));
  const toAdd: CapturedTab[] = [];
  const toRefresh: ExistingTab[] = [];
  let duplicates = 0;
  for (const t of incoming) {
    const saved = byUrl.get(t.url);
    if (!saved) {
      byUrl.set(t.url, t);
      toAdd.push(t);
      continue;
    }
    if (saved.title !== t.title || (saved.favIconUrl ?? null) !== (t.favIconUrl ?? null)) {
      toRefresh.push({ url: t.url, title: t.title, favIconUrl: t.favIconUrl });
      byUrl.set(t.url, { url: t.url, title: t.title, favIconUrl: t.favIconUrl });
    } else {
      duplicates++;
    }
  }
  return { toAdd, toRefresh, duplicates };
}
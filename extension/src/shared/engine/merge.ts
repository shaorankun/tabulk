import { CapturedTab } from '../types';

export interface ExistingTab {
  url: string;
  title: string;
  favIconUrl?: string;
  /** Name of the backend group this tab currently sits in. */
  groupName?: string;
  /** Chrome group title for this tab, when it is in one. */
  groupTitle?: string;
}

export function mergeTabs(
  existing: ExistingTab[],
  incoming: CapturedTab[],
): {
  toAdd: CapturedTab[];
  toRefresh: ExistingTab[];
  toMove: CapturedTab[];
  duplicates: number;
} {
  const byUrl = new Map(existing.map((t) => [t.url, t] as const));
  const toAdd: CapturedTab[] = [];
  const toRefresh: ExistingTab[] = [];
  const toMove: CapturedTab[] = [];
  let duplicates = 0;
  for (const t of incoming) {
    const saved = byUrl.get(t.url);
    if (!saved) {
      byUrl.set(t.url, { url: t.url, title: t.title, favIconUrl: t.favIconUrl, groupName: t.groupTitle });
      toAdd.push(t);
      continue;
    }
    // A move is a change the title/favicon diff cannot see: the user dragged the
    // tab to another group and left everything else alone.
    const groupChanged = !!t.groupTitle && saved.groupName !== t.groupTitle;
    const metaChanged =
      saved.title !== t.title || (saved.favIconUrl ?? null) !== (t.favIconUrl ?? null);
    if (!groupChanged && !metaChanged) {
      duplicates++;
      continue;
    }
    byUrl.set(t.url, { url: t.url, title: t.title, favIconUrl: t.favIconUrl, groupName: t.groupTitle });
    // Exactly one bucket per tab. A tab that both moved and changed title goes to
    // toRefresh carrying groupTitle, which the backend treats as a move too, so
    // no URL is ever sent twice and the `duplicates` count stays honest.
    if (metaChanged) {
      // Spreading keeps an ungrouped tab's key absent, the way capture leaves it,
      // instead of pinning it to undefined.
      toRefresh.push({
        url: t.url,
        title: t.title,
        favIconUrl: t.favIconUrl,
        ...(t.groupTitle ? { groupTitle: t.groupTitle } : {}),
      });
    } else {
      toMove.push(t);
    }
  }
  return { toAdd, toRefresh, toMove, duplicates };
}
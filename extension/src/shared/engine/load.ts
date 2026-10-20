export const isHttpUrl = (url?: string): url is string => !!url && /^https?:\/\//.test(url);

export interface WindowTab {
  id: number;
  url?: string;
}

export interface LoadPlan {
  /** Every non-target http(s) tab id, used when the strays are already saved or discarded. */
  close: number[];
  /** One tab id per target url that is already open. */
  keep: number[];
  /** Target urls with no open copy. */
  open: string[];
  /** Non-target tab ids in an unbound window; always empty for a bound one. */
  strays: number[];
}

export function planLoad(input: {
  targetUrls: string[];
  windowTabs: WindowTab[];
  fromBound: boolean;
}): LoadPlan {
  const target = [...new Set(input.targetUrls.filter(isHttpUrl))];
  const targetSet = new Set(target);
  const keep: number[] = [];
  const open: string[] = [];
  const strays: number[] = [];
  const close: number[] = [];
  const seen = new Set<string>();
  const closedUrls = new Set<string>();

  for (const tab of input.windowTabs) {
    if (typeof tab.id !== 'number' || !isHttpUrl(tab.url)) continue;
    if (targetSet.has(tab.url)) {
      // Only the first copy is reused; extra copies are left alone (a load never closes one).
      if (!seen.has(tab.url)) {
        seen.add(tab.url);
        keep.push(tab.id);
      }
      continue;
    }
    strays.push(tab.id);
    // W2: the session holds one row per url, so closing a second copy of the same url (another
    // account, say) would be silent data loss. Only the first copy is a close target.
    if (closedUrls.has(tab.url)) continue;
    closedUrls.add(tab.url);
    close.push(tab.id);
  }

  for (const url of target) if (!seen.has(url)) open.push(url);
  return { close, keep, open, strays: input.fromBound ? [] : strays };
}

export function observeWindow(input: {
  previous: string[];
  windowUrls: string[];
  closedSince: Record<string, number>;
}): { observed: string[]; closedSince: Record<string, number> } {
  const open = new Set(input.windowUrls.filter(isHttpUrl));
  const observed = [...new Set([...input.previous, ...open])];
  const closedSince = { ...input.closedSince };
  for (const url of open) delete closedSince[url];
  return { observed, closedSince };
}

/**
 * The two-label public suffixes worth knowing (TO6). Anything else keeps the last two
 * labels, so an unlisted suffix can only add one boundary between two sites - it never
 * changes stored data, only the Sort result.
 */
const MULTI_LABEL_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk',
  'com.au', 'net.au',
  'co.jp', 'co.kr', 'co.in', 'co.nz',
  'com.br', 'com.mx', 'com.cn', 'com.sg',
]);

/** The site key used to put same-site tabs next to each other. */
export function domainKey(url: string): string {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return url;
  }
  if (!host) return url;
  if (host.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return host;
  if (host === 'localhost') return host;

  // A trailing dot is a valid fully-qualified host but is not part of the site's name.
  const bare = (host.startsWith('www.') ? host.slice(4) : host).replace(/\.$/, '');
  const labels = bare.split('.');
  if (labels.length <= 2) return bare;
  const lastTwo = labels.slice(-2).join('.');
  return labels.slice(MULTI_LABEL_SUFFIXES.has(lastTwo) ? -3 : -2).join('.');
}

/**
 * Stable sort by site: a domain takes the slot of its first member, members keep their
 * relative order. Alphabetical order would reshuffle a whole group the first time a new
 * site appears, which is the opposite of what the user asked for.
 */
export function planDomainSort<T extends { url: string }>(tabs: T[]): T[] {
  const order: string[] = [];
  const buckets = new Map<string, T[]>();
  for (const tab of tabs) {
    const key = domainKey(tab.url);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(tab);
    else {
      buckets.set(key, [tab]);
      order.push(key);
    }
  }
  return order.flatMap((key) => buckets.get(key)!);
}

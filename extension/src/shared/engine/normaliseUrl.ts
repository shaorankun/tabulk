export function normaliseUrl(input: string): string {
  try {
    const u = new URL(input);
    const protocol = u.protocol;
    if (protocol !== 'http:' && protocol !== 'https:') return input;

    let host = u.hostname.toLowerCase();
    if (host.startsWith('www.')) {
      host = host.slice(4);
    }

    const searchParams = new URLSearchParams(u.search);
    const keepParams = new Set<string>();
    for (const [key] of searchParams) {
      if (key === 'ref' || key === 'utm_source' || key === 'utm_medium' || key === 'utm_campaign' || key === 'utm_term' || key === 'utm_content' || key === 'fbclid' || key === 'gclid') {
        continue;
      }
      keepParams.add(key);
    }
    const filtered = Array.from(keepParams)
      .sort()
      .map((k) => {
        const v = searchParams.get(k);
        return v === null ? k : `${k}=${v}`;
      })
      .join('&');

    let path = u.pathname;
    if (path !== '/' && path.endsWith('/')) {
      path = path.slice(0, -1);
    }

    const port = u.port ? `:${u.port}` : '';
    const qs = filtered ? `?${filtered}` : '';
    const hash = u.hash;
    if (hash && hash !== '#0') {
      return `${protocol}//${host}${port}${path}${qs}${hash}`;
    }
    return `${protocol}//${host}${port}${path}${qs}`;
  } catch {
    return input;
  }
}

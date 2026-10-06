/**
 * Normalise a URL for duplicate detection: strip fragment, trailing slash,
 * utm_* params, sort remaining params, lowercase hostname.
 * Returns the original string unchanged if it cannot be parsed.
 */
export function normaliseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }

  // Strip fragment
  url.hash = '';

  // Remove utm_* params
  const keys = [...url.searchParams.keys()];
  for (const k of keys) {
    if (k.startsWith('utm_')) url.searchParams.delete(k);
  }

  // Sort remaining params
  url.searchParams.sort();

  // Strip trailing slash from pathname (but keep root "/")
  if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
    url.pathname = url.pathname.slice(0, -1);
  }

  return url.toString();
}

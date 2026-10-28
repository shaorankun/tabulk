export interface DomainEstimate {
  match: string[];
  live: number;
  suspended: number;
}

export const DOMAIN_ESTIMATES: DomainEstimate[] = [
  {
    match: [
      'youtube.com',
      'youtu.be',
      'netflix.com',
      'twitch.tv',
      'vimeo.com',
      'meet.google.com',
      'zoom.us',
    ],
    live: 320,
    suspended: 40,
  },
  {
    match: ['figma.com', 'notion.so', 'docs.google.com', 'miro.com', 'canva.com', 'airtable.com'],
    live: 220,
    suspended: 35,
  },
  {
    match: [
      'x.com',
      'twitter.com',
      'facebook.com',
      'instagram.com',
      'reddit.com',
      'tiktok.com',
      'linkedin.com',
    ],
    live: 200,
    suspended: 30,
  },
  { match: ['mail.google.com', 'outlook.com', 'outlook.office.com'], live: 150, suspended: 25 },
  { match: ['github.com', 'gitlab.com', 'stackoverflow.com'], live: 140, suspended: 25 },
];

const DEFAULT_LIVE = 90;
const DEFAULT_SUSPENDED = 20;
const MIN_MB = 20;
const MAX_MB = 500;

const clamp = (mb: number) => Math.min(MAX_MB, Math.max(MIN_MB, mb));
const httpUrl = /^https?:\/\//i;

export function hostOf(url: string): string | null {
  if (!httpUrl.test(url)) return null;
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return null;
  }
}

export function estimateTabMb(input: { url: string; discarded?: boolean }): number | null {
  const host = hostOf(input.url);
  if (!host) return null;
  const rule = DOMAIN_ESTIMATES.find((candidate) =>
    candidate.match.some((entry) => host === entry || host.endsWith(`.${entry}`)),
  );
  if (!rule) return clamp(input.discarded ? DEFAULT_SUSPENDED : DEFAULT_LIVE);
  return clamp(input.discarded ? rule.suspended : rule.live);
}

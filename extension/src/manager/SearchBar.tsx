import { useEffect, useMemo, useRef, useState, type Ref } from 'react';
import type { BackendSession, SearchHit } from '../shared/types';
import type { UiToSw } from '../shared/protocol';
import { isHttpUrl } from '../shared/engine/load';
import { useI18n } from '../shared/i18n/I18nProvider';
import { errorMessage } from '../shared/i18n/errors';
import { send } from './service';

const SAFE_DATA_IMAGE_RE =
  /^data:image\/(png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/i;

const isSafeFavIcon = (url: string): boolean => isHttpUrl(url) || SAFE_DATA_IMAGE_RE.test(url);

type Status = 'idle' | 'searching' | 'done' | 'error';

type Range = 'none' | '24h' | '7d' | '30d';

type SearchMsg = Extract<UiToSw, { type: 'SEARCH' }>;

const RANGE_MS = { '24h': 24 * 3600_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000 } as const;

export function SearchBar({
  sessionId,
  session,
  onReveal,
  inputRef,
}: {
  sessionId: string;
  session?: BackendSession | null;
  onReveal?: (tabId: string, sessionId: string) => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<'session' | 'all'>('session');
  const [range, setRange] = useState<Range>('none');
  const [results, setResults] = useState<SearchHit[]>([]);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState('');
  const [failed, setFailed] = useState<Set<string>>(new Set());
  // Key of the most recently *started* request (query + scope + range + session).
  // A response is stale unless it still matches that key: keying on the query text
  // alone let a scope/range toggle re-run the effect with the same q and have its
  // response discarded, sticking the dropdown on "Searching…" forever.
  const requestKey = useRef('');
  const { t } = useI18n();

  const favByUrl = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of session?.groups ?? []) {
      for (const tab of g.tabs) if (tab.favIconUrl) map.set(tab.url, tab.favIconUrl);
    }
    return map;
  }, [session]);

  useEffect(() => {
    const value = q.trim();
    if (!value) {
      requestKey.current = '';
      setStatus('idle');
      setResults([]);
      setError('');
      return;
    }
    const key = `${value}|${scope}|${range}|${sessionId}`;
    requestKey.current = key;
    const handle = window.setTimeout(() => {
      setStatus('searching');
      const msg: SearchMsg = {
        type: 'SEARCH',
        q: value,
        ...(scope === 'all' ? {} : { sessionId }),
        ...(range === 'none' ? {} : { since: new Date(Date.now() - RANGE_MS[range]).toISOString() }),
      };
      send(msg)
        .then((res) => {
          if (key !== requestKey.current) return;
          if (res.ok && res.data) {
            setResults(res.data as SearchHit[]);
            setStatus('done');
          } else {
            setError(res.ok ? '' : res.error);
            setStatus('error');
          }
        })
        .catch(() => {
          if (key !== requestKey.current) return;
          setError('search-failed');
          setStatus('error');
        });
    }, 250);
    return () => window.clearTimeout(handle);
  }, [q, sessionId, scope, range]);

  return (
    <div className="search-bar">
      <input
        ref={inputRef}
        type="search"
        placeholder={t('search.placeholder')}
        aria-label={t('search.aria')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="search-controls">
        <div className="search-scope" role="group" aria-label={t('search.scopeAria')}>
          <button
            type="button"
            aria-pressed={scope === 'session'}
            onClick={() => setScope('session')}
          >
            {t('search.scopeThis')}
          </button>
          <button
            type="button"
            aria-pressed={scope === 'all'}
            onClick={() => setScope('all')}
          >
            {t('search.scopeAll')}
          </button>
        </div>
        <select
          className="search-range"
          aria-label={t('search.rangeAria')}
          value={range}
          onChange={(e) => setRange(e.target.value as Range)}
        >
          <option value="none">{t('search.rangeNone')}</option>
          <option value="24h">{t('search.range24h')}</option>
          <option value="7d">{t('search.range7d')}</option>
          <option value="30d">{t('search.range30d')}</option>
        </select>
      </div>
      {status !== 'idle' && (
        <div className={`search-status ${status}`} role="status" aria-live="polite">
          {status === 'searching' && <span className="muted">{t('search.searching')}</span>}
          {status === 'done' && results.length === 0 && (
            <span className="muted">{t('search.noResults', { query: q.trim() })}</span>
          )}
          {status === 'error' && (
            <span className="search-error">{t('search.failed', { error: errorMessage(error, t) })}</span>
          )}
        </div>
      )}
      {status === 'done' && results.length > 0 && (
        <ul className="search-results">
          {results.map((r) => {
            const fav = favByUrl.get(r.url);
            const showImg = fav && isSafeFavIcon(fav) && !failed.has(r.url);
            const safeHref = isHttpUrl(r.url);
            return (
              // r.id is the tab's primary key: unique across sessions, unlike the url
            // (the same page can sit in two sessions - that is not a duplicate row).
            <li key={r.id}>
                {showImg ? (
                  <img
                    className="favicon"
                    src={fav}
                    alt="favicon"
                    onError={() => setFailed((s) => new Set(s).add(r.url))}
                  />
                ) : (
                  <span className="favicon fallback" aria-hidden="true">
                    {r.title.charAt(0)}
                  </span>
                )}
                <button
                  type="button"
                  className="search-title"
                  title={t('search.revealAria', { title: r.title })}
                  onClick={() => onReveal?.(r.id, r.sessionId)}
                >
                  {r.title}
                </button>
                {safeHref && (
                  <a
                    className="search-link"
                    href={r.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={r.url}
                    title={r.url}
                  >
                    ↗
                  </a>
                )}
                {scope === 'all' && r.sessionName && (
                  <span className="search-session" title={r.sessionName}>{r.sessionName}</span>
                )}
                {r.distance !== undefined && <code>{r.distance.toFixed(4)}</code>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
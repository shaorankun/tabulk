import { useEffect, useMemo, useRef, useState, type Ref } from 'react';
import type { BackendSession } from '../shared/types';
import { useI18n } from '../shared/i18n/I18nProvider';
import { errorMessage } from '../shared/i18n/errors';
import { send } from './service';

type Status = 'idle' | 'searching' | 'done' | 'error';

type SearchHit = { id: string; title: string; url: string; distance?: number };

export function SearchBar({
  sessionId,
  session,
  onReveal,
  inputRef,
}: {
  sessionId: string;
  session?: BackendSession | null;
  onReveal?: (tabId: string) => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchHit[]>([]);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState('');
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const lastQ = useRef('');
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
      lastQ.current = '';
      setStatus('idle');
      setResults([]);
      setError('');
      return;
    }
    const handle = window.setTimeout(() => {
      setStatus('searching');
      send({ type: 'SEARCH', sessionId, q: value })
        .then((res) => {
          if (value === lastQ.current) return;
          lastQ.current = value;
          if (res.ok && res.data) {
            setResults(res.data as SearchHit[]);
            setStatus('done');
          } else {
            setError(res.ok ? '' : res.error);
            setStatus('error');
          }
        })
        .catch(() => {
          if (value === lastQ.current) return;
          lastQ.current = value;
          setError('search-failed');
          setStatus('error');
        });
    }, 250);
    return () => window.clearTimeout(handle);
  }, [q, sessionId]);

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
            const showImg = fav && !failed.has(r.url);
            return (
              <li key={r.url}>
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
                  onClick={() => onReveal?.(r.id)}
                >
                  {r.title}
                </button>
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
                {r.distance !== undefined && <code>{r.distance.toFixed(4)}</code>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
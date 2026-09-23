import { useEffect, useRef, useState } from 'react';
import { send } from './service';

type Status = 'idle' | 'searching' | 'done' | 'error';

export function SearchBar({ sessionId }: { sessionId: string }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ title: string; url: string; distance?: number }[]>([]);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState('');
  const lastQ = useRef('');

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
            setResults(res.data as { title: string; url: string; distance?: number }[]);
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
        type="search"
        placeholder="Tìm tab trong session…"
        aria-label="Tìm tab"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {status !== 'idle' && (
        <div className={`search-status ${status}`} role="status" aria-live="polite">
          {status === 'searching' && <span className="muted">Đang tìm…</span>}
          {status === 'done' && results.length === 0 && (
            <span className="muted">Không có kết quả cho "{q.trim()}"</span>
          )}
          {status === 'error' && <span className="search-error">Lỗi: {error}</span>}
        </div>
      )}
      {status === 'done' && results.length > 0 && (
        <ul className="search-results">
          {results.map((r) => (
            <li key={r.url}>
              <span>{r.title}</span>
              <a href={r.url} title={r.url}>
                {r.url}
              </a>
              {r.distance !== undefined && <code>{r.distance.toFixed(4)}</code>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
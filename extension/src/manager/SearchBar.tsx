import { useState } from 'react';
import { send } from './service';

export function SearchBar({ sessionId }: { sessionId: string }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ title: string; url: string; distance?: number }[]>([]);

  async function run(value: string) {
    setQ(value);
    if (!value.trim()) {
      setResults([]);
      return;
    }
    const res = await send({ type: 'SEARCH', sessionId, q: value.trim() });
    if (res.ok && res.data) setResults(res.data as { title: string; url: string; distance?: number }[]);
  }

  return (
    <div className="search-bar">
      <input
        type="search"
        placeholder="Tìm tab trong session…"
        aria-label="Tìm tab"
        value={q}
        onChange={(e) => void run(e.target.value)}
      />
      {results.length > 0 && (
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
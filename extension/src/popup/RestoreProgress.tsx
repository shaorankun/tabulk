import { useEffect, useState } from 'react';
import type { RestoreCursor } from '../shared/types';

export function RestoreProgress() {
  const [cursor, setCursor] = useState<RestoreCursor | null>(null);

  useEffect(() => {
    function onChanged(changes: Record<string, { newValue?: unknown }>) {
      if (changes.restoreCursor) {
        setCursor((changes.restoreCursor.newValue as RestoreCursor) ?? null);
      }
    }

    void chrome.storage.session.get('restoreCursor').then((r: { restoreCursor?: RestoreCursor }) => {
      setCursor(r.restoreCursor ?? null);
    });
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, []);

  if (!cursor || cursor.status !== 'running') return null;

  return (
    <div className="restore-progress" role="status">
      <span aria-label="Progress">Khôi phục {cursor.tabCursor} / {cursor.total}</span>
      <progress max={cursor.total} value={cursor.tabCursor} />
      <button type="button" onClick={() => void chrome.runtime.sendMessage?.({ type: 'RESTORE_CANCEL' }, () => undefined)}>
        Hủy
      </button>
    </div>
  );
}
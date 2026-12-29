import { useCallback, useEffect, useState } from 'react';
import type { ServerStatus } from './types';
import { send } from './send';

const WAKING_DELAY_MS = 2500;

export function useServerStatus(
  storageMode: 'remote' | 'local' | undefined,
  apiBaseUrl: string | undefined,
): {
  status: ServerStatus;
  elapsedSec: number;
  authRequired: boolean;
  retry: () => void;
} {
  const [status, setStatus] = useState<ServerStatus>(
    storageMode === 'local' ? 'local' : 'checking',
  );
  const [elapsedSec, setElapsedSec] = useState(0);
  const [authRequired, setAuthRequired] = useState(true);
  const [nonce, setNonce] = useState(0);

  const retry = useCallback(() => {
    setNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (storageMode === 'local') {
      setStatus('local');
      setElapsedSec(0);
      setAuthRequired(false);
      return;
    }
    if (!storageMode || !apiBaseUrl) return;

    let cancelled = false;
    let wakingInterval: ReturnType<typeof setInterval> | undefined;
    setStatus('checking');
    setElapsedSec(0);

    const startedAt = Date.now();
    const wakingTimer = setTimeout(() => {
      if (cancelled) return;
      setStatus('waking');
      setElapsedSec(Math.max(1, Math.floor((Date.now() - startedAt) / 1000)));
      wakingInterval = setInterval(() => {
        if (!cancelled) {
          setElapsedSec(Math.max(1, Math.floor((Date.now() - startedAt) / 1000)));
        }
      }, 1000);
    }, WAKING_DELAY_MS);

    void send<{ status?: ServerStatus; authRequired?: boolean }>({ type: 'CHECK_SERVER' })
      .then((res) => {
        if (cancelled || !res) return;
        clearTimeout(wakingTimer);
        if (wakingInterval) clearInterval(wakingInterval);
        if (res.ok && res.data?.status) {
          setStatus(res.data.status);
          if (typeof res.data.authRequired === 'boolean') {
            setAuthRequired(res.data.authRequired);
          }
        } else {
          setStatus('offline');
        }
      })
      .catch(() => {
        if (cancelled) return;
        clearTimeout(wakingTimer);
        if (wakingInterval) clearInterval(wakingInterval);
        setStatus('offline');
      });

    return () => {
      cancelled = true;
      clearTimeout(wakingTimer);
      if (wakingInterval) clearInterval(wakingInterval);
    };
  }, [storageMode, apiBaseUrl, nonce]);

  return { status, elapsedSec, authRequired, retry };
}

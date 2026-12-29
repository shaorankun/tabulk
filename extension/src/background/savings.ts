import { apiClientFor, type ApiError } from '../shared/apiClient';
import { estimateTabMb } from '../shared/engine/ramEstimate';
import {
  appendSavings,
  dropSavings,
  getSavingsQueue,
  getSettings,
  getToken,
} from '../shared/storage';
import type { SavingsEvent } from '../shared/types';

const CHUNK = 500;

export function newSavingsId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(16).slice(2)}`
  );
}

export function savingsEvent(
  kind: SavingsEvent['kind'],
  url: string,
  mb: number,
  now = Date.now(),
): SavingsEvent | null {
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const domain = new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
    return { id: newSavingsId(), kind, url, domain, mb, occurredAt: now };
  } catch {
    return null;
  }
}

/** R9: recording is best-effort and must never change the caller's response. */
export async function recordSavings(
  kind: 'close' | 'suspend',
  tabs: { url?: string; discarded?: boolean }[],
): Promise<void> {
  try {
    const events = tabs
      .filter((t): t is { url: string; discarded?: boolean } => !!t.url)
      .map((t) =>
        savingsEvent(
          kind,
          t.url,
          estimateTabMb(kind === 'suspend' ? { ...t, discarded: true } : t) ?? 0,
        ),
      )
      .filter((e): e is SavingsEvent => e !== null);
    await appendSavings(events);
  } catch {
    // ignored on purpose
  }
}

export async function recordReopened(tabs: { url?: string }[]): Promise<void> {
  try {
    const events = tabs
      .filter((t): t is { url: string } => !!t.url)
      .map((t) => savingsEvent('reopen', t.url, 0))
      .filter((e): e is SavingsEvent => e !== null);
    await appendSavings(events);
  } catch {
    // ignored on purpose
  }
}

const isPermanentClientError = (e: unknown): boolean => {
  const status = (e as ApiError | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500;
};

export async function flushSavings(): Promise<number> {
  const token = await getToken();
  if (!token) return 0;
  const { apiBaseUrl } = await getSettings();
  const client = apiClientFor(apiBaseUrl);
  let sent = 0;
  for (;;) {
    const queue = (await getSavingsQueue()).sort((a, b) => a.occurredAt - b.occurredAt);
    if (!queue.length) break;
    const chunk = queue.slice(0, CHUNK);
    try {
      await client.postSavings(token, chunk);
      await dropSavings(chunk.map((e) => e.id));
      sent += chunk.length;
    } catch (e) {
      if (!isPermanentClientError(e)) break;
      if (chunk.length === 1) {
        await dropSavings([chunk[0].id]);
        continue;
      }
      // Isolate poison-pill 4xx events so valid events behind them still flush.
      for (const item of chunk) {
        try {
          await client.postSavings(token, [item]);
          await dropSavings([item.id]);
          sent += 1;
        } catch (itemErr) {
          if (!isPermanentClientError(itemErr)) return sent;
          await dropSavings([item.id]);
        }
      }
    }
  }
  return sent;
}

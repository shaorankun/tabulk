import type { UiToSw, SwResponse } from '../shared/protocol';

export function send(msg: UiToSw): Promise<SwResponse> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (res: SwResponse) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(res);
    });
  });
}

/** Creates a session and returns its id, or null when the worker refused. */
export async function createSession(name: string): Promise<string | null> {
  const res = await send({ type: 'SESSION_CREATE', name });
  return res.ok && res.data ? (res.data as { id: string }).id : null;
}
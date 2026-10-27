import type { UiToSw, SwResponse } from '../shared/protocol';

export function send(msg: UiToSw): Promise<SwResponse> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (res: SwResponse) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(res);
    });
  });
}

/** Creates a session; the caller decides how a refusal is reported. */
export async function createSession(name: string): Promise<SwResponse> {
  return send({ type: 'SESSION_CREATE', name });
}
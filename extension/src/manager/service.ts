import type { UiToSw, SwResponse } from '../shared/protocol';

export function send(msg: UiToSw): Promise<SwResponse> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (res: SwResponse) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(res);
    });
  });
}
import type { SwResponse, UiToSw } from './protocol';

export function send<T = unknown>(msg: UiToSw): Promise<SwResponse<T>> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (res: SwResponse<T> | undefined) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(res as SwResponse<T>);
      }
    });
  });
}

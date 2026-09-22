console.log('sw up');

chrome.runtime.onMessage.addListener((_msg, _sender, sendResponse) => {
  sendResponse({ ok: true });
  return true;
});

export {};
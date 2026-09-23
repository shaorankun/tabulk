Object.assign(globalThis, require('jest-chrome'));

const runtime = require('jest-chrome').chrome.runtime as Record<string, unknown>;
if (!runtime.getURL) {
  runtime.getURL = () => 'chrome-extension://test/src/manager/index.html';
}

export {};
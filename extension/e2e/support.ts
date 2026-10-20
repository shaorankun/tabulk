import { expect, type Page } from '@playwright/test';

/** Loads a session for real into the window that hosts `page` (W2/W3). */
export async function loadSession(
  page: Page,
  sessionId: string,
  strays: 'new' | 'merge' | 'discard' = 'merge',
): Promise<{ closed: number; opened: number; reused: number }> {
  const res = await page.evaluate(
    async ({ sessionId, strays }) =>
      new Promise<any>((resolve) =>
        chrome.runtime.sendMessage({ type: 'LOAD_SESSION', sessionId, strays } as any, resolve),
      ),
    { sessionId, strays },
  );
  expect(res).toMatchObject({ ok: true });
  return res.data;
}

/**
 * Seeds a binding without opening the session's tabs. Only for specs whose subject is the sweep
 * (maintenance/archive): a real load would open their fixture URLs and change what the sweep sees.
 */
export async function seedBinding(page: Page, sessionId: string, observedUrls: string[] = []) {
  await page.evaluate(
    async ({ sessionId, observedUrls }) => {
      const win = await chrome.windows.getCurrent();
      const { windowBindings = [] } = await chrome.storage.local.get('windowBindings');
      await chrome.storage.local.set({
        windowBindings: [
          ...(windowBindings as any[]).filter((b) => b.windowId !== win.id),
          { windowId: win.id, sessionId, dirty: false, lastSyncAt: null, observedUrls },
        ],
      });
    },
    { sessionId, observedUrls },
  );
}

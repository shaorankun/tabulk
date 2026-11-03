import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { mkdtempSync, rmSync } from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API = 'http://localhost:3000';

async function api(p: string, init?: RequestInit) {
  const headers = { 'Content-Type': 'application/json', ...(init?.headers ?? {}) };
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body };
}

/**
 * Legibility, measured on the built extension rather than asserted by reading the stylesheet.
 *
 * Three defects were found by measuring the rendered page, not by looking at the CSS, and all
 * three are invisible to jsdom (which lays nothing out and resolves no cascade against a real
 * viewport):
 *
 *  1. The popup did not fit its own width. `<select>` sizes itself to its widest `<option>`, and
 *     a 77-character session name made it 496px wide inside a 320px popup: the document scrolled
 *     to 528px, and the bound-session name next to it - which carries `min-width: 0` - collapsed
 *     to exactly 0px, so the "no session yet" line rendered no text at all. The existing E2E
 *     could never catch this: it opens the popup as a page (1280px wide) and only measures the
 *     manager at 400px. The fix has to be pinned at the popup's real width.
 *
 *  2. Text contrast. `--muted` measured 4.40 on the rail background and 4.17 on a group hover
 *     (WCAG AA wants 4.5 for body text), and `button.primary` - the most prominent control in the
 *     app - measured 3.58 in light and 2.85 in dark, because it painted white text on the accent.
 *     So this spec sweeps every visible text leaf and requires 4.5, which also stops the next
 *     token tweak from quietly reintroducing a failure somewhere else.
 *
 *  3. `.icon-btn` was 22x22, under the 24x24 minimum of WCAG 2.2 "Target Size (Minimum)".
 *
 * Plus the type scale: the group name and the tab title were both 13px, separated by weight
 * alone, which is what made the list read flat. The pin asserts the group name is genuinely
 * larger than the tab title below it, so the hierarchy cannot be flattened back to one size.
 */
type Leaf = { sel: string; text: string; size: number; ratio: number; need: number };

const sweep = (): Leaf[] => {
  const lum = (c: string) => {
    const [r, g, b] = c.match(/\d+(\.\d+)?/g)!.slice(0, 3).map(Number).map((v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const bgOf = (el: Element) => {
    for (let n = el; n; n = n.parentElement) {
      const b = getComputedStyle(n).backgroundColor;
      if (b && !/rgba?\(0, 0, 0, 0\)|transparent/.test(b)) return b;
    }
    return 'rgb(255, 255, 255)';
  };
  const ratio = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const out: Leaf[] = [];
  document.querySelectorAll<HTMLElement>('body *').forEach((el) => {
    if (el.children.length) return;
    const text = (el.textContent ?? '').trim();
    if (!text) return;
    if (el.getBoundingClientRect().width === 0) return;
    const cs = getComputedStyle(el);
    const size = parseFloat(cs.fontSize);
    const weight = Number(cs.fontWeight) || 400;
    const need = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
    out.push({
      sel: `${el.tagName.toLowerCase()}.${(el.className || '-').toString().trim().split(/\s+/).join('.')}`,
      text: text.slice(0, 24),
      size,
      ratio: Math.round(ratio(cs.color, bgOf(el)) * 100) / 100,
      need,
    });
  });
  return out;
};

const setTheme = (page: Page, theme: 'light' | 'dark') =>
  page.evaluate(async (t) => {
    const cur = ((await chrome.storage.sync.get('settings')).settings ?? {}) as Record<string, unknown>;
    await chrome.storage.sync.set({ settings: { ...cur, theme: t } });
  }, theme);

/** The same measurement for one element, so a hover state can be checked on its own. */
const contrastOf = (sel: string) => {
  const el = document.querySelector<HTMLElement>(sel)!;
  const lum = (c: string) => {
    const [r, g, b] = c.match(/\d+(\.\d+)?/g)!.slice(0, 3).map(Number).map((v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  let bg = 'rgb(255, 255, 255)';
  for (let n: Element | null = el; n; n = n.parentElement) {
    const b = getComputedStyle(n).backgroundColor;
    if (b && !/rgba?\(0, 0, 0, 0\)|transparent/.test(b)) { bg = b; break; }
  }
  const cs = getComputedStyle(el);
  const size = parseFloat(cs.fontSize);
  const need = size >= 24 || (size >= 18.66 && (Number(cs.fontWeight) || 400) >= 700) ? 3 : 4.5;
  const [x, y] = [lum(cs.color), lum(bg)].sort((p, q) => q - p);
  return { ratio: Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100, need, size, color: cs.color, bg };
};

test('the popup fits 320px, and every text colour clears WCAG AA', async () => {
  test.setTimeout(180_000);

  const uid = Date.now();
  const email = `legibility_${uid}@test.com`;
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password: 'password123' }) });
  const auth = { Authorization: `Bearer ${(reg.body as { accessToken: string }).accessToken}` };
  // A filler session first, so the long-named one is sessions[0] and the manager auto-selects it.
  const filler = await api('/sessions', { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Filler' }) });
  expect(filler.status).toBe(201);
  const name = 'Deep work — Q3 planning, research & a very long session name to overflow the rail';
  const created = await api('/sessions', { method: 'POST', headers: auth, body: JSON.stringify({ name }) });
  expect(created.status).toBe(201);
  const sid = (created.body as { id: string }).id;
  const grp = await api(`/sessions/${sid}/groups`, { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Backend' }) });
  const gid = (grp.body as { id: string }).id;
  for (const [t, u] of [['NestJS providers explained in depth', 'https://example.com/a'], ['Prisma', 'https://example.com/b']]) {
    const tab = await api(`/groups/${gid}/tabs`, { method: 'POST', headers: auth, body: JSON.stringify({ title: t, url: u }) });
    expect(tab.status).toBe(201);
  }

  const dist = path.resolve(__dirname, '../dist');
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'tabmanager-legibility-'));
  // 320px is the popup's real width (`.popup { width: 320px }`); starting here is the only way the
  // popup is measured against the box it actually ships in.
  const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: false,
    reducedMotion: 'reduce',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 320, height: 620 },
  });

  try {
    const [sw] = context.serviceWorkers();
    const worker = sw ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }));
    const extId = new URL(worker.url()).host;

    // --- 1. the popup must fit its own width --------------------------------------------
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extId}/src/popup/index.html`);
    const login = await popup.evaluate(
      async ({ email, password }) =>
        new Promise<any>((r) => chrome.runtime.sendMessage({ type: 'AUTH_LOGIN', email, password } as any, r)),
      { email, password: 'password123' },
    );
    expect(login).toMatchObject({ ok: true });
    await popup.waitForSelector('.popup .binding .bound', { timeout: 10_000 });

    const popupBox = await popup.evaluate(() => {
      const sel = document.querySelector('.popup .binding select') as HTMLElement;
      const nm = document.querySelector('.popup .binding .bound .name') as HTMLElement;
      const de = document.documentElement;
      return {
        scroll: de.scrollWidth,
        client: de.clientWidth,
        selectRight: Math.round(sel.getBoundingClientRect().right),
        nameWidth: Math.round(nm.getBoundingClientRect().width),
        nameClient: nm.clientWidth,
        nameScroll: nm.scrollWidth,
        nameText: (nm.textContent ?? '').trim(),
      };
    });
    // The select is what broke it: it must not be allowed past the popup's right edge.
    expect(
      popupBox.selectRight,
      `the session <select> must stay inside the popup: ${JSON.stringify(popupBox)}`,
    ).toBeLessThanOrEqual(popupBox.client);
    expect(
      popupBox.scroll,
      `the popup must not scroll sideways: ${JSON.stringify(popupBox)}`,
    ).toBeLessThanOrEqual(popupBox.client);
    // And the name it was crushing must have a box to live in - 0px meant no text at all.
    expect(
      popupBox.nameWidth,
      `the bound-session name collapsed to nothing: ${JSON.stringify(popupBox)}`,
    ).toBeGreaterThan(0);
    expect(popupBox.nameText.length).toBeGreaterThan(0);

    // --- 2. the manager: contrast in both themes -----------------------------------------
    const manager = await context.newPage();
    await manager.setViewportSize({ width: 1280, height: 860 });
    await manager.goto(`chrome-extension://${extId}/src/manager/index.html`);
    await manager.waitForSelector('.group-title', { timeout: 20_000 });
    await manager.locator('.group-title').first().click();
    await manager.waitForSelector('.tab-row', { timeout: 10_000 });
    await manager.waitForTimeout(500);

    const report = async (page: Page, where: string) => {
      const leaves = await page.evaluate(sweep);
      const bad = leaves.filter((l) => l.ratio < l.need);
      expect(
        bad,
        `${where}: ${bad.length} text node(s) below WCAG AA:\n` +
          bad.map((l) => `  ${l.ratio} (needs ${l.need}) ${l.size}px ${l.sel} "${l.text}"`).join('\n'),
      ).toEqual([]);
      return leaves;
    };

    // The popup is swept too, not just the manager: its unsynced badge prints the accent as text
    // on the soft accent, which is a different pair of colours from anything in the manager.
    // Loading a session also turns on the "live" chip, whose text is the accent on the same
    // soft background - the one state where a live session is actually on screen. LOAD_SESSION
    // is safe from this page: planLoad only closes http(s) tabs, so the popup and the manager
    // page (chrome-extension://) stay open.
    const load = await popup.evaluate(
      (sessionId) =>
        new Promise<any>((r) =>
          chrome.runtime.sendMessage({ type: 'LOAD_SESSION', sessionId, strays: 'discard' } as any, r),
        ),
      sid,
    );
    expect(load).toMatchObject({ ok: true });
    await popup.waitForSelector('.chip--live', { timeout: 10_000 });
    await popup.waitForTimeout(400);
    const popupLeaves = await report(popup, 'popup, light theme');
    const lightLeaves = await report(manager, 'manager, light theme');

    // Hover is a state with its own colours, and the old one failed the moment the pointer
    // arrived - a resting-state sweep cannot see it, so it has to be measured while hovering.
    // It also has to *change* something: the dark hover used to repaint the button with the
    // colour it already had, so the pointer arrived and nothing moved.
    const primary = '.quick-actions button.primary';
    const resting = await popup.evaluate(contrastOf, primary);
    await popup.hover(primary);
    await popup.waitForTimeout(250);
    const hovered = await popup.evaluate(contrastOf, primary);
    expect(hovered.ratio, `primary button on hover: ${JSON.stringify(hovered)}`).toBeGreaterThanOrEqual(hovered.need);
    expect(
      hovered.bg,
      `hover must be visible: the button keeps ${hovered.bg} on hover`,
    ).not.toBe(resting.bg);

    // The hierarchy has to be a real size difference, not only a weight difference.
    const sizes = await manager.evaluate(() => ({
      group: parseFloat(getComputedStyle(document.querySelector('.group-title .name')!).fontSize),
      tab: parseFloat(getComputedStyle(document.querySelector('.tab-title')!).fontSize),
    }));
    expect(
      sizes.group,
      `the group name (${sizes.group}px) must be larger than the tab title (${sizes.tab}px)`,
    ).toBeGreaterThan(sizes.tab);

    // The shortcut badge must sit on the search *input* row. `.search` has been two rows tall
    // since P4 added the scope/time controls under the input, and the badge - vertically centred
    // on the whole block - read as if it belonged to the 24h/7d filter instead of the input.
    // jsdom lays nothing out, so this is measured in the browser: compare both centres.
    const shortcut = await manager.evaluate(() => {
      const kbd = document.querySelector('.topbar .kbd')!.getBoundingClientRect();
      const input = document.querySelector('.topbar .search input')!.getBoundingClientRect();
      const round = (n: number) => Math.round(n * 10) / 10;
      return {
        kbdCentre: round(kbd.top + kbd.height / 2),
        inputCentre: round(input.top + input.height / 2),
        kbdHeight: round(kbd.height),
        inputHeight: round(input.height),
      };
    });
    expect(
      Math.abs(shortcut.kbdCentre - shortcut.inputCentre),
      `the Ctrl/Cmd+K badge must align with the search input, not the two-row search block: ${JSON.stringify(shortcut)}`,
    ).toBeLessThanOrEqual(2);

    // --- 2b. the kept-tab dot -------------------------------------------------------------
    // The dot is a 6px graphical object with no text, so neither sweep above looks at it and
    // jsdom resolves no colour at all. The session load above opened both fixture tabs, so close
    // them first - the kept state only exists on a *closed* row (an open one stays live, N3) -
    // then keep only b, which leaves a kept-closed dot and a plain-closed dot to compare.
    // Keeps are per session since W6, and the legacy global set is only migrated once, when the
    // session's keep set is first read, so writing `keepTabUrls` here is ignored.
    await popup.evaluate(
      (urls) =>
        Promise.all(
          urls.map((url) =>
            chrome.tabs.query({ url }).then((ts) => Promise.all(ts.map((t) => chrome.tabs.remove(t.id!)))),
          ),
        ),
      ['https://example.com/a', 'https://example.com/b'],
    );
    await popup.evaluate(
      (sessionId) => chrome.storage.local.set({ keepBySession: { [sessionId]: ['https://example.com/b'] } }),
      sid,
    );
    await manager.reload();
    await manager.waitForSelector('.group-title', { timeout: 20_000 });
    await manager.locator('.group-title').first().click();
    await manager.waitForSelector('.tab-row', { timeout: 10_000 });
    const dots = await manager.evaluate(() => {
      const rowFor = (needle: string) =>
        [...document.querySelectorAll<HTMLElement>('.tab-row')].find((r) => r.textContent?.includes(needle))!;
      const dot = (needle: string) => rowFor(needle).querySelector('.dot')!;
      return {
        keptClass: dot('Prisma').className,
        kept: getComputedStyle(dot('Prisma')).backgroundColor,
        plain: getComputedStyle(dot('NestJS')).backgroundColor,
      };
    });
    expect(dots.keptClass, `the kept dot must carry its own state, not the live/plain one`).toContain('keep');
    expect(dots.kept, `a kept-closed dot must carry the --keep token, not the live accent`).toBe('rgb(63, 107, 70)');
    expect(dots.plain, `a plain closed dot must stay muted`).toBe('rgb(102, 108, 102)');

    // --- 3. hit targets ------------------------------------------------------------------
    const tiny = await manager.evaluate(() =>
      [...document.querySelectorAll('button, select, a, input')]
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ el, r }) => (el as HTMLElement).tagName !== 'INPUT' && r.width > 0 && (r.width < 24 || r.height < 24))
        .map(({ el, r }) => `${el.tagName.toLowerCase()}.${(el.className || '-').toString().trim().split(/\s+/).join('.')} ${Math.round(r.width)}x${Math.round(r.height)}`),
    );
    expect(tiny, `targets under 24x24 (WCAG 2.2 AA 2.5.8):\n  ${tiny.join('\n  ')}`).toEqual([]);

    // --- 4. the same sweep in dark mode --------------------------------------------------
    await setTheme(manager, 'dark');
    await manager.reload();
    await manager.waitForSelector('.group-title', { timeout: 20_000 });
    await manager.locator('.group-title').first().click();
    await manager.waitForSelector('.tab-row', { timeout: 10_000 });
    await manager.waitForTimeout(500);
    await report(manager, 'manager, dark theme');
    // Two token sets, so the kept dot needs the dark value too - a light-only pin would pass while
    // the dark theme kept painting the light blue.
    const keptDark = await manager.evaluate(() => {
      const row = [...document.querySelectorAll<HTMLElement>('.tab-row')].find((r) =>
        r.textContent?.includes('Prisma'),
      )!;
      return getComputedStyle(row.querySelector('.dot')!).backgroundColor;
    });
    expect(keptDark, `the kept dot must take the dark --keep, not reuse the light one`).toBe('rgb(158, 206, 106)');
    // The popup is a second document with its own copy of the tokens.
    await popup.reload();
    await popup.waitForSelector('.popup .quick-actions', { timeout: 10_000 });
    await popup.waitForTimeout(400);
    await report(popup, 'popup, dark theme');
    const darkResting = await popup.evaluate(contrastOf, primary);
    await popup.hover(primary);
    await popup.waitForTimeout(250);
    const hoveredDark = await popup.evaluate(contrastOf, primary);
    expect(hoveredDark.ratio, `primary on hover, dark: ${JSON.stringify(hoveredDark)}`).toBeGreaterThanOrEqual(hoveredDark.need);
    // In dark the base *is* the light orange, so a hover that repaints the button with the colour
    // it already had left the pointer with nothing to see. Measured per theme, not once.
    expect(
      hoveredDark.bg,
      `hover must be visible in dark too: the button keeps ${hoveredDark.bg} on hover`,
    ).not.toBe(darkResting.bg);

    // --- 5. the toast in dark mode ---------------------------------------------------------
    // The toast background is --ink, which flips to near-white in dark mode, while the text was
    // a hardcoded #fff - white on white. Trigger the real toast (the topbar Sync button) and read
    // the resolved pair. The sheet guard in styles.test.ts covers both themes; this proves the
    // cascade on the built extension.
    await manager.locator('.topbar button.primary').click();
    await manager.waitForSelector('.toast-text', { timeout: 30_000 });
    const toastDark = await manager.evaluate(contrastOf, '.toast-text');
    expect(
      toastDark.ratio,
      `the toast text must be readable on the dark-theme toast: ${JSON.stringify(toastDark)}`,
    ).toBeGreaterThanOrEqual(4.5);

    // Light and dark are two token sets, so a fix in one is not a fix in the other - and both
    // surfaces have to actually be swept for this to mean anything.
    expect(lightLeaves.length).toBeGreaterThan(5);
    expect(popupLeaves.length).toBeGreaterThan(5);
    // The unsynced badge is the one leaf that prints the accent as text on the soft accent, and
    // it only exists while nothing is bound - so the badge is gone by the time the popup is bound
    // for the live chip. Assert the badge really was swept, or the ratio assertions above would
    // pass simply by never looking at it. The live chip is deliberately not asserted: it renders
    // no text, only a dot, so there is nothing there for a contrast ratio to apply to.
    expect(
      JSON.stringify(popupLeaves),
      'the popup sweep did not cover .badge, so its colour is unpinned',
    ).toContain('badge');
  } finally {
    await context.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

# Window Grouping Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One topbar "Window layout" menu (Sort / Ungroup / Group) plus two palette commands, so the user can flatten the bound window or rebuild the session's Chrome groups on demand without the manager's own group view changing.

**Architecture:** A single new background message `SET_WINDOW_GROUPING { sessionId, mode }` reuses the existing bound-window resolution and (for `group`) the existing `planWindowSort` + `applyWindowSort(...,'native')`. `ungroup` is a pure id filter plus one `chrome.tabs.ungroup` call; Chrome deletes groups that lose their last tab. The manager only gains a popover menu and toasts.

**Tech Stack:** TypeScript, Manifest V3 service worker, React 18 manager UI, jest 27 + ts-jest, Playwright (bundled Chromium) e2e.

**Spec:** `docs/superpowers/specs/2026-11-01-window-grouping-design.md`

## Global Constraints

- All code, comments, test names and docs are English; user-facing strings only via `extension/src/shared/i18n/messages.ts` (Vietnamese default, English fallback). Run `node ../scripts/check-english.mjs` from `extension/` before reporting done.
- Reply to the user in Vietnamese; commit messages are English Conventional Commits.
- UI components never call `chrome.*`; they `send()` messages declared in `protocol.ts`.
- `chrome.runtime.sendMessage` is always 2-arg.
- Do not touch `backend/` or `ai-service/`.
- Every task: RED (run the new test, read the failure) -> GREEN -> mutation proof -> full focused suite -> commit.
- Do not run `git commit` until the task's focused tests and `npx tsc --noEmit` pass.

## Review Focus

1. **Ungroup with a pinned tab grouped** - a pinned tab can be in a group; it must be ungrouped too (the rule is "every grouped tab in the window", not "every unpinned one").
2. **A window whose tabs are already flat** - Ungroup must succeed with `ungrouped: 0` and must not throw or touch anything.
3. **A stray (non-session) tab inside a real group** - Ungroup must free it; Group must leave it flat rather than invent a group for it.
4. **The session is not loaded (dormant row selected in the rail)** - both modes must refuse with `session-not-loaded` and change nothing; the toast must name the cause.
5. **The bound window was closed while the manager stayed open** - both modes must refuse with `window-gone` instead of throwing.

---

### Task 1: Pure ungroup plan

**Files:**
- Modify: `extension/src/shared/engine/windowSort.ts` (append at the end)
- Test: `extension/src/shared/engine/windowSort.test.ts`

**Interfaces:**
- Consumes: `SortTab` (`{ id, url, pinned, groupId, index }`), `TAB_GROUP_ID_NONE` from `./maintenance`.
- Produces: `planUngroup(tabs: SortTab[]): number[]` - the ids of every tab with `groupId !== TAB_GROUP_ID_NONE`, in window order (including pinned tabs).

- [ ] **Step 1: Write the failing test**

Append to `windowSort.test.ts`:

```ts
describe('planUngroup', () => {
  test('returns every grouped id, pinned tabs included, and nothing for a flat window', () => {
    const tabs = [
      { id: 1, url: 'https://a.com', pinned: true, groupId: 4, index: 0 },
      { id: 2, url: 'https://b.com', pinned: false, groupId: -1, index: 1 },
      { id: 3, url: 'https://c.com', pinned: false, groupId: 4, index: 2 },
    ];
    expect(planUngroup(tabs)).toEqual([1, 3]);
    expect(planUngroup([{ ...tabs[1] }])).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx jest src/shared/engine/windowSort.test.ts -t "planUngroup"`
Expected: FAIL - `planUngroup is not a function`.

- [ ] **Step 3: Implement**

Append to `windowSort.ts`:

```ts
/** Ids of every tab currently inside a Chrome group; empty for an already-flat window. */
export function planUngroup(tabs: SortTab[]): number[] {
  return tabs.filter((t) => t.groupId !== TAB_GROUP_ID_NONE).map((t) => t.id);
}
```

- [ ] **Step 4: Run the suite**

Run: `npx jest src/shared/engine/windowSort.test.ts`
Expected: all pass (9 tests).

- [ ] **Step 5: Mutation proof**

Change `!==` to `===` in the filter, re-run, confirm the new test fails, restore.

- [ ] **Step 6: Commit**

```bash
git add extension/src/shared/engine/windowSort.ts extension/src/shared/engine/windowSort.test.ts
git commit -m "feat(extension): plan the ungroup of a window"
```

---

### Task 2: `SET_WINDOW_GROUPING` - ungroup mode

**Files:**
- Modify: `extension/src/shared/protocol.ts` (the `UiToSw` union, next to `SORT_SESSION`)
- Modify: `extension/src/background/handlers.ts` (new `case`, immediately after `SORT_SESSION`)
- Test: `extension/src/background/handlers.test.ts` (inside the `SORT_SESSION` describe or a new `SET_WINDOW_GROUPING` describe)

**Interfaces:**
- Consumes: `planUngroup`, `windowSortAdapter.ungroup(tabIds)`, `getBindingForSession`, `chrome.windows.get`.
- Produces: success `{ ok: true, data: { mode: 'ungroup', ungrouped: number } }`; failures `not-authenticated` | `session-not-loaded` | `window-gone` | `grouping-failed`.

- [ ] **Step 1: Write the failing tests**

Add a `describe('SET_WINDOW_GROUPING', () => { ... })` in `handlers.test.ts` with two tests: one ungroups a mixed window, one refuses a dormant session.

```ts
test('ungroups every grouped tab of the loaded window', async () => {
  getBindingForSessionMock.mockResolvedValue({ sessionId: 's1', windowId: 5 });
  setWindow(
    [
      { id: 10, url: 'https://a.com', index: 0, groupId: 3, pinned: true },
      { id: 11, url: 'https://b.com', index: 1, groupId: -1, pinned: false },
      { id: 12, url: 'https://c.com', index: 2, groupId: 3, pinned: false },
    ],
    [{ id: 3, title: 'Work', color: 'blue' }],
  );
  const res = await handleMessage({ type: 'SET_WINDOW_GROUPING', sessionId: 's1', mode: 'ungroup' });
  expect(res).toEqual({ ok: true, data: { mode: 'ungroup', ungrouped: 2 } });
  expect((chrome.tabs as any).ungroup).toHaveBeenCalledWith([10, 12]);
});

test('a dormant session refuses to change the window grouping', async () => {
  getBindingForSessionMock.mockResolvedValue(undefined);
  const res = await handleMessage({ type: 'SET_WINDOW_GROUPING', sessionId: 's1', mode: 'ungroup' });
  expect(res).toEqual({ ok: false, error: 'session-not-loaded' });
  expect((chrome.tabs as any).ungroup).not.toHaveBeenCalled();
});
```

Use the file's existing helpers (`getBindingForSessionMock`, `setWindow`) exactly as the `SORT_SESSION` tests do; if `setWindow` in this file is named differently, mirror the sort tests' setup instead.

- [ ] **Step 2: Run to see it fail**

Run: `npx jest src/background/handlers.test.ts -t "SET_WINDOW_GROUPING"`
Expected: TS error - the message type is not in the union (`tsc`) or the handler returns `unknown message`; both are acceptable RED states, record which one you saw.

- [ ] **Step 3: Add the protocol entry**

In `protocol.ts`, after the `SORT_SESSION` line:

```ts
  | { type: 'SET_WINDOW_GROUPING'; sessionId: string; mode: 'group' | 'ungroup' }
```

- [ ] **Step 4: Implement the handler case**

In `handlers.ts`, directly after the `SORT_SESSION` case:

```ts
      case 'SET_WINDOW_GROUPING': {
        const token = await getToken();
        if (!token) return { ok: false, error: 'not-authenticated' };
        const binding = await getBindingForSession(msg.sessionId);
        if (!binding?.sessionId) return { ok: false, error: 'session-not-loaded' };
        const win = await chrome.windows.get(binding.windowId).catch(() => null);
        if (!win || win.type !== 'normal') return { ok: false, error: 'window-gone' };
        try {
          const tabs = await windowSortAdapter.queryTabs(binding.windowId);
          if (msg.mode === 'ungroup') {
            const ids = planUngroup(tabs);
            if (ids.length) await windowSortAdapter.ungroup(ids);
            return { ok: true, data: { mode: 'ungroup', ungrouped: ids.length } };
          }
          return { ok: false, error: 'grouping-failed' };
        } catch {
          return { ok: false, error: 'grouping-failed' };
        }
      }
```

Import `planUngroup` from `../shared/engine/windowSort` in the existing import.

- [ ] **Step 5: Run and verify**

Run: `npx jest src/background/handlers.test.ts -t "SET_WINDOW_GROUPING"` then `npx tsc --noEmit`
Expected: pass, tsc 0.

- [ ] **Step 6: Mutation proof**

Delete the `if (ids.length) ...ungroup(ids)` line, re-run, confirm the first test fails, restore.

- [ ] **Step 7: Commit**

```bash
git add extension/src/shared/protocol.ts extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): ungroup the loaded window on request"
```

---

### Task 3: `SET_WINDOW_GROUPING` - group mode

**Files:**
- Modify: `extension/src/background/handlers.ts` (replace the `grouping-failed` placeholder branch)
- Test: `extension/src/background/handlers.test.ts`

**Interfaces:**
- Consumes: `getSettings`, `apiClientFor(settings.apiBaseUrl).getSession(token, id)`, `planWindowSort`, `applyWindowSort(adapter, windowId, plan, 'native')`, `chrome.tabGroups.query`.
- Produces: success `{ ok: true, data: { mode: 'group', moved, grouped, strays } }`.

- [ ] **Step 1: Write the failing tests**

Two tests: a session with one group and a stray tab; and a dead window.

```ts
test('rebuilds the session groups and leaves a stray tab flat', async () => {
  getBindingForSessionMock.mockResolvedValue({ sessionId: 's1', windowId: 5 });
  client().getSession.mockResolvedValueOnce({
    id: 's1',
    name: 'S',
    updatedAt: 0,
    groups: [
      {
        id: 'g1',
        name: 'Work',
        tabs: [
          { id: 't1', title: 'A', url: 'https://a.com', groupId: 'g1' },
          { id: 't2', title: 'B', url: 'https://b.com', groupId: 'g1' },
        ],
      },
    ],
  });
  setWindow(
    [
      { id: 10, url: 'https://a.com', index: 0, groupId: -1, pinned: false },
      { id: 11, url: 'https://stray.com', index: 1, groupId: -1, pinned: false },
      { id: 12, url: 'https://b.com', index: 2, groupId: -1, pinned: false },
    ],
    [],
  );
  const res = await handleMessage({ type: 'SET_WINDOW_GROUPING', sessionId: 's1', mode: 'group' });
  expect(res).toEqual({ ok: true, data: { mode: 'group', moved: 3, grouped: 1, strays: 1 } });
  expect((chrome.tabs as any).group).toHaveBeenCalledWith({
    tabIds: [10, 12],
    createProperties: { windowId: 5 },
  });
  expect((chrome as any).tabGroups.update).toHaveBeenCalledWith(7, { title: 'Work', color: expect.any(String) });
});

test('a closed window refuses the grouping', async () => {
  getBindingForSessionMock.mockResolvedValue({ sessionId: 's1', windowId: 5 });
  (chrome.windows.get as jest.Mock).mockRejectedValueOnce(new Error('no window'));
  const res = await handleMessage({ type: 'SET_WINDOW_GROUPING', sessionId: 's1', mode: 'group' });
  expect(res).toEqual({ ok: false, error: 'window-gone' });
});
```

- [ ] **Step 2: Run to see it fail**

Run: `npx jest src/background/handlers.test.ts -t "SET_WINDOW_GROUPING"`
Expected: the group tests fail with `grouping-failed` (the placeholder) or a count mismatch.

- [ ] **Step 3: Implement**

Replace `return { ok: false, error: 'grouping-failed' };` (the placeholder inside the `try`) with:

```ts
          const settings = await getSettings();
          const client = apiClientFor(settings.apiBaseUrl);
          const session = await client.getSession(token, msg.sessionId);
          const groups = await chrome.tabGroups.query({ windowId: binding.windowId }).then((gs) =>
            gs.map((g) => ({ id: g.id, title: g.title ?? '', color: g.color ?? 'grey' })),
          );
          const plan = planWindowSort({ session, tabs, groups });
          const result = await applyWindowSort(windowSortAdapter, binding.windowId, plan, 'native');
          return { ok: true, data: { mode: 'group', ...result } };
```

- [ ] **Step 4: Run and verify**

Run: `npx jest src/background/handlers.test.ts` and `npx tsc --noEmit`
Expected: whole file green (152 + 4 tests), tsc 0.

- [ ] **Step 5: Mutation proofs**

1. Replace `'native'` with `'flat'` -> the group test must fail (no `tabs.group` call).
2. Remove the `win` guard -> the closed-window test must fail with `grouping-failed`.
Restore both, re-run green.

- [ ] **Step 6: Commit**

```bash
git add extension/src/background/handlers.ts extension/src/background/handlers.test.ts
git commit -m "feat(extension): rebuild the session groups in the loaded window"
```

---

### Task 4: Catalog keys, layout menu, toasts

**Files:**
- Modify: `extension/src/shared/i18n/messages.ts` (en block near `sort.*`; vi block near its `sort.*`)
- Modify: `extension/src/manager/App.tsx` (topbar button -> menu, new `setGrouping`, two action fields)
- Modify: `extension/src/styles.css` (menu rules)
- Test: `extension/src/manager/App.test.tsx`, `extension/src/styles.test.ts`

**Interfaces:**
- Consumes: `SET_WINDOW_GROUPING`, `reportFailure`, `reportCrash`, `toast`.
- Produces: catalog keys `layout.aria`, `layout.sort`, `layout.ungroup`, `layout.group`, `group.ungrouped`, `group.grouped`, `error.groupingFailed`, `palette.ungroupWindow`, `palette.groupWindow` (the palette two are consumed in Task 5); App actions `ungroupActiveWindow` and `groupActiveWindow` (threaded into `buildCommands` in Task 5).

- [ ] **Step 1: Write the failing App tests**

Append to `App.test.tsx` (mirror the existing SORT test's `GET_STATE`/`GET_SESSION` mock setup):

```ts
test('the layout menu ungroups and groups the loaded window', async () => {
  const calls: any[] = [];
  (gChrome.runtime.sendMessage as jest.Mock).mockImplementation((msg: any, cb?: (r: any) => void) => {
    calls.push(msg);
    if (msg.type === 'GET_STATE') cb?.({ ok: true, data: twoSessionsState() });
    else if (msg.type === 'GET_SESSION') cb?.({ ok: true, data: session });
    else if (msg.type === 'SET_WINDOW_GROUPING')
      cb?.({
        ok: true,
        data:
          msg.mode === 'ungroup'
            ? { mode: 'ungroup', ungrouped: 3 }
            : { mode: 'group', moved: 3, grouped: 2, strays: 0 },
      });
    else cb?.({ ok: true });
    return true;
  });
  render(<App />);
  await screen.findByText('Dev Task');
  const trigger = screen.getByRole('button', { name: translate('vi', 'layout.aria') });

  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitem', { name: translate('vi', 'layout.ungroup') }));
  await screen.findByText(translate('vi', 'group.ungrouped', { tabs: 3 }));
  expect(calls.some((m) => m.type === 'SET_WINDOW_GROUPING' && m.mode === 'ungroup')).toBe(true);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');

  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitem', { name: translate('vi', 'layout.group') }));
  await screen.findByText(translate('vi', 'group.grouped', { tabs: 3, groups: 2 }));
  expect(calls.some((m) => m.type === 'SET_WINDOW_GROUPING' && m.mode === 'group')).toBe(true);
});

test('the layout menu closes on Escape without dispatching anything', async () => {
  render(<App />);
  await screen.findByText('Dev Task');
  fireEvent.click(screen.getByRole('button', { name: translate('vi', 'layout.aria') }));
  expect(screen.getByRole('menu')).toBeTruthy();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
});
```

- [ ] **Step 2: Run to see them fail**

Run: `npx jest src/manager/App.test.tsx -t "layout menu"`
Expected: fail - `layout.aria` is not a key (TS) / no such button.

- [ ] **Step 3: Add the catalog keys (both locales)**

English, after `sort.doneFlat`:

```ts
  'layout.aria': 'Window layout',
  'layout.sort': 'Sort window',
  'layout.ungroup': 'Ungroup window',
  'layout.group': 'Group window',
  'group.ungrouped': 'Ungrouped {tabs} tabs',
  'group.grouped': 'Grouped {tabs} tabs into {groups} groups',
  'error.groupingFailed': 'Could not change the window grouping',
  'palette.ungroupWindow': 'Ungroup the open window...',
  'palette.groupWindow': 'Group the open window...',
```

Vietnamese (write with the editor, never through PowerShell `Add-Content`/`Set-Content`): `layout.aria` = "Bố cục cửa sổ", `layout.sort` = "Sắp xếp cửa sổ", `layout.ungroup` = "Bỏ nhóm cửa sổ", `layout.group` = "Gom nhóm cửa sổ", `group.ungrouped` = "Đã bỏ nhóm {tabs} tab", `group.grouped` = "Đã gom {tabs} tab vào {groups} nhóm", `error.groupingFailed` = "Không đổi được nhóm của cửa sổ", `palette.ungroupWindow` = "Bỏ nhóm cửa sổ đang mở...", `palette.groupWindow` = "Gom nhóm cửa sổ đang mở...".

Add `'grouping-failed': 'error.groupingFailed',` to `ERROR_KEYS` in `extension/src/shared/i18n/errors.ts`.

- [ ] **Step 4: Implement the menu**

In `App.tsx`, add near the other state:

```tsx
  const [layoutOpen, setLayoutOpen] = useState(false);
  const layoutRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!layoutOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!layoutRef.current?.contains(e.target as Node)) setLayoutOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLayoutOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [layoutOpen]);
```

Add the handler next to `sortActiveSession`:

```tsx
  const setGrouping = (mode: 'group' | 'ungroup') => {
    const target = boundSessionId ?? activeId;
    if (!target) return;
    void send({ type: 'SET_WINDOW_GROUPING', sessionId: target, mode })
      .then((res) => {
        if (!res.ok) {
          reportFailure(res, 'error.groupingFailed', t);
          return;
        }
        const data = res.data as { ungrouped?: number; moved?: number; grouped?: number };
        toast(
          mode === 'ungroup'
            ? t('group.ungrouped', { tabs: data.ungrouped ?? 0 })
            : t('group.grouped', { tabs: data.moved ?? 0, groups: data.grouped ?? 0 }),
          'success',
        );
      })
      .catch(() => reportCrash(t));
  };
```

Replace the current sort `<button ...>` with:

```tsx
            <div className="layout-menu" ref={layoutRef}>
              <button
                type="button"
                className="icon-btn"
                aria-label={t('layout.aria')}
                title={t('layout.aria')}
                aria-haspopup="menu"
                aria-expanded={layoutOpen}
                onClick={() => setLayoutOpen((v) => !v)}
              >
                <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M40 64h120" />
                  <path d="M40 128h88" />
                  <path d="M40 192h56" />
                  <path d="M200 96v112" />
                  <path d="M176 184l24 24 24-24" />
                </svg>
              </button>
              {layoutOpen && (
                <div className="layout-items" role="menu" aria-label={t('layout.aria')}>
                  <button type="button" role="menuitem" onClick={() => { setLayoutOpen(false); sortActiveSession(); }}>
                    {t('layout.sort')}
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setLayoutOpen(false); setGrouping('ungroup'); }}>
                    {t('layout.ungroup')}
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setLayoutOpen(false); setGrouping('group'); }}>
                    {t('layout.group')}
                  </button>
                </div>
              )}
            </div>
```

- [ ] **Step 5: Add the CSS**

Append after the `.icon-btn` block in `styles.css`:

```css
.layout-menu { position: relative; }
.layout-items {
  position: absolute; top: calc(100% + var(--grid) / 2); right: 0; z-index: 20;
  display: flex; flex-direction: column; min-width: 168px; padding: calc(var(--grid) / 2);
  background: var(--bg); border: 1px solid var(--hairline); border-radius: var(--radius-ctl);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
}
.layout-items button {
  text-align: left; padding: calc(var(--grid) / 2); border: 0; border-radius: var(--radius-ctl);
  background: transparent; color: var(--ink); font: inherit; font-size: 13px; cursor: pointer;
}
.layout-items button:hover, .layout-items button:focus-visible { background: var(--bg-2); }
```

Add a `styles.test.ts` case asserting `.layout-items` is absolutely positioned and every `.layout-items button` sets `text-align: left` (the sheet is the only guard jsdom can see for the popover).

- [ ] **Step 6: Run and verify**

Run: `npx jest src/manager/App.test.tsx src/styles.test.ts`, then `npx jest src/shared/i18n`, `npx tsc --noEmit`
Expected: green, tsc 0.

- [ ] **Step 7: Mutation proofs**

1. Remove the `reportFailure` branch (toast success even on refusal) -> add-and-run a refusal case is optional; instead delete the `setLayoutOpen(false)` on the Ungroup item and confirm the `aria-expanded` assertion fails.
2. Remove the `mousedown` listener and confirm an outside-click test (add one: `fireEvent.mouseDown(document.body)` -> menu gone) fails.
Restore both.

- [ ] **Step 8: Commit**

```bash
git add extension/src/shared/i18n/messages.ts extension/src/shared/i18n/errors.ts extension/src/manager/App.tsx extension/src/manager/App.test.tsx extension/src/styles.css extension/src/styles.test.ts
git commit -m "feat(extension): open sort, ungroup and group from one topbar menu"
```

---

### Task 5: Palette parity

**Files:**
- Modify: `extension/src/manager/commands.ts` (`CommandActions` + `actionsFirst`)
- Modify: `extension/src/manager/App.tsx` (pass the two actions into `buildCommands`)
- Test: `extension/src/manager/commands.test.ts`

**Interfaces:**
- Consumes: the `ungroupActiveWindow`/`groupActiveWindow` handlers from Task 4 (name them `ungroupWindow`/`groupWindow` in App and wire the same function into both the menu and the palette).
- Produces: commands `action:ungroup-window` and `action:group-window`.

- [ ] **Step 1: Write the failing test**

```ts
test('the palette offers ungrouping and grouping the open window', () => {
  const a = { ...actions(), ungroupWindow: jest.fn(), groupWindow: jest.fn() };
  const list = buildCommands(ctx({ actions: a }), t);
  expect(byId(list, 'action:ungroup-window').label).toBe('palette.ungroupWindow');
  byId(list, 'action:ungroup-window').run();
  byId(list, 'action:group-window').run();
  expect(a.ungroupWindow).toHaveBeenCalledTimes(1);
  expect(a.groupWindow).toHaveBeenCalledTimes(1);
});
```

Add `ungroupWindow: jest.fn()` and `groupWindow: jest.fn()` to the shared `actions()` fixture.

- [ ] **Step 2: Run to see it fail**

Run: `npx jest src/manager/commands.test.ts -t "ungrouping and grouping"`
Expected: FAIL - the commands are missing (TS error on the new action fields).

- [ ] **Step 3: Implement**

In `commands.ts`, extend `CommandActions` with `ungroupWindow: () => void;` and `groupWindow: () => void;`, and add to `actionsFirst` after the sort entry:

```ts
    { id: 'action:ungroup-window', label: t('palette.ungroupWindow'), run: actions.ungroupWindow },
    { id: 'action:group-window', label: t('palette.groupWindow'), run: actions.groupWindow },
```

In `App.tsx`, rename/extract so the palette and menu share handlers, and add to the `actions` object:

```tsx
                ungroupWindow: () => setGrouping('ungroup'),
                groupWindow: () => setGrouping('group'),
```

- [ ] **Step 4: Run and verify**

Run: `npx jest src/manager/commands.test.ts src/manager/App.test.tsx`, `npx tsc --noEmit`
Expected: green, tsc 0.

- [ ] **Step 5: Mutation proof**

Swap `ungroupWindow`/`groupWindow` in the command list, confirm the new test fails, restore.

- [ ] **Step 6: Commit**

```bash
git add extension/src/manager/commands.ts extension/src/manager/commands.test.ts extension/src/manager/App.tsx
git commit -m "feat(extension): add ungroup and group to the command palette"
```

---

### Task 6: Real-browser end-to-end + gate

**Files:**
- Test: `extension/e2e/order.spec.ts` (append a third test)

**Interfaces:**
- Consumes: the built `extension/dist`, the local backend, `loadSession` from `e2e/support`.

- [ ] **Step 1: Write the failing e2e**

Append a test that (mirroring the flat-sort test's setup) seeds a session with a `Work` group (2 tabs) and one ungrouped tab (backend files it into `Synced`), loads it into a created window, then:

```ts
test('the layout menu flattens the window and rebuilds the session groups', async () => {
  // ... setup identical to the flat test, urls ['/grp-w1', '/grp-w2', '/grp-s1'], group 'Work'
  const windowState = () =>
    worker.evaluate(async (wid) => {
      const tabs = (await chrome.tabs.query({ windowId: wid })).slice().sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      const groups = await chrome.tabGroups.query({ windowId: wid });
      return {
        urls: tabs.map((t) => t.url ?? '').filter((u) => u.includes('/grp-')),
        grouped: tabs.filter((t) => (t.groupId ?? -1) !== -1).length,
        groupTitles: groups.map((g) => (g.title ?? '').trim()).sort(),
      };
    }, windowId);

  await manager.getByRole('button', { name: translate('vi', 'layout.aria') }).click();
  await manager.getByRole('menuitem', { name: translate('vi', 'layout.ungroup') }).click();
  await expect.poll(windowState, { timeout: 30_000 }).toMatchObject({ grouped: 0, groupTitles: [] });
  await expect(manager.locator('.toast')).toContainText(translate('vi', 'group.ungrouped', { tabs: 3 }));

  await manager.getByRole('button', { name: translate('vi', 'layout.aria') }).click();
  await manager.getByRole('menuitem', { name: translate('vi', 'layout.group') }).click();
  await expect.poll(windowState, { timeout: 30_000 }).toMatchObject({
    urls: ['https://example.com/grp-w1', 'https://example.com/grp-w2', 'https://example.org/grp-s1'],
    groupTitles: ['Synced', 'Work'],
  });
});
```

- [ ] **Step 2: Build and run to see it fail**

Run: `npm run build` then `npx playwright test e2e/order.spec.ts -g "layout menu"`
Expected: FAIL - no menu button (if Task 4 landed, instead expect a behaviour assertion to fail until the handler is right).

- [ ] **Step 3: Run it green**

Run the same command.
Expected: PASS. If Chrome rejects something, read the failure before changing code; `group` reuses the already-proven sort path.

- [ ] **Step 4: Mutation proof**

Comment out the ungroup call in the handler, rebuild, re-run: the flat assertion must fail. Restore, rebuild, green.

- [ ] **Step 5: Full gate**

Run from `extension/`:
- `npx jest` (expect 804 + 9 new = 813, 68 suites)
- `npx tsc --noEmit` (0)
- `npm run build` (OK)
- `npx playwright test` (expect 30/30; if `workspace.spec.ts` fails only under parallel load, re-run it alone and record both results)
- `node ../scripts/check-english.mjs` (clean)

- [ ] **Step 6: Commit**

```bash
git add extension/e2e/order.spec.ts
git commit -m "test(extension): pin ungroup and group from the layout menu"
```

- [ ] **Step 7: Record the round (H1 convention)**

Add a History block to the root `AGENTS.md` and, if the design changed while coding, rows to `docs/decisions.md` (WG1-WG10). Commit as `docs: record the window grouping round`.

---

## Self-Review Notes

- Spec WG1 (one message, two modes) -> Tasks 2-3; WG2 (whole window) -> Tasks 1-3; WG3/WG7 (sort unchanged, per-group sort kept) -> Task 4 keeps `SORT_SESSION` as-is; WG4 -> Task 3; WG5 -> Task 1; WG6 -> Tasks 2-3 (guards + tests); WG8 -> Task 4; WG9 -> Task 5; WG10 (no persistence) -> nothing added anywhere.
- Review Focus lines map to: 1 -> Task 2 first test (pinned tab in the list); 2 -> Task 1 empty case + the `ids.length` guard; 3 -> Task 3 stray assertion; 4 -> Task 2 second test; 5 -> Task 3 second test.

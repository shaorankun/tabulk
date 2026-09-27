type Area = 'local' | 'sync' | 'session';
type Store = { [key: string]: unknown };

const changeListeners = new Set<
  (changes: Record<string, unknown>, areaName: string) => void
>();

function makeArea(area: Area, initial: Store = {}) {
  const store: Store = { ...initial };
  return {
    get: jest.fn(async (keys?: string | string[] | null) => {
      if (keys === null || keys === undefined) return { ...store };
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Store = {};
      for (const k of list) if (k in store) out[k] = store[k];
      return out;
    }),
    set: jest.fn(async (items: Store) => {
      const changes: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(items)) changes[k] = { oldValue: store[k], newValue: v };
      Object.assign(store, items);
      for (const fn of changeListeners) fn(changes, area);
    }),
    remove: jest.fn(async (keys: string | string[]) => {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete store[k];
    }),
    clear: jest.fn(async () => {
      for (const k of Object.keys(store)) delete store[k];
    }),
  };
}

const areas: Record<Area, ReturnType<typeof makeArea>> = {
  local: makeArea('local'),
  sync: makeArea('sync'),
  session: makeArea('session'),
};

const base = (globalThis as Record<string, unknown>).chrome as Record<string, unknown> | undefined;
(globalThis as Record<string, unknown>).chrome = {
  ...(base ?? {}),
  storage: {
    ...areas,
    onChanged: {
      // jest.fn keeps the existing tests that inspect .mock.calls working, while the
      // body makes the subscription real so I18nProvider re-renders in tests.
      addListener: jest.fn((fn: (changes: Record<string, unknown>, areaName: string) => void) => {
        changeListeners.add(fn);
      }),
      removeListener: jest.fn((fn: (changes: Record<string, unknown>, areaName: string) => void) => {
        changeListeners.delete(fn);
      }),
    },
  },
};

/**
 * Dispatches a change payload to the listeners, exactly as given. It never touches the
 * store: a test that emits a change must seed the area itself, because listeners such as
 * I18nProvider re-read storage rather than trusting the payload.
 */
export function emitChange(area: Area, changes: Record<string, unknown>): void {
  for (const fn of changeListeners) fn(changes, area);
}

/** Drops every registered listener. Called between tests so none leaks into the next one. */
export function resetChangeListeners(): void {
  changeListeners.clear();
}

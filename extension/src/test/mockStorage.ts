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
 * Simulates a write that happened outside the test: applies the `newValue`s to the area
 * and then notifies, so a listener that reads the store back sees what it was told about.
 */
export function emitChange(area: Area, changes: Record<string, unknown>): void {
  const items: Store = {};
  for (const [k, v] of Object.entries(changes)) {
    const newValue = (v as { newValue?: unknown }).newValue;
    if (newValue !== undefined) items[k] = newValue;
  }
  if (Object.keys(items).length === 0) {
    for (const fn of changeListeners) fn(changes, area);
    return;
  }
  void areas[area].set(items);
}

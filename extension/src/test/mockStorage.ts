type Area = 'local' | 'sync' | 'session';
type Store = { [key: string]: unknown };

function makeArea(initial: Store = {}) {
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
      Object.assign(store, items);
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
  local: makeArea(),
  sync: makeArea(),
  session: makeArea(),
};

const base = (globalThis as Record<string, unknown>).chrome as Record<string, unknown> | undefined;
(globalThis as Record<string, unknown>).chrome = {
  ...(base ?? {}),
  storage: {
    ...areas,
    onChanged: {
      addListener: jest.fn(),
      removeListener: jest.fn(),
    },
  },
};

export {};
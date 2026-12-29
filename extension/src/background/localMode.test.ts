import '../test/mockStorage';
import { handleMessage } from './handlers';
import { DEFAULT_SETTINGS, clearAccountData, getNoAuthOrigin } from '../shared/storage';
import { LOCAL_DB_KEY } from '../shared/localApiClient';

describe('local-only mode and CHECK_SERVER', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    await chrome.storage.local.clear();
    await chrome.storage.sync.clear();
    await chrome.storage.session.clear();
    const g = globalThis.chrome as unknown as Record<string, unknown>;
    g.windows = {
      ...(g.windows as Record<string, unknown> | undefined),
      getCurrent: jest.fn().mockResolvedValue({ id: 1 }),
    };
    g.tabs = {
      ...(g.tabs as Record<string, unknown> | undefined),
      query: jest.fn().mockResolvedValue([]),
    };
    g.action = {
      ...(g.action as Record<string, unknown> | undefined),
      setBadgeText: jest.fn().mockResolvedValue(undefined),
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('works end-to-end in local storageMode without auth token or network fetch', async () => {
    globalThis.fetch = jest.fn(() => {
      throw new Error('fetch should not be called in local mode');
    }) as unknown as typeof fetch;

    await chrome.storage.sync.set({
      settings: { ...DEFAULT_SETTINGS, storageMode: 'local' },
    });

    const stateRes = await handleMessage({ type: 'GET_STATE' });
    expect(stateRes.ok).toBe(true);
    if (stateRes.ok) {
      expect(stateRes.data).toMatchObject({
        tokenPresent: true,
        storageMode: 'local',
        authRequired: false,
        serverStatus: 'local',
      });
    }

    const created = await handleMessage({ type: 'SESSION_CREATE', name: 'Local Session' });
    expect(created.ok).toBe(true);

    const checkRes = await handleMessage({ type: 'CHECK_SERVER' });
    expect(checkRes).toEqual({
      ok: true,
      data: { status: 'local', authRequired: false, aiEnabled: false },
    });

    const listed = await handleMessage({ type: 'GET_STATE' });
    expect(listed.ok && (listed.data as { sessions: { name: string }[] }).sessions).toHaveLength(1);
  });

  it('preserves tabulkLocalDb when switching storageMode via SET_SETTING or clearAccountData', async () => {
    await chrome.storage.sync.set({
      settings: { ...DEFAULT_SETTINGS, storageMode: 'local' },
    });
    await handleMessage({ type: 'SESSION_CREATE', name: 'Keep Me' });
    await handleMessage({ type: 'SET_SETTING', key: 'storageMode', value: 'remote' });
    await clearAccountData();

    const stored = await chrome.storage.local.get(LOCAL_DB_KEY);
    expect((stored[LOCAL_DB_KEY] as { sessions: { name: string }[] }).sessions[0].name).toBe(
      'Keep Me',
    );
  });

  it('CHECK_SERVER records noAuthOrigin when server reports authRequired=false', async () => {
    await chrome.storage.sync.set({
      settings: { ...DEFAULT_SETTINGS, storageMode: 'remote', apiBaseUrl: 'http://localhost:3000' },
    });
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, authRequired: false, aiEnabled: false }),
    }) as unknown as typeof fetch;

    const check = await handleMessage({ type: 'CHECK_SERVER' });
    expect(check).toEqual({
      ok: true,
      data: { status: 'online', authRequired: false, aiEnabled: false },
    });
    expect(await getNoAuthOrigin()).toBe('http://localhost:3000');
  });

  it('CHECK_SERVER reports offline when fetch rejects', async () => {
    await chrome.storage.sync.set({
      settings: { ...DEFAULT_SETTINGS, storageMode: 'remote', apiBaseUrl: 'https://api.example.com' },
    });
    globalThis.fetch = jest.fn().mockRejectedValue(new Error('network down')) as unknown as typeof fetch;

    const check = await handleMessage({ type: 'CHECK_SERVER' });
    expect(check).toEqual({
      ok: true,
      data: { status: 'offline', authRequired: true, aiEnabled: false },
    });
  });
});

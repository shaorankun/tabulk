import { createApiClient } from './apiClient';

const ok = (body: any) =>
  ({ ok: true, status: 200, json: async () => body }) as Response;

test('syncMerge POST /sessions/:id/sync body {tabs}, parse {added,duplicates,total}', async () => {
  const fetchMock = jest.fn().mockResolvedValue(ok({ added: 2, duplicates: 1, total: 5 }));
  const client = createApiClient('http://localhost:3000', fetchMock);
  const r = await client.syncMerge('tok', 's1', [
    { title: 'a', url: 'https://a.com', favIconUrl: 'https://a.com/fav.ico' },
  ]);
  expect(fetchMock).toHaveBeenCalledWith(
    'http://localhost:3000/sessions/s1/sync',
    expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ Authorization: 'Bearer tok' }),
      body: JSON.stringify({
        tabs: [{ title: 'a', url: 'https://a.com', favIconUrl: 'https://a.com/fav.ico' }],
      }),
    }),
  );
  expect(r).toEqual({ added: 2, duplicates: 1, total: 5 });
});

test('401 → {kind:"auth"}', async () => {
  const fetchMock = jest.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
  const client = createApiClient('http://x', fetchMock);
  await expect(client.getSessions('bad')).rejects.toMatchObject({ kind: 'auth' });
});

test('network reject → {kind:"network"}', async () => {
  const fetchMock = jest.fn().mockRejectedValue(new TypeError('fetch failed'));
  const client = createApiClient('http://x', fetchMock);
  await expect(client.getSessions('t')).rejects.toMatchObject({ kind: 'network' });
});

test('an API error carries the HTTP status, so a 404 can be told from a 500', async () => {
  const fetchMock = jest.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({ message: 'Session not found' }) });
  const client = createApiClient('http://x', fetchMock);
  await expect(client.getSession('tok', 'gone')).rejects.toMatchObject({
    kind: 'server',
    status: 404,
  });
});

test('an API error throws an Error carrying a message and keeping .kind (avoiding String(e) → "[object Object]")', async () => {
  const fetchMock = jest.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
  const client = createApiClient('http://x', fetchMock);
  const e = await client.getSessions('tok').catch((x) => x);
  expect(e).toBeInstanceOf(Error);
  expect((e as Error).message).toContain('500');
  expect((e as { kind?: string }).kind).toBe('server');
});

test('401 → Error instance with a message and kind "auth"', async () => {
  const fetchMock = jest.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
  const client = createApiClient('http://x', fetchMock);
  const e = await client.getSessions('bad').catch((x) => x);
  expect(e).toBeInstanceOf(Error);
  expect((e as Error).message).toContain('401');
  expect((e as { kind?: string }).kind).toBe('auth');
});

test('400 → uses the friendly message from the backend body (array message: password too short)', async () => {
  const fetchMock = jest.fn().mockResolvedValue({
    ok: false,
    status: 400,
    json: async () => ({
      message: ['password must be longer than or equal to 8 characters'],
      statusCode: 400,
    }),
  });
  const client = createApiClient('http://x', fetchMock);
  const e = await client.register('a@b.com', 'abc').catch((x) => x);
  expect((e as Error).message).toContain('password must be longer than or equal to 8');
});

test('401 → uses the friendly message from the backend body (string message)', async () => {
  const fetchMock = jest.fn().mockResolvedValue({
    ok: false,
    status: 401,
    json: async () => ({ message: 'Invalid credentials', statusCode: 401 }),
  });
  const client = createApiClient('http://x', fetchMock);
  const e = await client.login('a@b.com', 'wrong').catch((x) => x);
  expect((e as Error).message).toContain('Invalid credentials');
});

test('network reject → Error instance with a message and kind "network"', async () => {
  const fetchMock = jest.fn().mockRejectedValue(new TypeError('fetch failed'));
  const client = createApiClient('http://x', fetchMock);
  const e = await client.getSessions('t').catch((x) => x);
  expect(e).toBeInstanceOf(Error);
  expect((e as Error).message).toContain('fetch failed');
  expect((e as { kind?: string }).kind).toBe('network');
});

test('DELETE 204 No Content → resolves (no throw when the json is empty)', async () => {
  const fetchMock = jest.fn().mockResolvedValue({
    ok: true,
    status: 204,
    json: async () => {
      throw new SyntaxError('Unexpected end of input');
    },
  });
  const client = createApiClient('http://x', fetchMock);
  await expect(client.deleteSession('tok', 's1')).resolves.toBeUndefined();
  await expect(client.deleteGroup('tok', 'g1')).resolves.toBeUndefined();
  await expect(client.deleteTab('tok', 't1')).resolves.toBeUndefined();
});

test('deleteTab appends ?source=cleanup only when the caller asks for it', async () => {
  const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 204, json: async () => { throw new SyntaxError('Unexpected end of input'); } });
  const client = createApiClient('http://x', fetchMock);
  await client.deleteTab('tok', 't1', 'cleanup');
  expect(fetchMock).toHaveBeenCalledWith(
    'http://x/tabs/t1?source=cleanup',
    expect.objectContaining({ method: 'DELETE' }),
  );
  fetchMock.mockClear();
  await client.deleteTab('tok', 't1');
  expect(fetchMock).toHaveBeenCalledWith('http://x/tabs/t1', expect.objectContaining({ method: 'DELETE' }));
});

test('renameSession PATCHes /sessions/:id with body {name} and parses the returned session', async () => {
  const fetchMock = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ id: 's1', name: 'New name', groups: [] }),
  });
  const client = createApiClient('http://x', fetchMock);
  const s = await client.renameSession('tok', 's1', 'New name');
  expect(s.name).toBe('New name');
  expect(fetchMock).toHaveBeenCalledWith(
    'http://x/sessions/s1',
    expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ name: 'New name' }) }),
  );
});

test('search builds /search with every provided filter and parses hits', async () => {
  const fetchMock = jest.fn().mockResolvedValue(ok([
    { id: 't1', title: 'GitHub', url: 'https://github.com', sessionId: 's1', sessionName: 'Work' },
  ]));
  const client = createApiClient('http://localhost:3000', fetchMock);
  const r = await client.search('tok', { q: 'git', sessionId: 's1', since: '2026-10-01T00:00:00.000Z', until: '2026-10-08T00:00:00.000Z' });
  expect(fetchMock).toHaveBeenCalledWith(
    'http://localhost:3000/search?q=git&sessionId=s1&since=2026-10-01T00%3A00%3A00.000Z&until=2026-10-08T00%3A00%3A00.000Z',
    expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer tok' }) }),
  );
  expect(r).toEqual([{ id: 't1', title: 'GitHub', url: 'https://github.com', sessionId: 's1', sessionName: 'Work' }]);
});

test('search omits absent filters entirely - undefined stays absent, not "undefined"', async () => {
  const fetchMock = jest.fn().mockResolvedValue(ok([]));
  const client = createApiClient('http://localhost:3000', fetchMock);
  await client.search('tok', { q: 'git' });
  expect(fetchMock).toHaveBeenCalledWith(
    'http://localhost:3000/search?q=git',
    expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer tok' }) }),
  );
});

describe('apiClient operations', () => {
  it('getOperations calls GET /operations?limit=10', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => [] });
    const client = createApiClient('http://api', fetchMock as any);
    await client.getOperations('tok', 10);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://api/operations?limit=10',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer tok' }) }),
    );
  });

  it('getOperations omits limit when undefined', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => [] });
    const client = createApiClient('http://api', fetchMock as any);
    await client.getOperations('tok');
    expect(fetchMock).toHaveBeenCalledWith('http://api/operations', expect.anything());
  });

  it('undoOperation POSTs /operations/:id/undo', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, undoneOperationId: 'op1', undoOperationId: 'op2', kind: 'tab-delete' }),
    });
    const client = createApiClient('http://api', fetchMock as any);
    const res = await client.undoOperation('tok', 'op1');
    expect(fetchMock).toHaveBeenCalledWith(
      'http://api/operations/op1/undo',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(res.ok).toBe(true);
  });
});

test('reorderGroup PATCHes the order and reads no body', async () => {
  const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 204, json: async () => null });
  const client = createApiClient('http://x', fetchMock as any);
  await client.reorderGroup('tok', 'g1', ['b', 'a']);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('http://x/groups/g1/order');
  expect(init.method).toBe('PATCH');
  expect(JSON.parse(init.body)).toEqual({ tabIds: ['b', 'a'] });
});

test('moveTab sends the position only when it is given', async () => {
  const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ id: 't1' }) });
  const client = createApiClient('http://x', fetchMock as any);
  await client.moveTab('tok', 't1', 'g2', 3);
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ groupId: 'g2', position: 3 });
  fetchMock.mockClear();
  await client.moveTab('tok', 't1', 'g2');
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ groupId: 'g2' });
});
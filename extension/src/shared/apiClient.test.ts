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
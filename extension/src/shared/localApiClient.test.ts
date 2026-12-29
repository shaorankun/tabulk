import '../test/mockStorage';
import { createLocalApiClient, LOCAL_DB_KEY } from './localApiClient';

describe('localApiClient', () => {
  const client = createLocalApiClient();

  beforeEach(async () => {
    await chrome.storage.local.clear();
    await chrome.storage.sync.clear();
    await chrome.storage.session.clear();
  });

  it('supports session, group, tab CRUD and syncMerge deduplication', async () => {
    const { id: sid } = await client.createSession('local', 'Work');
    const merge1 = await client.syncMerge('local', sid, [
      { title: 'MDN Docs', url: 'https://developer.mozilla.org', groupTitle: 'Docs' },
      { title: 'GitHub', url: 'https://github.com', groupTitle: 'Code' },
    ]);
    expect(merge1).toEqual({ added: 2, duplicates: 0, total: 2 });

    const merge2 = await client.syncMerge('local', sid, [
      { title: 'MDN Reference', url: 'https://developer.mozilla.org', groupTitle: 'Docs' },
      { title: 'Invalid', url: 'javascript:alert(1)', groupTitle: 'Docs' },
    ]);
    expect(merge2).toEqual({ added: 0, duplicates: 1, total: 2 });

    const session = await client.getSession('local', sid);
    expect(session.groups).toHaveLength(2);
    const docs = session.groups.find((g) => g.name === 'Docs')!;
    expect(docs.tabs[0].title).toBe('MDN Reference');

    await client.renameSession('local', sid, 'Work Renamed');
    const list = await client.getSessions('local');
    expect(list[0]).toMatchObject({ id: sid, name: 'Work Renamed', groupCount: 2, tabCount: 2 });
  });

  it('splits groups by keyword and undoes split and delete operations', async () => {
    const { id: sid } = await client.createSession('local', 'Split Me');
    const { id: gid } = await client.createGroup('local', sid, 'All');
    await client.createTab('local', gid, 'React hooks intro', 'https://react.dev/hooks');
    await client.createTab('local', gid, 'React router guide', 'https://react.dev/router');
    await client.createTab('local', gid, 'Prisma ORM', 'https://prisma.io');

    const split = await client.splitGroup('local', sid, gid);
    expect(split.mode).toBe('keyword');
    expect(split.groupsCreated).toBe(1);
    expect(split.session.groups).toHaveLength(2);

    const [splitOp] = await client.getOperations('local', 5);
    expect(splitOp.kind).toBe('split');
    const undone = await client.undoOperation('local', splitOp.id);
    expect(undone).toEqual({ ok: true, kind: 'split' });
    const afterUndo = await client.getSession('local', sid);
    expect(afterUndo.groups).toHaveLength(1);
    expect(afterUndo.groups[0].tabs).toHaveLength(3);

    const tabId = afterUndo.groups[0].tabs[0].id;
    await client.deleteTab('local', tabId);
    expect((await client.getSession('local', sid)).groups[0].tabs).toHaveLength(2);
    const [delOp] = await client.getOperations('local', 1);
    expect(delOp.kind).toBe('tab-delete');
    await client.undoOperation('local', delOp.id);
    expect((await client.getSession('local', sid)).groups[0].tabs).toHaveLength(3);

    await client.deleteSession('local', sid);
    expect(await client.getSessions('local')).toHaveLength(0);
    const [sesOp] = await client.getOperations('local', 1);
    await client.undoOperation('local', sesOp.id);
    expect(await client.getSessions('local')).toHaveLength(1);
  });

  it('searches across sessions with time filters', async () => {
    const { id: s1 } = await client.createSession('local', 'S1');
    const { id: s2 } = await client.createSession('local', 'S2');
    const oldIso = new Date(Date.now() - 10 * 86_400_000).toISOString();
    const freshIso = new Date().toISOString();

    await client.syncMerge('local', s1, [
      { title: 'Old React Note', url: 'https://old.example.com', lastAccessedAt: oldIso },
    ]);
    await client.syncMerge('local', s2, [
      { title: 'Fresh React Note', url: 'https://fresh.example.com', lastAccessedAt: freshIso },
    ]);

    const allHits = await client.search('local', { q: 'react' });
    expect(allHits).toHaveLength(2);
    expect(allHits[0].title).toBe('Fresh React Note');

    const recentHits = await client.search('local', {
      q: 'react',
      since: new Date(Date.now() - 86_400_000).toISOString(),
    });
    expect(recentHits.map((h) => h.sessionId)).toEqual([s2]);
  });

  it('exports and imports session JSON with URL sanitization', async () => {
    const { id: sid } = await client.createSession('local', 'Portable');
    const { id: gid } = await client.createGroup('local', sid, 'Refs');
    await client.createTab('local', gid, 'Example', 'https://example.com');

    const exported = await client.exportSession('local', sid);
    const payload = JSON.parse(JSON.stringify(exported)) as {
      version: number;
      session: { name: string; groups: { name: string; tabs: { title: string; url: string }[] }[] };
    };
    payload.session.groups[0].tabs.push({ title: 'Bad', url: 'javascript:alert(1)' });

    const imported = await client.importSession('local', JSON.stringify(payload));
    expect(imported.tabCount).toBe(1);
    expect(imported.groupCount).toBe(1);
  });

  it('tracks idempotent RAM savings and reverses on reopen', async () => {
    const now = Date.now();
    const res1 = await client.postSavings('local', [
      { id: 'e1', kind: 'close', url: 'https://a.com', domain: 'a.com', mb: 120, occurredAt: now - 5000 },
      { id: 'e1', kind: 'close', url: 'https://a.com', domain: 'a.com', mb: 120, occurredAt: now - 5000 },
    ]);
    expect(res1).toEqual({ accepted: 1, duplicates: 1, reversed: 0 });

    const summary1 = await client.getSavingsSummary('local', 7, 0);
    expect(summary1.totalMb).toBe(120);
    expect(summary1.topDomains[0]).toEqual({ domain: 'a.com', savedMb: 120, tabs: 1 });

    const res2 = await client.postSavings('local', [
      { id: 'e2', kind: 'reopen', url: 'https://a.com', domain: 'a.com', mb: 0, occurredAt: now },
    ]);
    expect(res2).toEqual({ accepted: 1, duplicates: 0, reversed: 1 });

    const summary2 = await client.getSavingsSummary('local', 7, 0);
    expect(summary2.totalMb).toBe(0);
    expect(summary2.daily[summary2.daily.length - 1].reversed).toBe(1);

    const stored = await chrome.storage.local.get(LOCAL_DB_KEY);
    expect(stored[LOCAL_DB_KEY]).toBeDefined();
  });
});

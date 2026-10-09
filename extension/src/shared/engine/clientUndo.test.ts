import { applyClientAction, applyClientUndo, type ChromeUndoAdapter } from './clientUndo';

function fake(): jest.Mocked<ChromeUndoAdapter> {
  return {
    remove: jest.fn().mockResolvedValue(undefined),
    create: jest.fn().mockResolvedValue(12),
    ungroup: jest.fn().mockResolvedValue(undefined),
    group: jest.fn().mockResolvedValue(undefined),
  };
}

const entry = (over: Partial<Parameters<typeof applyClientAction>[1]>) => ({
  id: 'e1', kind: 'restore' as const, tabIds: [1, 2], tabs: [], createdAt: 0, ...over,
});

test('restore removes exactly the created tab ids', async () => {
  const a = fake();
  await applyClientUndo(a, { kind: 'restore', tabIds: [1, 2], tabs: [], createdAt: 0 });
  expect(a.remove).toHaveBeenCalledWith([1, 2]);
  expect(a.create).not.toHaveBeenCalled();
  expect(a.ungroup).not.toHaveBeenCalled();
});

test('stale-archive ungroups the archived ids', async () => {
  const a = fake();
  await applyClientUndo(a, { kind: 'stale-archive', tabIds: [7], tabs: [], createdAt: 0 });
  expect(a.ungroup).toHaveBeenCalledWith([7]);
  expect(a.remove).not.toHaveBeenCalled();
});

test('close-to-save reopens each recorded tab in its window', async () => {
  const a = fake();
  await applyClientUndo(a, {
    kind: 'close-to-save',
    tabIds: [],
    tabs: [
      { url: 'https://a.com', windowId: 3 },
      { url: 'https://b.com', windowId: 3 },
    ],
    createdAt: 0,
  });
  expect(a.create).toHaveBeenNthCalledWith(1, { windowId: 3, url: 'https://a.com' });
  expect(a.create).toHaveBeenNthCalledWith(2, { windowId: 3, url: 'https://b.com' });
});

test('dedupe-close reopens each recorded tab', async () => {
  const a = fake();
  await applyClientUndo(a, {
    kind: 'dedupe-close',
    tabIds: [],
    tabs: [{ url: 'https://x.com', windowId: 1 }],
    createdAt: 0,
  });
  expect(a.create).toHaveBeenCalledWith({ windowId: 1, url: 'https://x.com' });
});

test('an empty record is a no-op', async () => {
  const a = fake();
  await applyClientUndo(a, { kind: 'restore', tabIds: [], tabs: [], createdAt: 0 });
  await applyClientUndo(a, { kind: 'stale-archive', tabIds: [], tabs: [], createdAt: 0 });
  await applyClientUndo(a, { kind: 'close-to-save', tabIds: [], tabs: [], createdAt: 0 });
  expect(a.remove).not.toHaveBeenCalled();
  expect(a.create).not.toHaveBeenCalled();
  expect(a.ungroup).not.toHaveBeenCalled();
});

test('a throwing adapter rejects (Review Focus 3, 5)', async () => {
  const a = fake();
  a.create.mockRejectedValueOnce(new Error('window gone'));
  await expect(
    applyClientUndo(a, { kind: 'close-to-save', tabIds: [], tabs: [{ url: 'https://x.com', windowId: 9 }], createdAt: 0 }),
  ).rejects.toThrow('window gone');
});

test('restore redo reopens every recorded tab and returns the new ids', async () => {
  const a = fake();
  const { createdIds } = await applyClientAction(
    a,
    entry({ kind: 'restore', tabIds: [1], tabs: [{ url: 'https://a.com', windowId: 3 }] }),
    'redo',
  );
  expect(a.create).toHaveBeenCalledWith({ windowId: 3, url: 'https://a.com' });
  expect(createdIds).toEqual([12]);
  expect(a.remove).not.toHaveBeenCalled();
});

test('restore undo closes the stored ids', async () => {
  const a = fake();
  await applyClientAction(a, entry({ kind: 'restore', tabIds: [1, 2] }), 'undo');
  expect(a.remove).toHaveBeenCalledWith([1, 2]);
  expect(a.create).not.toHaveBeenCalled();
});

test('stale-archive redo groups the ids per window', async () => {
  const a = fake();
  await applyClientAction(
    a,
    entry({
      kind: 'stale-archive',
      tabIds: [1, 2, 3],
      tabs: [
        { url: 'https://a.com', windowId: 3 },
        { url: 'https://b.com', windowId: 3 },
        { url: 'https://c.com', windowId: 7 },
      ],
    }),
    'redo',
  );
  expect(a.group).toHaveBeenCalledWith([1, 2], 3);
  expect(a.group).toHaveBeenCalledWith([3], 7);
  expect(a.ungroup).not.toHaveBeenCalled();
});

test('stale-archive undo ungroups the stored ids', async () => {
  const a = fake();
  await applyClientAction(a, entry({ kind: 'stale-archive', tabIds: [7] }), 'undo');
  expect(a.ungroup).toHaveBeenCalledWith([7]);
  expect(a.group).not.toHaveBeenCalled();
});

test('close-to-save redo closes the stored ids; undo reopens them', async () => {
  const a = fake();
  const e = entry({
    kind: 'close-to-save',
    tabIds: [5, 6],
    tabs: [{ url: 'https://a.com', windowId: 3 }],
  });
  await applyClientAction(a, e, 'redo');
  expect(a.remove).toHaveBeenCalledWith([5, 6]);
  await applyClientAction(a, e, 'undo');
  expect(a.create).toHaveBeenCalledWith({ windowId: 3, url: 'https://a.com' });
});

test('a throwing adapter rejects', async () => {
  const a = fake();
  a.create.mockRejectedValueOnce(new Error('window gone'));
  await expect(
    applyClientAction(a, entry({ kind: 'dedupe-close', tabs: [{ url: 'https://x.com', windowId: 9 }] }), 'undo'),
  ).rejects.toThrow('window gone');
});

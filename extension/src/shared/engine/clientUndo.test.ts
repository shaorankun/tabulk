import { applyClientUndo, type ChromeUndoAdapter } from './clientUndo';

function fake(): jest.Mocked<ChromeUndoAdapter> {
  return {
    remove: jest.fn().mockResolvedValue(undefined),
    create: jest.fn().mockResolvedValue(undefined),
    ungroup: jest.fn().mockResolvedValue(undefined),
  };
}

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

import { describeOperation, kindKey } from './history';
import type { OperationRecord } from './types';
import { translate } from './i18n/translate';

const t = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) =>
  translate('en', key, params);

const tabDelete: OperationRecord = {
  id: 'op1', kind: 'tab-delete', payload: { title: 'Example' }, undone: false, undoneAt: null, createdAt: '',
};
const split: OperationRecord = {
  id: 'op2', kind: 'split', payload: { createdGroups: [{ id: 'g1', name: 'A' }, { id: 'g2', name: 'B' }] },
  undone: false, undoneAt: null, createdAt: '',
};
const undo: OperationRecord = {
  id: 'op3', kind: 'undo', payload: { targetKind: 'split' }, undone: false, undoneAt: null, createdAt: '',
};

describe('history helpers', () => {
  it('maps kinds to catalog keys', () => {
    expect(kindKey('tab-delete')).toBe('history.kind.tabDelete');
    expect(kindKey('split')).toBe('history.kind.split');
    expect(kindKey('undo')).toBe('history.kind.undo');
  });
  it('describes a tab-delete by its title', () => {
    expect(describeOperation(tabDelete, t)).toBe('Example');
  });
  it('describes a split by the created-group count', () => {
    expect(describeOperation(split, t)).toContain('2');
  });
  it('describes an undo by its target kind', () => {
    expect(describeOperation(undo, t)).toBe('Undo of Split');
  });
  it('falls back to the kind label when a tab-delete payload has no title', () => {
    const noTitle: OperationRecord = { ...tabDelete, payload: {} };
    expect(describeOperation(noTitle, t)).toBe(translate('en', 'history.kind.tabDelete'));
  });
});

const groupDelete: OperationRecord = {
  id: 'op4', kind: 'group-delete', payload: { groupName: 'Backend' }, undone: false, undoneAt: null, createdAt: '',
};
const sessionDelete: OperationRecord = {
  id: 'op5', kind: 'session-delete', payload: { sessionName: 'Work' }, undone: false, undoneAt: null, createdAt: '',
};

describe('operation labels for group and session deletes', () => {
  it('describes a forward group-delete by its group name', () => {
    expect(describeOperation(groupDelete, t)).toBe('Backend');
  });
  it('falls back to the kind label when a group-delete payload has no name', () => {
    expect(describeOperation({ ...groupDelete, payload: {} }, t)).toBe(translate('en', 'history.kind.groupDelete'));
  });
  it('describes a forward session-delete by its session name', () => {
    expect(describeOperation(sessionDelete, t)).toBe('Work');
  });
  it('falls back to the kind label when a session-delete payload has no name', () => {
    expect(describeOperation({ ...sessionDelete, payload: {} }, t)).toBe(translate('en', 'history.kind.sessionDelete'));
  });
  it('describes an undo of a group-delete with the group-delete label, not the split label', () => {
    const tv = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate('vi', key, params);
    const undoGroupDelete: OperationRecord = { ...undo, payload: { targetKind: 'group-delete' } };
    expect(describeOperation(undoGroupDelete, tv)).toBe(
      translate('vi', 'history.undoDesc', { kind: translate('vi', 'history.kind.groupDelete') }),
    );
    expect(describeOperation(undoGroupDelete, tv)).not.toBe(
      translate('vi', 'history.undoDesc', { kind: translate('vi', 'history.kind.split') }),
    );
  });
  it('falls back to the split label when an undo payload has an unknown targetKind', () => {
    const bogus: OperationRecord = { ...undo, payload: { targetKind: 'bogus' } };
    const expected = translate('en', 'history.undoDesc', { kind: translate('en', 'history.kind.split') });
    expect(describeOperation(bogus, t)).toBe(expected);
    // A missing/garbage kind must never reach `t(undefined)`.
    expect(describeOperation(bogus, t)).not.toContain('undefined');
  });
});

describe('kindKey for client kinds', () => {
  it('maps the four client kinds to their catalog keys', () => {
    expect(kindKey('restore')).toBe('history.kind.restore');
    expect(kindKey('close-to-save')).toBe('history.kind.closeToSave');
    expect(kindKey('dedupe-close')).toBe('history.kind.dedupeClose');
    expect(kindKey('stale-archive')).toBe('history.kind.staleArchive');
  });
  it('every client kind resolves to a non-empty label in both locales', () => {
    for (const kind of [
      'restore',
      'close-to-save',
      'dedupe-close',
      'stale-archive',
    ] as const) {
      expect(translate('en', kindKey(kind))).not.toBe('');
      expect(translate('vi', kindKey(kind))).not.toBe('');
    }
  });
});

it('labels a group delete', () => {
  expect(kindKey('group-delete')).toBe('history.kind.groupDelete');
});
it('labels a session delete', () => {
  expect(kindKey('session-delete')).toBe('history.kind.sessionDelete');
});

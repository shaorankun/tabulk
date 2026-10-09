import type { OperationRecord } from './types';

describe('OperationRecord shape', () => {
  it('accepts a forward row', () => {
    const rec: OperationRecord = {
      id: 'op1',
      kind: 'tab-delete',
      payload: { tabId: 't1' },
      undone: false,
      undoneAt: null,
      createdAt: '2026-10-08T00:00:00.000Z',
    };
    expect(rec.kind).toBe('tab-delete');
  });

  it('rejects an unknown kind at compile time', () => {
    // If OperationRecord['kind'] were widened (e.g. to string), the directive below becomes
    // unused and ts-jest reports TS2578, so a loosened type fails the build as well as this test.
    // @ts-expect-error 'nope' is not a member of the kind union.
    const kind: OperationRecord['kind'] = 'nope';
    expect(kind).toBe('nope');
  });
});

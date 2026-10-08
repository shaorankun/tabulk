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
});

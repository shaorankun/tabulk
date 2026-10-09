import type { MessageKey } from './i18n/messages';
import type { Params } from './i18n/translate';
import type { OperationRecord } from './types';

export type Translator = (key: MessageKey, params?: Params) => string;

/** The catalog key for an operation kind's label. */
export function kindKey(kind: OperationRecord['kind']): MessageKey {
  return (kind === 'tab-delete' ? 'history.kind.tabDelete' : `history.kind.${kind}`) as MessageKey;
}

/** A one-line description of what the operation did. */
export function describeOperation(op: OperationRecord, t: Translator): string {
  if (op.kind === 'tab-delete') {
    const p = op.payload as { title?: string };
    return p.title ?? t('history.kind.tabDelete');
  }
  if (op.kind === 'split') {
    const p = op.payload as { createdGroups?: unknown[] };
    return t('history.splitDesc', { count: p.createdGroups?.length ?? 0 });
  }
  const p = op.payload as { targetKind?: 'tab-delete' | 'split' };
  const target = p.targetKind === 'tab-delete' ? t('history.kind.tabDelete') : t('history.kind.split');
  return t('history.undoDesc', { kind: target });
}

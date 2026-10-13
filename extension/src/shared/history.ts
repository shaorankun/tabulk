import type { MessageKey } from './i18n/messages';
import type { Params } from './i18n/translate';
import type { ClientActionKind, OperationRecord } from './types';

export type Translator = (key: MessageKey, params?: Params) => string;

/** The catalog key for an operation or client-action kind's label. */
export function kindKey(kind: OperationRecord['kind'] | ClientActionKind): MessageKey {
  switch (kind) {
    case 'tab-delete':
      return 'history.kind.tabDelete';
    case 'group-delete':
      return 'history.kind.groupDelete';
    case 'session-delete':
      return 'history.kind.sessionDelete';
    case 'split':
      return 'history.kind.split';
    case 'undo':
      return 'history.kind.undo';
    case 'restore':
      return 'history.kind.restore';
    case 'close-to-save':
      return 'history.kind.closeToSave';
    case 'dedupe-close':
      return 'history.kind.dedupeClose';
    case 'stale-archive':
      return 'history.kind.staleArchive';
    default:
      return `history.kind.${kind}` as MessageKey;
  }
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
  if (op.kind === 'group-delete') {
    const p = op.payload as { groupName?: string };
    return p.groupName ? p.groupName : t('history.kind.groupDelete');
  }
  if (op.kind === 'session-delete') {
    const p = op.payload as { sessionName?: string };
    return p.sessionName ? p.sessionName : t('history.kind.sessionDelete');
  }
  const kindLabel: Record<'tab-delete' | 'split' | 'group-delete' | 'session-delete', MessageKey> = {
    'tab-delete': 'history.kind.tabDelete',
    split: 'history.kind.split',
    'group-delete': 'history.kind.groupDelete',
    'session-delete': 'history.kind.sessionDelete',
  };
  const p = op.payload as { targetKind?: keyof typeof kindLabel };
  return t('history.undoDesc', { kind: t(kindLabel[p.targetKind ?? 'split']) });
}

import { useState } from 'react';
import { Modal } from './Modal';
import { useI18n } from '../shared/i18n/I18nProvider';
import type { LoadPreview } from '../shared/protocol';

export type StrayChoice = 'new' | 'merge' | 'discard';

interface LoadDialogProps {
  preview: LoadPreview;
  onConfirm: (strays: StrayChoice) => void;
  onCancel: () => void;
  onShowWindow: () => void;
}

const STRAY_LABEL = {
  new: 'load.straysNew',
  merge: 'load.straysMerge',
  discard: 'load.straysDiscard',
} as const;

export function LoadDialog({ preview, onConfirm, onCancel, onShowWindow }: LoadDialogProps) {
  const [strays, setStrays] = useState<StrayChoice>(preview.targetEmpty ? 'merge' : 'new');
  const { t } = useI18n();
  const elsewhere = preview.loadedInWindowId !== undefined;
  const nothing = preview.close === 0 && preview.open === 0 && preview.strays === 0;

  return (
    <Modal title={t('load.title')} onClose={onCancel}>
      <div className="load-dialog">
        <p>{t('load.body', { name: preview.targetName })}</p>
        {elsewhere ? (
          <>
            <p className="load-note">{t('load.loadedElsewhere')}</p>
            <div className="dialog-actions">
              <button type="button" onClick={onCancel}>{t('common.cancel')}</button>
              <button type="button" className="primary" onClick={onShowWindow}>
                {t('load.showWindow')}
              </button>
            </div>
          </>
        ) : nothing ? (
          <>
            <p className="load-note">{t('load.nothing')}</p>
            <div className="dialog-actions">
              <button type="button" onClick={onCancel}>{t('common.cancel')}</button>
              {/* W3: an empty session in an empty window still binds - the dialog must offer it,
                  or the window is never a workspace for that session and its hits cannot reveal. */}
              <button type="button" className="primary" onClick={() => onConfirm('discard')}>
                {t('load.confirm')}
              </button>
            </div>
          </>
        ) : (
          <>
            <ul className="load-counts">
              {preview.close > 0 && <li>{t('load.countClose', { count: preview.close })}</li>}
              {preview.open > 0 && <li>{t('load.countOpen', { count: preview.open })}</li>}
              {preview.strays > 0 && <li>{t('load.countStrays', { count: preview.strays })}</li>}
            </ul>
            {preview.strays > 0 && (
              <fieldset className="load-strays">
                <legend>{t('load.countStrays', { count: preview.strays })}</legend>
                {(['new', 'merge', 'discard'] as const).map((value) => (
                  <label key={value}>
                    <input
                      type="radio"
                      name="strays"
                      checked={strays === value}
                      onChange={() => setStrays(value)}
                    />
                    {t(STRAY_LABEL[value])}
                  </label>
                ))}
              </fieldset>
            )}
            <div className="dialog-actions">
              <button type="button" onClick={onCancel}>{t('common.cancel')}</button>
              <button type="button" className="primary" onClick={() => onConfirm(strays)}>
                {t('load.confirm')}
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

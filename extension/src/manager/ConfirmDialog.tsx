import { useI18n } from '../shared/i18n/I18nProvider';
import { Modal } from './Modal';

export interface ConfirmSpec {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
}

export function ConfirmDialog({ spec, onCancel }: { spec: ConfirmSpec; onCancel: () => void }) {
  const { t } = useI18n();

  return (
    <Modal title={spec.title} onClose={onCancel} size="narrow">
      <p className="dialog-message">{spec.message}</p>
      <div className="dialog-actions">
        <button type="button" className="ghost" onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className={spec.danger === false ? 'primary' : 'danger'}
          onClick={() => {
            spec.onConfirm();
            onCancel();
          }}
        >
          {spec.confirmLabel ?? t('common.delete')}
        </button>
      </div>
    </Modal>
  );
}

import { useEffect } from 'react';

export interface ConfirmSpec {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
}

export function ConfirmDialog({ spec, onCancel }: { spec: ConfirmSpec; onCancel: () => void }) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onCancel]);

  return (
    <div className="dialog-overlay" onClick={onCancel}>
      <div role="dialog" aria-modal="true" aria-label={spec.title} className="dialog" onClick={(e) => e.stopPropagation()}>
        <h2 className="dialog-title">{spec.title}</h2>
        <p className="dialog-message">{spec.message}</p>
        <div className="dialog-actions">
          <button type="button" className="ghost" onClick={onCancel}>
            Hủy
          </button>
          <button
            type="button"
            className={spec.danger === false ? 'primary' : 'danger'}
            onClick={() => {
              spec.onConfirm();
              onCancel();
            }}
          >
            {spec.confirmLabel ?? 'Xóa'}
          </button>
        </div>
      </div>
    </div>
  );
}
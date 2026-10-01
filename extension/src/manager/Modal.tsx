import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useI18n } from '../shared/i18n/I18nProvider';

export interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Defaults to the roomy panel; a one-line confirmation asks for `narrow`. */
  size?: 'narrow';
}

/**
 * The one overlay primitive in the manager: a centred dialog with a dimmed backdrop.
 *
 * ConfirmDialog, Settings and Help all had (or would have had) their own copy of the same
 * four pieces of behaviour - backdrop click, Escape, `role="dialog"` and stopping a click
 * inside the panel from closing it. Keeping them in one place is why this exists: three
 * copies drift, and the last copy is where the accessibility bug hides.
 *
 * No portal. Every ancestor of the manager root is a plain flex container with no
 * transform or filter, so `position: fixed` escapes to the viewport on its own; a portal
 * would add a DOM round trip to buy nothing.
 */
export function Modal({ title, onClose, children, size }: ModalProps) {
  const { t } = useI18n();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    // Remember the trigger so focus can go back where the user left it. Without the
    // restore, closing the panel dumps focus on <body> and a keyboard user loses their
    // place in the topbar.
    const previous = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    panel?.focus();
    return () => {
      // Only if the focus is still ours. A child that moved focus elsewhere on purpose - the
      // command palette handing it to the topbar search field - would otherwise have it taken
      // straight back on unmount, which is a bug in the primitive, not in the child.
      if (!panel || panel.contains(document.activeElement) || document.activeElement === document.body) {
        previous?.focus?.();
      }
    };
  }, []);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={size === 'narrow' ? 'modal modal--narrow' : 'modal'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id={titleId} className="modal-title">
            {title}
          </h2>
          <button type="button" className="icon-btn" aria-label={t('common.close')} onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
              <path d="M56 56l144 144M200 56L56 200" />
            </svg>
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

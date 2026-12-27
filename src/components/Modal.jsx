import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useDragDismiss } from '../hooks/useDragDismiss.js';

const SIZES = {
  sm: 'max-w-md',
  md: 'max-w-xl',
  lg: 'max-w-3xl',
  xl: 'max-w-5xl',
};

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Fenêtre modale accessible : portail, verrouillage du défilement,
 * fermeture Échap / clic sur l'arrière-plan, piège de focus.
 */
export function Modal({ title, kicker, onClose, children, footer, size = 'md', busy = false }) {
  const dialogRef = useRef(null);
  const backdropRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const busyRef = useRef(busy);
  onCloseRef.current = onClose;
  busyRef.current = busy;

  const drag = useDragDismiss({
    axis: 'y',
    media: '(max-width: 639px)',
    targetRef: dialogRef,
    backdropRef,
    threshold: 96,
    disabled: busy,
    onDismiss: () => onCloseRef.current?.(),
  });

  useEffect(() => {
    const previousActive = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const dialog = dialogRef.current;
    const autofocus = dialog?.querySelector('[data-autofocus]');
    const firstFocusable = dialog?.querySelector(FOCUSABLE_SELECTOR);
    (autofocus || firstFocusable || dialog)?.focus?.();

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (busyRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current?.();
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const focusables = Array.from(dialog.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
        (element) => element.offsetParent !== null,
      );
      if (focusables.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      document.body.style.overflow = previousOverflow;
      if (previousActive instanceof HTMLElement && document.contains(previousActive)) {
        previousActive.focus?.();
      }
    };
  }, []);

  return createPortal(
    <div
      ref={backdropRef}
      className="anim-fade fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[2px] sm:items-start sm:overflow-y-auto sm:p-4 sm:pt-[6vh]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose?.();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`modal-sheet relative flex max-h-[92dvh] w-full ${SIZES[size] ?? SIZES.md} flex-col overflow-hidden rounded-t-2xl border border-line-strong bg-panel shadow-2xl outline-none sm:max-h-[calc(100dvh-3rem)] sm:rounded-xl`}
      >
        <div
          className="drag-surface mx-auto flex w-full shrink-0 justify-center pt-2 pb-1 sm:hidden"
          onPointerDown={drag.handlers.onPointerDown}
          aria-hidden="true"
        >
          <span className="h-1 w-10 rounded-full bg-line-strong" />
        </div>
        <header
          className="drag-surface flex shrink-0 items-start justify-between gap-4 border-b border-line px-4 py-3.5 sm:px-5 sm:py-4"
          onPointerDown={drag.handlers.onPointerDown}
        >
          <div className="min-w-0">
            {kicker ? <p className="kicker">{kicker}</p> : null}
            <h2 className="mt-1 truncate font-display text-2xl leading-tight font-medium text-fg">{title}</h2>
          </div>
          <button
            type="button"
            onClick={() => !busy && onClose?.()}
            disabled={busy}
            className="btn btn-ghost btn-icon btn-sm -mt-0.5 -mr-1.5 shrink-0"
            aria-label="Fermer la fenêtre"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">{children}</div>
        {footer ? (
          <footer className="safe-bottom flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line bg-canvas/60 px-4 pt-3 sm:px-5 sm:pb-3">
            {footer}
          </footer>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

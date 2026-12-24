import { useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { Modal } from './Modal.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

/** Confirmation d'action destructrice ; gère l'attente et les erreurs. */
export function ConfirmDialog() {
  const ui = useUi();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const confirm = ui.confirm;

  if (!confirm) return null;

  const {
    title = 'Confirmer la suppression',
    message = 'Cette action est irréversible.',
    details = null,
    confirmLabel = 'Supprimer',
    cancelLabel = 'Annuler',
    danger = true,
    onConfirm,
  } = confirm;

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm?.();
      ui.closeConfirm();
    } catch (error) {
      toast.error('Action impossible', error?.message || 'Une erreur est survenue.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={title}
      kicker="Confirmation"
      onClose={ui.closeConfirm}
      busy={busy}
      size="sm"
      footer={
        <>
          <button type="button" className="btn" onClick={ui.closeConfirm} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={danger ? 'btn btn-danger' : 'btn btn-primary'}
            onClick={handleConfirm}
            disabled={busy}
            data-autofocus
          >
            {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="flex items-start gap-3">
        <div
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
            danger ? 'border-danger/40 bg-danger/10 text-danger' : 'border-accent/40 bg-accent/10 text-accent'
          }`}
        >
          <AlertTriangle size={16} aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-dense leading-relaxed text-fg">{message}</p>
          {details ? <p className="text-xs leading-relaxed text-muted">{details}</p> : null}
        </div>
      </div>
    </Modal>
  );
}

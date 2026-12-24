import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from './Modal.jsx';
import { api } from '../lib/api.js';
import { useRouter } from '../lib/router.jsx';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useUi } from '../context/UiContext.jsx';

const MAX_NAME = 120;

/** Création ou renommage d'une matière. */
export function SubjectModal({ mode, subject }) {
  const ui = useUi();
  const toast = useToast();
  const { refresh } = useLibrary();
  const { navigate } = useRouter();
  const [name, setName] = useState(subject?.name ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const isEdit = mode === 'edit' && Boolean(subject);

  const trimmed = name.trim();

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (!trimmed) {
      setError('Le nom de la matière est obligatoire.');
      return;
    }
    if (trimmed.length > MAX_NAME) {
      setError(`Le nom ne doit pas dépasser ${MAX_NAME} caractères.`);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const saved = isEdit
        ? await api.updateSubject(subject.id, { name: trimmed })
        : await api.createSubject({ name: trimmed });
      try {
        await refresh({ silent: true });
      } catch {
        // Le rafraîchissement sera retenté plus tard ; la matière est bien enregistrée.
      }
      toast.success(isEdit ? 'Matière renommée' : 'Matière créée', saved.name);
      ui.closeModal();
      if (!isEdit) navigate(`/subjects/${saved.id}`);
    } catch (err) {
      setError(err?.message || 'Enregistrement impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={isEdit ? 'Renommer la matière' : 'Nouvelle matière'}
      kicker={isEdit ? 'Matière' : 'Bibliothèque'}
      onClose={ui.closeModal}
      busy={busy}
      size="sm"
      footer={
        <>
          <button type="button" className="btn" onClick={ui.closeModal} disabled={busy}>
            Annuler
          </button>
          <button type="submit" form="subject-form" className="btn btn-primary" disabled={busy}>
            {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
            {isEdit ? 'Enregistrer' : 'Créer la matière'}
          </button>
        </>
      }
    >
      <form id="subject-form" onSubmit={handleSubmit} noValidate>
        <label className="label" htmlFor="subject-name">
          Nom de la matière
        </label>
        <input
          id="subject-name"
          data-autofocus
          className="field"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (error) setError('');
          }}
          maxLength={MAX_NAME}
          placeholder="Ex. Mathématiques"
          autoComplete="off"
          disabled={busy}
        />
        <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-dim">
          <span>Les doublons sont refusés, sans tenir compte des majuscules.</span>
          <span className="shrink-0 tabular-nums">
            {name.length}/{MAX_NAME}
          </span>
        </div>
        {error ? (
          <p role="alert" className="mt-3 border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

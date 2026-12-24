import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from './Modal.jsx';
import { api } from '../lib/api.js';
import { useRouter } from '../lib/router.jsx';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useUi } from '../context/UiContext.jsx';

const MAX_TITLE = 160;

/** Création d'un chapitre, renommage ou déplacement vers une autre matière. */
export function ChapterModal({ mode, subjectId, chapter }) {
  const ui = useUi();
  const toast = useToast();
  const { subjects, refresh } = useLibrary();
  const { navigate } = useRouter();
  const isEdit = mode === 'edit' && Boolean(chapter);
  const initialSubjectId = chapter?.subjectId ?? subjectId ?? subjects[0]?.id ?? '';
  const [title, setTitle] = useState(chapter?.title ?? '');
  const [selectedSubjectId, setSelectedSubjectId] = useState(String(initialSubjectId));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const trimmed = title.trim();

  if (subjects.length === 0) {
    return (
      <Modal
        title="Nouveau chapitre"
        kicker="Chapitre"
        onClose={ui.closeModal}
        size="sm"
        footer={
          <button type="button" className="btn" onClick={ui.closeModal}>
            Fermer
          </button>
        }
      >
        <p className="text-sm leading-relaxed text-muted">
          Créez d’abord une matière pour pouvoir y ajouter un chapitre.
        </p>
        <button
          type="button"
          className="btn btn-primary mt-4"
          onClick={() => {
            ui.closeModal();
            ui.openSubjectModal();
          }}
        >
          Créer une matière
        </button>
      </Modal>
    );
  }

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (!trimmed) {
      setError('Le titre du chapitre est obligatoire.');
      return;
    }
    if (trimmed.length > MAX_TITLE) {
      setError(`Le titre ne doit pas dépasser ${MAX_TITLE} caractères.`);
      return;
    }
    const targetSubjectId = Number(selectedSubjectId);
    if (!Number.isInteger(targetSubjectId) || targetSubjectId <= 0) {
      setError('Choisissez la matière du chapitre.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const saved = isEdit
        ? await api.updateChapter(chapter.id, { title: trimmed, subjectId: targetSubjectId })
        : await api.createChapter({ subjectId: targetSubjectId, title: trimmed });
      try {
        await refresh({ silent: true });
      } catch {
        // La page cible rechargera l'arborescence si besoin.
      }
      toast.success(
        isEdit ? 'Chapitre mis à jour' : 'Chapitre créé',
        isEdit && chapter.subjectId !== targetSubjectId
          ? `« ${saved.title} » a été déplacé vers « ${saved.subject.name} ».`
          : saved.title,
      );
      ui.closeModal();
      if (!isEdit) navigate(`/chapters/${saved.id}`);
    } catch (err) {
      setError(err?.message || 'Enregistrement impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={isEdit ? 'Modifier le chapitre' : 'Nouveau chapitre'}
      kicker="Chapitre"
      onClose={ui.closeModal}
      busy={busy}
      size="sm"
      footer={
        <>
          <button type="button" className="btn" onClick={ui.closeModal} disabled={busy}>
            Annuler
          </button>
          <button type="submit" form="chapter-form" className="btn btn-primary" disabled={busy}>
            {busy ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : null}
            {isEdit ? 'Enregistrer' : 'Créer le chapitre'}
          </button>
        </>
      }
    >
      <form id="chapter-form" onSubmit={handleSubmit} noValidate className="space-y-4">
        <div>
          <label className="label" htmlFor="chapter-subject">
            Matière
          </label>
          <select
            id="chapter-subject"
            className="field"
            value={selectedSubjectId}
            onChange={(event) => {
              setSelectedSubjectId(event.target.value);
              if (error) setError('');
            }}
            disabled={busy}
          >
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>
          {isEdit ? (
            <p className="mt-1.5 text-[11px] leading-relaxed text-dim">
              Changer de matière déplace le chapitre en fin de liste de la matière cible.
            </p>
          ) : null}
        </div>
        <div>
          <label className="label" htmlFor="chapter-title">
            Titre du chapitre
          </label>
          <input
            id="chapter-title"
            data-autofocus
            className="field"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              if (error) setError('');
            }}
            maxLength={MAX_TITLE}
            placeholder="Ex. Suites et dérivation"
            autoComplete="off"
            disabled={busy}
          />
          <div className="mt-1.5 flex justify-end font-mono text-[10px] text-dim">
            {title.length}/{MAX_TITLE}
          </div>
        </div>
        {error ? (
          <p role="alert" className="border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from './Modal.jsx';
import { ErrorState, LoadingState } from './States.jsx';
import { RESOURCE_TYPES } from '../lib/constants.js';
import { formatNumber } from '../lib/format.js';
import { api } from '../lib/api.js';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useUi } from '../context/UiContext.jsx';

const MAX_TITLE = 200;
const MAX_CONTENT = 400_000;

/** Édition du titre, du type et éventuellement du contenu texte d'une ressource. */
export function ResourceEditModal({ resourceId }) {
  const ui = useUi();
  const toast = useToast();
  const { refresh } = useLibrary();
  const [state, setState] = useState('loading');
  const [loadError, setLoadError] = useState(null);
  const [resource, setResource] = useState(null);

  const [title, setTitle] = useState('');
  const [type, setType] = useState('course');
  const [content, setContent] = useState('');
  const [initial, setInitial] = useState({ title: '', type: 'course', content: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setState('loading');
    setLoadError(null);
    try {
      const data = await api.getResource(resourceId);
      setResource(data);
      setTitle(data.title);
      setType(data.type);
      setContent(data.content ?? '');
      setInitial({ title: data.title, type: data.type, content: data.content ?? '' });
      setState('ready');
    } catch (err) {
      setLoadError(err);
      setState('error');
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resourceId]);

  const contentEditable = Boolean(resource) && (resource.content ?? '').length > 0;
  const isImage = Boolean(resource) &&
    (/^image\//i.test(resource.mimeType || '') || /\.(png|jpe?g|webp)$/i.test(resource.originalFilename || ''));

  const dirty = useMemo(() => {
    if (state !== 'ready') return false;
    return title !== initial.title || type !== initial.type || (contentEditable && content !== initial.content);
  }, [state, title, type, content, initial, contentEditable]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy || state !== 'ready') return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Le titre est obligatoire.');
      return;
    }
    if (trimmedTitle.length > MAX_TITLE) {
      setError(`Le titre ne doit pas dépasser ${MAX_TITLE} caractères.`);
      return;
    }
    if (contentEditable) {
      const trimmedContent = content.trim();
      if (!trimmedContent) {
        setError('Le contenu texte ne peut pas être vide (supprimez la ressource si vous n’en voulez plus).');
        return;
      }
      if (trimmedContent.length > MAX_CONTENT) {
        setError(`Le contenu dépasse la limite de ${formatNumber(MAX_CONTENT)} caractères.`);
        return;
      }
    }
    const patch = {};
    if (trimmedTitle !== initial.title) patch.title = trimmedTitle;
    if (type !== initial.type) patch.type = type;
    if (contentEditable && content !== initial.content) patch.content = content;
    if (Object.keys(patch).length === 0) {
      toast.info('Aucune modification', 'La ressource est déjà à jour.');
      ui.closeModal();
      return;
    }
    setBusy(true);
    setError('');
    try {
      const saved = await api.updateResource(resourceId, patch);
      try {
        await refresh({ silent: true });
      } catch {
        // Le lecteur rechargera la ressource de son côté.
      }
      toast.success('Ressource mise à jour', saved.title);
      ui.closeModal();
    } catch (err) {
      setError(err?.message || 'Enregistrement impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Modifier la ressource"
      kicker="Ressource"
      onClose={ui.closeModal}
      busy={busy}
      size="lg"
      footer={
        state === 'ready' ? (
          <>
            <button type="button" className="btn" onClick={ui.closeModal} disabled={busy}>
              Annuler
            </button>
            <button
              type="submit"
              form="resource-edit-form"
              className="btn btn-primary"
              disabled={busy || !dirty}
            >
              {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
              Enregistrer
            </button>
          </>
        ) : (
          <button type="button" className="btn" onClick={ui.closeModal}>
            Fermer
          </button>
        )
      }
    >
      {state === 'loading' ? <LoadingState label="Chargement de la ressource…" compact /> : null}
      {state === 'error' ? (
        <ErrorState
          title="Ressource indisponible"
          message={loadError?.message}
          onRetry={load}
          retryLabel="Réessayer"
        />
      ) : null}
      {state === 'ready' && resource ? (
        <form id="resource-edit-form" onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
            <div>
              <label className="label" htmlFor="resource-edit-title">
                Titre
              </label>
              <input
                id="resource-edit-title"
                data-autofocus
                className="field"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                  if (error) setError('');
                }}
                maxLength={MAX_TITLE}
                disabled={busy}
              />
            </div>
            <div>
              <label className="label" htmlFor="resource-edit-type">
                Type
              </label>
              <select
                id="resource-edit-type"
                className="field"
                value={type}
                onChange={(event) => {
                  setType(event.target.value);
                  if (error) setError('');
                }}
                disabled={busy}
              >
                {RESOURCE_TYPES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {contentEditable ? (
            <div>
              <div className="mb-1.5 flex items-end justify-between gap-3">
                <label className="label !mb-0" htmlFor="resource-edit-content">
                  {isImage ? 'Texte transcrit (Markdown)' : 'Contenu texte (Markdown)'}
                </label>
                <span className="text-xs text-dim tabular-nums">
                  {formatNumber(content.length)} / {formatNumber(MAX_CONTENT)}
                </span>
              </div>
              <textarea
                id="resource-edit-content"
                className="field"
                rows={16}
                value={content}
                onChange={(event) => {
                  setContent(event.target.value);
                  if (error) setError('');
                }}
                spellCheck="false"
                disabled={busy}
              />
              <p className="mt-1.5 text-xs leading-relaxed text-dim">
                {isImage
                  ? 'Modifier le texte remplace la transcription et reconstruit les extraits indexés. L’image d’origine n’est pas modifiée.'
                  : 'Modifier le contenu remplace le texte extrait/collé et reconstruit les extraits indexés. Le fichier d’origine, s’il existe, n’est pas modifié.'}
              </p>
            </div>
          ) : (
            <div className="rounded-lg border border-line bg-surface px-3 py-2.5 text-xs leading-relaxed text-muted">
              {resource.hasFile
                ? isImage
                  ? "Aucun texte transcrit pour l’instant : seuls le titre et le type sont modifiables ici. Lancez la transcription IA depuis la ressource ; l’image d’origine reste consultable dans le lecteur."
                  : "Aucun texte n’a été extrait de ce fichier : seuls le titre et le type sont modifiables. Le fichier d’origine reste consultable dans le lecteur."
                : 'Aucun contenu texte à modifier pour cette ressource.'}
            </div>
          )}

          {error ? (
            <p role="alert" className="border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
              {error}
            </p>
          ) : null}
        </form>
      ) : null}
    </Modal>
  );
}

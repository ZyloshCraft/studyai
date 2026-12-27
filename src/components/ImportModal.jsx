import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ClipboardPaste,
  FileText,
  Image as ImageIcon,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { Modal } from './Modal.jsx';
import {
  ALLOWED_UPLOAD_EXTENSIONS,
  MAX_PASTE_CHARS,
  MAX_UPLOAD_BYTES,
  RESOURCE_TYPES,
  UPLOAD_ACCEPT,
  UPLOAD_FORMATS_TEXT,
} from '../lib/constants.js';
import { flattenLibrary } from '../lib/library.js';
import { formatBytes, formatNumber } from '../lib/format.js';
import { api } from '../lib/api.js';
import { hasReadyVisionProvider, isImageFileName } from '../lib/ai.js';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useRouter } from '../lib/router.jsx';
import { useSettings } from '../context/SettingsContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useUi } from '../context/UiContext.jsx';

function validatePickedFile(file) {
  if (!file) return 'Aucun fichier sélectionné.';
  const name = String(file.name || '');
  const extension = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  if (!ALLOWED_UPLOAD_EXTENSIONS.includes(extension)) {
    return `Format non supporté${extension ? ` (.${extension})` : ''}. ${UPLOAD_FORMATS_TEXT}`;
  }
  if (file.size === 0) return 'Le fichier est vide.';
  if (file.size > MAX_UPLOAD_BYTES) return 'Le fichier dépasse la taille maximale autorisée (25 Mo).';
  return null;
}

/** Import d'une ressource par fichier (PDF, Markdown, TXT, image) ou texte collé. */
export function ImportModal({ chapterId: defaultChapterId = null }) {
  const ui = useUi();
  const toast = useToast();
  const { subjects, refresh } = useLibrary();
  const { ai, status: aiStatus } = useSettings();
  const visionReady = hasReadyVisionProvider(ai);
  const visionKnown = aiStatus === 'ready' && Boolean(ai);
  const { navigate } = useRouter();

  const chapters = useMemo(() => flattenLibrary(subjects).chapters, [subjects]);
  const [selectedChapterId, setSelectedChapterId] = useState(() => {
    if (defaultChapterId) return String(defaultChapterId);
    if (chapters.length === 1) return String(chapters[0].id);
    return '';
  });
  const [mode, setMode] = useState('file');
  const [type, setType] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [file, setFile] = useState(null);
  const [fileError, setFileError] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);

  const fixedChapter = Boolean(defaultChapterId);
  const targetChapter = chapters.find((chapter) => String(chapter.id) === String(selectedChapterId)) ?? null;

  const clearError = () => {
    if (error) setError('');
  };

  const pickFile = (candidate) => {
    const message = validatePickedFile(candidate);
    if (message) {
      setFile(null);
      setFileError(message);
      return;
    }
    setFile(candidate);
    setFileError('');
    clearError();
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy) return;

    if (!selectedChapterId) {
      setError('Choisissez le chapitre de destination.');
      return;
    }
    if (!type) {
      setError('Choisissez le type de ressource (obligatoire).');
      return;
    }
    if (type !== 'course' && type !== 'exercises' && type !== 'method_sheet' && type !== 'exam') {
      setError('Type de ressource invalide. Rechargez la page pour réessayer.');
      return;
    }
    if (mode === 'file') {
      if (!file) {
        setError(fileError || 'Choisissez un fichier à importer.');
        return;
      }
      const fileMessage = validatePickedFile(file);
      if (fileMessage) {
        setError(fileMessage);
        return;
      }
    } else {
      const text = content.replace(/\r\n?/g, '\n').trim();
      if (!text) {
        setError('Collez le contenu du cours ou des exercices avant d’enregistrer.');
        return;
      }
      if (text.length > MAX_PASTE_CHARS) {
        setError(
          `Le texte dépasse la limite de ${formatNumber(MAX_PASTE_CHARS)} caractères (${formatNumber(text.length)} fournis).`,
        );
        return;
      }
    }

    setBusy(true);
    setError('');
    try {
      const cleanTitle = title.trim();
      let created;
      if (mode === 'file') {
        const form = new FormData();
        form.append('type', type);
        if (cleanTitle) form.append('title', cleanTitle);
        form.append('file', file, file.name);
        created = await api.createResource(selectedChapterId, form);
      } else {
        const payload = { type, content: content.replace(/\r\n?/g, '\n') };
        if (cleanTitle) payload.title = cleanTitle;
        created = await api.createResource(selectedChapterId, payload);
      }

      ui.closeModal();
      try {
        await refresh({ silent: true });
      } catch {
        // La page du lecteur charge la ressource directement depuis l'API.
      }
      const importedImage = mode === 'file' && isImageFileName(file?.name);
      if (created.extractionStatus === 'error') {
        toast.warning(
          'Import terminé sans texte extrait',
          created.extractionError || 'Le fichier est conservé et reste consultable.',
        );
      } else if (created.transcriptionStatus === 'pending') {
        toast.info(
          'Photo importée, transcription IA en cours',
          `« ${created.title} » est déjà consultable ; son texte transcrit s’affichera automatiquement dès que l’IA aura terminé.`,
        );
      } else if (importedImage && created.transcriptionStatus === 'none' && !visionReady) {
        toast.warning(
          'Photo importée sans transcription',
          'Aucun modèle vision n’est prêt : ajoutez-en un dans Réglages › IA, puis lancez la transcription depuis la ressource.',
        );
      } else if (created.formatStatus === 'pending' && created.charCount > 0) {
        toast.info(
          'Ressource importée, mise en forme IA en cours',
          `« ${created.title} » est déjà consultable ; son rendu s’améliorera automatiquement dès que l’IA aura terminé.`,
        );
      } else {
        toast.success('Ressource importée', `« ${created.title} » a été ajoutée au chapitre.`);
      }
      navigate(`/resources/${created.id}`);
    } catch (err) {
      setError(err?.message || 'Import impossible.');
    } finally {
      setBusy(false);
    }
  };

  if (chapters.length === 0) {
    return (
      <Modal
        title="Importer une ressource"
        kicker="Import"
        onClose={ui.closeModal}
        size="sm"
        footer={
          <button type="button" className="btn" onClick={ui.closeModal}>
            Fermer
          </button>
        }
      >
        <p className="text-sm leading-relaxed text-muted">
          Aucun chapitre n’existe encore. Créez une matière puis un chapitre pour pouvoir importer un cours, des
          exercices, une fiche ou un examen.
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

  const submitLabel = mode === 'file' ? 'Importer' : 'Enregistrer le texte';
  const overLimit = content.length > MAX_PASTE_CHARS;

  return (
    <Modal
      title="Importer une ressource"
      kicker="Ajouter au chapitre"
      onClose={ui.closeModal}
      busy={busy}
      size="lg"
      footer={
        <>
          <button type="button" className="btn" onClick={ui.closeModal} disabled={busy}>
            Annuler
          </button>
          <button type="submit" form="import-form" className="btn btn-primary" disabled={busy}>
            {busy ? (
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            ) : mode === 'file' ? (
              <Upload size={16} aria-hidden="true" />
            ) : (
              <Check size={16} aria-hidden="true" />
            )}
            {busy ? 'Import en cours…' : submitLabel}
          </button>
        </>
      }
    >
      <form id="import-form" onSubmit={handleSubmit} noValidate className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="import-chapter">
              Chapitre de destination
            </label>
            {fixedChapter && targetChapter ? (
              <div className="field flex items-center truncate bg-surface text-muted">
                {targetChapter.subject.name} <span className="mx-1.5 text-dim">/</span> {targetChapter.title}
              </div>
            ) : (
              <select
                id="import-chapter"
                className="field"
                value={selectedChapterId}
                onChange={(event) => {
                  setSelectedChapterId(event.target.value);
                  clearError();
                }}
                disabled={busy}
              >
                <option value="">Choisir un chapitre…</option>
                {chapters.map((chapter) => (
                  <option key={chapter.id} value={chapter.id}>
                    {chapter.subject.name} — {chapter.title}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div>
            <label className="label" htmlFor="import-type">
              Type de ressource <span className="text-accent">*</span>
            </label>
            <select
              id="import-type"
              className="field"
              value={type}
              onChange={(event) => {
                setType(event.target.value);
                clearError();
              }}
              disabled={busy}
            >
              <option value="">Choisir un type…</option>
              {RESOURCE_TYPES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="label" htmlFor="import-title">
            Titre <span className="text-dim">(facultatif)</span>
          </label>
          <input
            id="import-title"
            className="field"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              clearError();
            }}
            maxLength={200}
            placeholder="Déduit du nom du fichier, du premier titre Markdown ou du début du texte"
            autoComplete="off"
            disabled={busy}
          />
        </div>

        <div>
          <div className="mb-2 flex items-center gap-0 border-b border-line" role="tablist" aria-label="Mode d’import">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'file'}
              onClick={() => {
                setMode('file');
                clearError();
              }}
              disabled={busy}
              className={`-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-dense font-medium transition-colors ${
                mode === 'file'
                  ? 'border-accent text-accent'
                  : 'border-transparent text-muted hover:text-fg'
              }`}
            >
              <Upload size={16} aria-hidden="true" />
              Fichier
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'paste'}
              onClick={() => {
                setMode('paste');
                clearError();
              }}
              disabled={busy}
              className={`-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-dense font-medium transition-colors ${
                mode === 'paste'
                  ? 'border-accent text-accent'
                  : 'border-transparent text-muted hover:text-fg'
              }`}
            >
              <ClipboardPaste size={16} aria-hidden="true" />
              Texte collé
            </button>
          </div>

          {mode === 'file' ? (
            <div>
              <input
                ref={inputRef}
                type="file"
                accept={UPLOAD_ACCEPT}
                className="hidden"
                onChange={(event) => {
                  const candidate = event.target.files?.[0] ?? null;
                  if (candidate) pickFile(candidate);
                  event.target.value = '';
                }}
                disabled={busy}
                tabIndex={-1}
              />
              {file ? (
                <div className="flex items-center gap-3 rounded-lg border border-accent/50 bg-accent/[0.06] px-4 py-3">
                  {isImageFileName(file.name) ? (
                    <ImageIcon size={16} className="shrink-0 text-accent" aria-hidden="true" />
                  ) : (
                    <FileText size={16} className="shrink-0 text-accent" aria-hidden="true" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-fg">{file.name}</p>
                    <p className="text-xs text-muted">
                      {formatBytes(file.size)} · prêt à importer
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    onClick={() => {
                      setFile(null);
                      setFileError('');
                    }}
                    disabled={busy}
                    aria-label="Retirer le fichier sélectionné"
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  onDragEnter={(event) => {
                    event.preventDefault();
                    setDragActive(true);
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={(event) => {
                    event.preventDefault();
                    setDragActive(false);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragActive(false);
                    const dropped = event.dataTransfer?.files?.[0];
                    if (dropped) pickFile(dropped);
                  }}
                  disabled={busy}
                  className={`flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-5 py-8 text-center transition-colors ${
                    dragActive
                      ? 'border-accent bg-accent/[0.08] text-accent'
                      : 'border-line-strong bg-canvas text-muted hover:border-accent hover:text-fg'
                  }`}
                >
                  <Upload size={16} aria-hidden="true" />
                  <span className="text-sm font-medium">
                    Déposez un fichier ici ou <span className="text-accent">parcourez votre ordinateur</span>
                  </span>
                  <span className="max-w-md text-xs leading-relaxed text-dim">{UPLOAD_FORMATS_TEXT}</span>
                </button>
              )}
              {fileError ? (
                <p role="alert" className="mt-2 text-xs text-danger">
                  {fileError}
                </p>
              ) : null}
              {file && isImageFileName(file.name) && visionKnown && !visionReady ? (
                <p
                  role="status"
                  className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-warn/40 bg-warn/[0.07] px-3 py-2 text-xs leading-relaxed text-muted"
                >
                  <AlertTriangle size={16} className="shrink-0 text-warn" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    Aucun modèle vision n’est prêt : la photo sera importée sans transcription.
                  </span>
                  <button
                    type="button"
                    className="link-accent shrink-0 font-medium"
                    onClick={() => {
                      ui.closeModal();
                      navigate('/settings');
                    }}
                  >
                    Configurer un modèle vision
                  </button>
                </p>
              ) : null}
              <p className="mt-2 text-xs leading-relaxed text-dim">
                Le texte des PDF est extrait automatiquement puis remis en forme par l’IA (titres, listes,
                formules LaTeX) pour un rendu lisible. Un PDF scanné sans texte est conservé : le fichier reste
                consultable côte à côte dans le lecteur. Les photos (JPG, PNG, WebP) sont transcrites
                automatiquement en Markdown par l’IA vision quand un modèle vision est configuré ; l’image
                d’origine est conservée telle quelle.
              </p>
            </div>
          ) : (
            <div>
              <textarea
                className="field"
                rows={14}
                value={content}
                onChange={(event) => {
                  setContent(event.target.value);
                  clearError();
                }}
                placeholder={"# Titre du cours\n\nCollez ici un contenu Markdown ou du texte brut.\n\nLes formules $x^2$ et les blocs ``` seront rendus dans le lecteur."}
                spellCheck="false"
                disabled={busy}
                aria-label="Contenu à coller"
              />
              <div className="mt-1.5 flex items-center justify-between gap-3 text-xs tabular-nums">
                <span className="text-dim">
                  Markdown, LaTeX et code pris en charge · mise en forme IA automatique.
                </span>
                <span className={overLimit ? 'shrink-0 text-danger' : 'shrink-0 text-dim'}>
                  {formatNumber(content.length)} / {formatNumber(MAX_PASTE_CHARS)}
                </span>
              </div>
            </div>
          )}
        </div>

        {error ? (
          <p
            role="alert"
            className="border border-danger/40 bg-danger/10 px-3 py-2.5 text-xs leading-relaxed text-danger"
          >
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

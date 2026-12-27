import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronRight,
  Code2,
  Columns2,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  ListChecks,
  Loader2,
  MessageSquare,
  Pencil,
  Pilcrow,
  RefreshCw,
  ScanText,
  Sparkles,
  Trash2,
  Type,
  ClipboardList,
} from 'lucide-react';
import { Link, useRouter } from '../lib/router.jsx';
import { api } from '../lib/api.js';
import { hasReadyVisionProvider } from '../lib/ai.js';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useSettings } from '../context/SettingsContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useLibraryActions } from '../hooks/useLibraryActions.js';
import { PageContainer } from '../components/Page.jsx';
import { ActionMenu } from '../components/ActionMenu.jsx';
import {
  ConnectionErrorState,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../components/States.jsx';
import { MarkdownView } from '../components/MarkdownView.jsx';
import { findResource } from '../lib/library.js';
import { resourceTypeMeta, sourceKindLabel } from '../lib/constants.js';
import { formatBytes, formatDateTime, formatNumber, pluralize } from '../lib/format.js';

const VIEW_MODES = [
  { value: 'split', label: 'Côte à côte', short: 'Côte à côte', icon: Columns2 },
  { value: 'rendered', label: 'Rendu seul', short: 'Rendu', icon: Eye },
  { value: 'source', label: 'Source seule', short: 'Source', icon: Code2 },
];

const PRACTICE_ACTIONS = [
  {
    id: 'quiz',
    label: 'QCM',
    icon: ListChecks,
    title: 'Lancer un QCM ou un Vrai/Faux sur cette ressource',
  },
  {
    id: 'blanks',
    label: 'Trous & déf.',
    icon: Type,
    title: 'S’entraîner sur des textes à trous et des définitions de cette ressource',
  },
  {
    id: 'exercises',
    label: 'Exercices',
    icon: ClipboardList,
    title: 'Générer un exercice d’application corrigé par IA à partir de cette ressource',
  },
  {
    id: 'tutor',
    label: 'Tuteur',
    icon: MessageSquare,
    title: 'Discuter avec le tuteur contextuel sur cette ressource',
  },
];

function MetaItem({ label, children, danger = false }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-dim">{label}</dt>
      <dd className={`mt-0.5 text-xs leading-relaxed break-words ${danger ? 'text-danger' : 'text-fg'}`}>
        {children}
      </dd>
    </div>
  );
}

function describeFormatStatus(resource) {
  if (resource.formatStatus === 'pending') {
    return `En cours${resource.formatProgress > 0 ? ` (${resource.formatProgress} %)` : ''}…`;
  }
  if (resource.formatStatus === 'ready') {
    const by = resource.formatProvider
      ? ` par ${resource.formatProvider}${resource.formatModel ? ` (${resource.formatModel})` : ''}`
      : '';
    return `Terminée${by}`;
  }
  if (resource.formatStatus === 'error') {
    return `Échec${resource.formatError ? ` — ${resource.formatError}` : ''}`;
  }
  return 'Non lancée';
}

function describeTranscriptionStatus(resource) {
  if (resource.transcriptionStatus === 'pending') {
    return 'En cours…';
  }
  if (resource.transcriptionStatus === 'ready') {
    const by = resource.transcriptionProvider
      ? ` par ${resource.transcriptionProvider}${resource.transcriptionModel ? ` (${resource.transcriptionModel})` : ''}`
      : '';
    const when = resource.transcribedAt ? ` le ${formatDateTime(resource.transcribedAt)}` : '';
    return `Terminée${by}${when}`;
  }
  if (resource.transcriptionStatus === 'error') {
    return `Échec${resource.transcriptionError ? ` — ${resource.transcriptionError}` : ''}`;
  }
  return 'Non lancée';
}

function ResourceDetails({ resource, isImage }) {
  const extractionLabel = !resource.hasFile
    ? 'Texte collé (aucune extraction)'
    : resource.extractionStatus === 'ready'
      ? isImage
        ? 'Non applicable (image)'
        : 'Texte extrait avec succès'
      : 'Échec de l’extraction';

  return (
    <details className="group shrink-0 border-t border-line bg-surface/40">
      <summary className="flex min-h-11 cursor-pointer items-center gap-1.5 px-3 py-2.5 text-xs font-medium text-muted transition-colors select-none hover:text-accent">
        <ChevronRight size={16} className="transition-transform group-open:rotate-90" aria-hidden="true" />
        Détails de la ressource
      </summary>
      <div className="border-t border-line px-3 py-3">
        <dl className="grid grid-cols-1 gap-x-5 gap-y-2.5 sm:grid-cols-2">
          <MetaItem label="Origine">{sourceKindLabel(resource.sourceKind)}</MetaItem>
          <MetaItem label="Type">{resourceTypeMeta(resource.type).label}</MetaItem>
          <MetaItem label="Fichier d’origine">
            {resource.hasFile
              ? `${resource.originalFilename || 'Fichier'} · ${resource.mimeType || 'type inconnu'} · ${formatBytes(resource.fileSize)}`
              : 'Aucun fichier (texte collé)'}
          </MetaItem>
          <MetaItem label="Texte">{formatNumber(resource.charCount)} caractères</MetaItem>
          <MetaItem label="Extraction" danger={resource.extractionStatus === 'error'}>
            {extractionLabel}
            {resource.extractionError ? ` — ${resource.extractionError}` : ''}
          </MetaItem>
          {isImage ? (
            <MetaItem label="Transcription IA" danger={resource.transcriptionStatus === 'error'}>
              {describeTranscriptionStatus(resource)}
            </MetaItem>
          ) : (
            <MetaItem label="Mise en forme IA" danger={resource.formatStatus === 'error'}>
              {describeFormatStatus(resource)}
            </MetaItem>
          )}
          <MetaItem label="Extraits indexés">{pluralize(resource.chunkCount, 'extrait')}</MetaItem>
          <MetaItem label="Créée le">{formatDateTime(resource.createdAt)}</MetaItem>
          <MetaItem label="Modifiée le">{formatDateTime(resource.updatedAt)}</MetaItem>
          <MetaItem label="Identifiant">
            <span className="font-mono">#{resource.id}</span>
          </MetaItem>
        </dl>
        {resource.hasFile ? (
          <a
            href={resource.fileUrl}
            target="_blank"
            rel="noreferrer"
            className="btn btn-sm mt-3"
          >
            <ExternalLink size={16} aria-hidden="true" />
            Ouvrir le fichier d’origine
          </a>
        ) : null}
      </div>
    </details>
  );
}

export function ResourcePage() {
  const { route } = useRouter();
  const resourceId = route.id;
  const { subjects, version, refresh: refreshLibrary } = useLibrary();
  const { ai } = useSettings();
  const visionReady = hasReadyVisionProvider(ai);
  const ui = useUi();
  const toast = useToast();
  const actions = useLibraryActions();

  const [data, setData] = useState({ id: null, resource: null, status: 'loading', error: null });
  const [reloadTick, setReloadTick] = useState(0);
  // Sur mobile et tablette, le lecteur s'ouvre sur un seul panneau (Rendu) ; le côte à côte reste dispo sur grand écran.
  const [mode, setMode] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'split';
    return window.matchMedia('(min-width: 1024px)').matches ? 'split' : 'rendered';
  });
  const [copied, setCopied] = useState(false);
  const [formatBusy, setFormatBusy] = useState(false);
  const [transcribeBusy, setTranscribeBusy] = useState(false);
  const copyTimer = useRef(null);

  useEffect(() => {
    let cancelled = false;
    setData((previous) =>
      previous.id === resourceId && previous.resource
        ? { ...previous, error: null }
        : { id: resourceId, resource: null, status: 'loading', error: null },
    );
    api
      .getResource(resourceId)
      .then((resource) => {
        if (cancelled) return;
        setData({ id: resourceId, resource, status: 'ready', error: null });
      })
      .catch((error) => {
        if (cancelled) return;
        setData((previous) =>
          previous.id === resourceId && previous.resource
            ? { ...previous, error }
            : { id: resourceId, resource: null, status: 'error', error },
        );
      });
    return () => {
      cancelled = true;
    };
  }, [resourceId, version, reloadTick]);

  // Mise en forme ou transcription IA en arrière-plan : on interroge la ressource jusqu'à la fin du traitement.
  const formatStatus = data.id === resourceId ? data.resource?.formatStatus : null;
  const transcriptionStatus = data.id === resourceId ? data.resource?.transcriptionStatus : null;
  useEffect(() => {
    if (formatStatus !== 'pending' && transcriptionStatus !== 'pending') return undefined;
    let cancelled = false;
    let timer = null;
    let failures = 0;
    const tick = async () => {
      try {
        const updated = await api.getResource(resourceId);
        if (cancelled) return;
        failures = 0;
        setData({ id: resourceId, resource: updated, status: 'ready', error: null });
        if (updated.formatStatus === 'pending' || updated.transcriptionStatus === 'pending') {
          timer = setTimeout(tick, 1500);
        } else {
          // La bibliothèque (nombre de caractères/extraits) reflète le résultat une fois le traitement fini.
          refreshLibrary({ silent: true }).catch(() => {});
        }
      } catch {
        if (cancelled) return;
        failures += 1;
        if (failures < 5) timer = setTimeout(tick, 2500);
      }
    };
    timer = setTimeout(tick, 1200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [resourceId, formatStatus, transcriptionStatus, refreshLibrary]);

  useEffect(
    () => () => {
      clearTimeout(copyTimer.current);
    },
    [],
  );

  const current =
    data.id === resourceId
      ? data
      : { id: resourceId, resource: null, status: 'loading', error: null };
  const resource = current.resource;

  if (!resource && current.status === 'error') {
    const error = current.error;
    if (error?.code === 'NOT_FOUND' || error?.status === 404) {
      return (
        <PageContainer>
          <EmptyState
            icon={FileText}
            kicker="Ressource introuvable"
            title="Cette ressource n’existe pas ou a été supprimée"
            description="Elle a peut-être été supprimée depuis la barre latérale. Retrouvez vos cours dans le tableau de bord ou via la palette Ctrl+K."
          >
            <Link to="/" className="btn btn-primary">
              Retour au tableau de bord
            </Link>
          </EmptyState>
        </PageContainer>
      );
    }
    return (
      <PageContainer>
        {error?.code === 'NETWORK_ERROR' ? (
          <ConnectionErrorState message={error.message} onRetry={() => setReloadTick((tick) => tick + 1)} />
        ) : (
          <ErrorState
            title="Ressource indisponible"
            message={error?.message}
            onRetry={() => setReloadTick((tick) => tick + 1)}
          />
        )}
      </PageContainer>
    );
  }

  if (!resource) {
    return (
      <PageContainer>
        <LoadingState label="Chargement de la ressource…" />
      </PageContainer>
    );
  }

  const rawContent = resource.content ?? '';
  const rawHasContent = rawContent.trim().length > 0;
  const formattedContent = resource.formattedContent ?? '';
  const hasFormatted = formattedContent.trim().length > 0;
  const content = hasFormatted ? formattedContent : rawContent;
  const hasContent = content.trim().length > 0;
  const formatPending = resource.formatStatus === 'pending';
  const formatProgress =
    Number.isFinite(resource.formatProgress) && resource.formatProgress > 0 && resource.formatProgress <= 100
      ? Math.round(resource.formatProgress)
      : 0;
  const formatError =
    resource.formatStatus === 'error'
      ? resource.formatError || 'La mise en forme IA a échoué.'
      : null;
  const fileName = resource.originalFilename || '';
  const isPdf = resource.mimeType === 'application/pdf' || /\.pdf$/i.test(fileName);
  const isImage = /^image\//i.test(resource.mimeType || '') || /\.(png|jpe?g|webp)$/i.test(fileName);
  const hasFile = Boolean(resource.fileUrl);
  const imageSource = hasFile && isImage;
  const transcriptionPending = resource.transcriptionStatus === 'pending';
  const transcriptionError =
    resource.transcriptionStatus === 'error'
      ? resource.transcriptionError || 'La transcription IA a échoué.'
      : null;
  const context = findResource(subjects, resourceId);
  const isSplit = mode === 'split';
  const showRendered = mode !== 'source';
  const showSource = mode !== 'rendered';

  const handleCopy = async () => {
    if (!hasContent) return;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Presse-papiers indisponible dans ce navigateur.');
      }
      await navigator.clipboard.writeText(content);
      setCopied(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1800);
      toast.success(
        hasFormatted ? 'Markdown mis en forme copié' : isImage ? 'Texte transcrit copié' : 'Source copiée',
        hasFormatted
          ? 'Le Markdown produit par l’IA a été copié dans le presse-papiers.'
          : isImage
            ? 'Le texte transcrit a été copié dans le presse-papiers.'
            : 'Le Markdown brut a été copié dans le presse-papiers.',
      );
    } catch (error) {
      const name = error?.name;
      let message = 'Autorisez l’accès au presse-papiers puis réessayez.';
      if (name === 'NotAllowedError' || /not focused|denied|permission/i.test(error?.message || '')) {
        message = 'Le navigateur a refusé l’accès au presse-papiers (fenêtre non active ou permission refusée). Cliquez dans la page puis réessayez.';
      } else if (!navigator.clipboard?.writeText) {
        message = 'Presse-papiers indisponible dans ce navigateur. Sélectionnez le texte source et copiez-le manuellement.';
      }
      toast.error('Copie impossible', message);
    }
  };

  const handleFormat = async () => {
    if (formatBusy || formatPending || !rawHasContent) return;
    setFormatBusy(true);
    try {
      const updated = await api.formatResource(resource.id);
      setData({ id: resourceId, resource: updated, status: 'ready', error: null });
      toast.info(
        'Mise en forme IA lancée',
        'Le rendu se mettra à jour automatiquement dès que la mise en forme sera terminée.',
      );
    } catch (error) {
      toast.error('Mise en forme impossible', error?.message || 'Réessayez dans un instant.');
    } finally {
      setFormatBusy(false);
    }
  };

  const formatActionLabel = hasFormatted ? 'Reformater' : 'Mettre en forme avec l’IA';

  const runTranscription = async () => {
    setTranscribeBusy(true);
    try {
      const updated = await api.transcribeResource(resource.id);
      setData({ id: resourceId, resource: updated, status: 'ready', error: null });
      toast.info(
        rawHasContent ? 'Nouvelle transcription IA lancée' : 'Transcription IA lancée',
        rawHasContent
          ? 'La transcription actuelle reste affichée jusqu’à la fin de la nouvelle transcription.'
          : 'Le texte transcrit s’affichera automatiquement dès que l’IA aura terminé.',
      );
    } finally {
      setTranscribeBusy(false);
    }
  };

  const handleTranscribe = async () => {
    if (transcribeBusy || transcriptionPending) return;
    if (rawHasContent) {
      ui.openConfirm({
        title: 'Relancer la transcription',
        message: 'Remplacer le texte actuel par une nouvelle transcription de la photo ?',
        details:
          'Le contenu actuel et sa mise en forme IA éventuelle seront remplacés dès que la nouvelle transcription sera prête. L’image d’origine n’est pas modifiée.',
        confirmLabel: 'Relancer la transcription',
        danger: false,
        onConfirm: runTranscription,
      });
      return;
    }
    try {
      await runTranscription();
    } catch (error) {
      toast.error('Transcription impossible', error?.message || 'Réessayez dans un instant.');
    }
  };

  const transcriptionIcon = transcribeBusy ? (
    <Loader2 size={16} className="animate-spin" aria-hidden="true" />
  ) : rawHasContent ? (
    <RefreshCw size={16} aria-hidden="true" />
  ) : (
    <ScanText size={16} aria-hidden="true" />
  );

  const transcriptionAction = visionReady ? (
    <button
      type="button"
      className="btn btn-sm shrink-0"
      onClick={handleTranscribe}
      disabled={transcribeBusy || transcriptionPending}
    >
      {transcriptionIcon}
      {rawHasContent ? 'Relancer la transcription' : 'Transcrire la photo avec l’IA'}
    </button>
  ) : (
    <Link to="/settings" className="btn btn-sm shrink-0">
      <Sparkles size={16} aria-hidden="true" />
      Configurer un modèle vision
    </Link>
  );

  const transcriptionPendingBanner = transcriptionPending ? (
    <div
      role="status"
      aria-live="polite"
      className="mb-5 flex items-start gap-3 rounded-lg border border-accent/25 bg-accent/[0.05] px-3.5 py-3"
    >
      <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-accent" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-fg">
          {rawHasContent ? 'Nouvelle transcription IA en cours…' : 'Transcription IA de la photo en cours…'}
        </p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">
          {rawHasContent
            ? 'La transcription actuelle reste affichée jusqu’à la fin de la nouvelle transcription.'
            : 'Le texte transcrit s’affichera ici automatiquement dès que l’IA aura terminé. La photo reste consultable en attendant.'}
        </p>
      </div>
    </div>
  ) : null;

  const transcriptionErrorBanner =
    !transcriptionPending && transcriptionError ? (
      <div
        role="alert"
        className="mb-5 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-warn/50 bg-warn/[0.07] px-3.5 py-3"
      >
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">
          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-medium text-fg">
              {rawHasContent ? 'La nouvelle transcription IA a échoué' : 'La transcription IA n’a pas abouti'}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted break-words">{transcriptionError}</p>
            <p className="mt-1 text-xs leading-relaxed text-dim">
              {rawHasContent
                ? 'La transcription précédente reste affichée. Vous pouvez relancer la transcription ou corriger le texte via « Modifier ».'
                : visionReady
                  ? 'La photo d’origine reste conservée : vous pouvez réessayer la transcription.'
                  : 'La photo d’origine reste conservée. Ajoutez un modèle vision dans Paramètres IA pour transcrire cette photo.'}
            </p>
          </div>
        </div>
        {transcriptionAction}
      </div>
    ) : null;

  const transcriptionCta =
    imageSource && !rawHasContent && !transcriptionPending && !transcriptionError ? (
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-line bg-surface/60 px-3.5 py-3">
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-canvas text-accent">
            <ScanText size={16} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-fg">Transcripteur IA de photos</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              {visionReady
                ? 'L’IA vision lit la photo et rédige le cours en Markdown (titres, listes, formules LaTeX, tableaux). La photo d’origine est conservée.'
                : 'Aucun modèle vision n’est configuré : ajoutez-en un dans Paramètres IA pour transcrire cette photo. La photo d’origine est conservée.'}
            </p>
          </div>
        </div>
        {transcriptionAction}
      </div>
    ) : null;

  // ── Panneau Rendu ────────────────────────────────────────────────
  let renderedBody;
  if (hasContent) {
    renderedBody = (
      <div
        className={`min-h-0 px-4 py-4 sm:px-7 sm:py-6 ${
          isSplit ? 'lg:flex-1 lg:overflow-y-auto' : 'flex-1 overflow-y-auto'
        }`}
      >
        {imageSource ? transcriptionPendingBanner : null}
        {imageSource ? transcriptionErrorBanner : null}
        {!imageSource && formatPending ? (
          <div
            role="status"
            aria-live="polite"
            className="mb-5 flex items-start gap-3 rounded-lg border border-accent/25 bg-accent/[0.05] px-3.5 py-3"
          >
            <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-accent" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-fg">
                Mise en forme par l’IA en cours{formatProgress > 0 ? ` (${formatProgress} %)` : '…'}
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                {hasFormatted
                  ? 'La version actuelle reste affichée jusqu’à la fin de la nouvelle mise en forme.'
                  : 'Le texte brut est affiché en attendant ; le rendu se mettra à jour tout seul.'}
              </p>
              {formatProgress > 0 ? (
                <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-line" aria-hidden="true">
                  <div
                    className="h-full origin-left rounded-full bg-accent transition-transform duration-500 ease-paper"
                    style={{ transform: `scaleX(${formatProgress / 100})` }}
                  />
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
        {!imageSource && !formatPending && formatError ? (
          <div
            role="alert"
            className="mb-5 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-warn/50 bg-warn/[0.07] px-3.5 py-3"
          >
            <div className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-xs font-medium text-fg">
                  {hasFormatted
                    ? 'La nouvelle mise en forme IA a échoué'
                    : 'La mise en forme IA n’a pas abouti'}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted break-words">{formatError}</p>
                <p className="mt-1 text-xs leading-relaxed text-dim">
                  {hasFormatted
                    ? 'La version précédemment mise en forme reste affichée.'
                    : 'Le texte brut reste disponible et lisible dans le panneau Source.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm shrink-0"
              onClick={handleFormat}
              disabled={formatBusy}
            >
              {formatBusy ? (
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              ) : (
                <Pilcrow size={16} aria-hidden="true" />
              )}
              {hasFormatted ? 'Réessayer' : 'Mettre en forme avec l’IA'}
            </button>
          </div>
        ) : null}
        <MarkdownView content={content} className="margin-rule" />
      </div>
    );
  } else if (imageSource) {
    renderedBody = (
      <div
        className={`min-h-0 px-4 py-5 ${
          isSplit ? 'lg:flex-1 lg:overflow-y-auto' : 'flex-1 overflow-y-auto'
        }`}
      >
        {transcriptionPendingBanner}
        {transcriptionErrorBanner}
        {transcriptionCta}
        <figure className="flex min-h-[50vh] flex-col items-center justify-center gap-3">
          <img
            src={resource.fileUrl}
            alt={resource.title}
            className="max-h-[68vh] w-auto max-w-full border border-line bg-canvas object-contain"
          />
          <figcaption className="text-xs text-dim">
            {fileName || 'Image importée'} · {formatBytes(resource.fileSize)}
          </figcaption>
        </figure>
      </div>
    );
  } else if (resource.extractionStatus === 'error') {
    renderedBody = (
      <div
        className={`min-h-0 px-4 py-5 sm:px-7 sm:py-6 ${
          isSplit ? 'lg:flex-1 lg:overflow-y-auto' : 'flex-1 overflow-y-auto'
        }`}
      >
        <div className="max-w-lg rounded-lg border border-warn/40 bg-warn/[0.06] p-4">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-fg">Aucun texte n’a pu être extrait</p>
              <p className="mt-1 text-dense leading-relaxed text-muted">
                {resource.extractionError ||
                  'Le document est probablement scanné, protégé ou composé uniquement d’images.'}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-dim">
                Le fichier d’origine est conservé : consultez-le dans le panneau Source. Vous pourrez aussi
                ajouter un texte collé ou corriger le contenu via « Modifier ».
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  } else if (hasFile && isPdf) {
    renderedBody = (
      <div
        className={`min-h-0 px-4 py-5 sm:px-7 sm:py-6 ${
          isSplit ? 'lg:flex-1 lg:overflow-y-auto' : 'flex-1 overflow-y-auto'
        }`}
      >
        <div className="max-w-lg rounded-lg border border-line bg-surface/60 p-4">
          <div className="flex items-start gap-2.5">
            <FileText size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-fg">PDF sans texte extrait</p>
              <p className="mt-1 text-dense leading-relaxed text-muted">
                Aucun texte exploitable n’a été trouvé dans ce document. Ouvrez-le dans le panneau Source pour le
                consulter.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  } else {
    renderedBody = (
      <div
        className={`min-h-0 px-4 py-5 sm:px-7 sm:py-6 ${
          isSplit ? 'lg:flex-1 lg:overflow-y-auto' : 'flex-1 overflow-y-auto'
        }`}
      >
        <div className="max-w-lg rounded-lg border border-line bg-surface/60 p-4">
          <p className="text-sm font-medium text-fg">Aucun contenu texte</p>
          <p className="mt-1 text-dense leading-relaxed text-muted">
            Cette ressource ne contient pas de texte à afficher dans le panneau Rendu.
          </p>
        </div>
      </div>
    );
  }

  // ── Panneau Source ───────────────────────────────────────────────
  let sourceSubtitle = hasFormatted ? 'Markdown mis en forme par IA' : 'Texte brut (non mis en forme)';
  if (hasFile && isPdf) sourceSubtitle = fileName || 'Document PDF';
  else if (imageSource) {
    sourceSubtitle = fileName
      ? `${fileName} · photo${hasContent ? ' et transcription' : ''}`
      : `Photo${hasContent ? ' et transcription' : ''}`;
  } else if (hasFile && fileName) {
    sourceSubtitle = `${fileName} · ${hasFormatted ? 'Markdown mis en forme par IA' : 'texte extrait brut'}`;
  }

  const sourceScroll = isSplit ? 'lg:flex-1 lg:overflow-y-auto' : 'flex-1 overflow-y-auto';
  const sourceFill = isSplit ? 'min-h-0 lg:flex-1' : 'min-h-0 flex-1';

  let sourceBody;
  if (hasFile && isPdf) {
    sourceBody = (
      <div className={`${sourceFill} flex flex-col`}>
        <iframe
          src={resource.fileUrl}
          title={`Document PDF — ${resource.title}`}
          className="h-[68vh] w-full border-0 bg-white lg:h-full"
        />
      </div>
    );
  } else if (imageSource) {
    sourceBody = (
      <div className={`${sourceFill} flex flex-col`}>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas/50 px-3 py-1.5 text-xs text-dim">
          <span className="min-w-0 truncate">
            {fileName || 'Image importée'} · {(resource.mimeType || 'image').toUpperCase()} ·{' '}
            {formatBytes(resource.fileSize)}
          </span>
          <a
            href={resource.fileUrl}
            target="_blank"
            rel="noreferrer"
            className="link-accent inline-flex min-h-11 shrink-0 items-center gap-1 sm:min-h-0"
          >
            Ouvrir <ExternalLink size={16} aria-hidden="true" />
          </a>
        </div>
        <div className={`${sourceScroll} min-h-0 p-4 sm:p-5`}>
          <figure className="flex flex-col items-center gap-2">
            <img
              src={resource.fileUrl}
              alt={resource.title}
              className="max-h-72 w-auto max-w-full border border-line bg-canvas object-contain"
            />
            <figcaption className="text-xs text-dim">Photo d’origine (conservée telle quelle)</figcaption>
          </figure>
          {hasContent ? (
            <>
              <div className="mt-5 mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-muted">
                  {hasFormatted ? 'Markdown mis en forme par IA' : 'Texte transcrit (Markdown brut)'}
                </p>
                {!showRendered ? (
                  <button type="button" className="btn btn-sm" onClick={() => setMode('rendered')}>
                    <Eye size={16} aria-hidden="true" />
                    Voir le rendu
                  </button>
                ) : null}
              </div>
              <pre
                tabIndex={0}
                className="rounded-lg border border-line bg-surface/40 p-4 font-mono text-dense leading-relaxed break-words whitespace-pre-wrap select-text"
              >
                {content}
              </pre>
            </>
          ) : (
            <div className="mt-4 flex flex-wrap gap-2">
              {!showRendered ? (
                <button type="button" className="btn btn-sm" onClick={() => setMode('rendered')}>
                  <Eye size={16} aria-hidden="true" />
                  Afficher le rendu
                </button>
              ) : null}
            </div>
          )}
        </div>
      </div>
    );
  } else if (hasContent) {
    sourceBody = (
      <div className={`flex min-h-0 flex-col ${isSplit ? 'lg:flex-1' : 'flex-1'}`}>
        {hasFile ? (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas/50 px-3 py-1.5 text-xs text-dim">
            <span className="min-w-0 truncate">Fichier d’origine : {fileName || 'fichier importé'}</span>
            <a
              href={resource.fileUrl}
              target="_blank"
              rel="noreferrer"
              className="link-accent inline-flex min-h-11 shrink-0 items-center gap-1 sm:min-h-0"
            >
              Ouvrir <ExternalLink size={16} aria-hidden="true" />
            </a>
          </div>
        ) : null}
        <pre
          tabIndex={0}
          className={`min-h-0 ${sourceScroll} border-line bg-surface/40 p-4 font-mono text-dense leading-relaxed break-words whitespace-pre-wrap select-text sm:p-5 ${
            isSplit ? '' : 'flex-1'
          }`}
        >
          {content}
        </pre>
      </div>
    );
  } else {
    sourceBody = (
      <div className={`${sourceScroll} px-4 py-5 sm:px-5 sm:py-6`}>
        <p className="text-sm text-muted">Aucun texte source à afficher pour cette ressource.</p>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-line bg-panel/70 px-4 py-3 sm:px-6 sm:py-3">
        <div className="mx-auto w-full max-w-[110rem]">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-medium">
            <Link
              to={`/chapters/${resource.chapterId}`}
              className="inline-flex min-h-11 min-w-0 items-center gap-1 text-muted transition-colors hover:text-accent lg:min-h-0"
              title={context ? `Retour au chapitre ${context.chapter.title}` : 'Retour au chapitre'}
            >
              <ArrowLeft size={16} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{context ? context.chapter.title : 'Chapitre'}</span>
            </Link>
            {context ? (
              <>
                <span className="text-dim" aria-hidden="true">
                  /
                </span>
                <Link
                  to={`/subjects/${context.subject.id}`}
                  className="truncate text-muted transition-colors hover:text-accent"
                >
                  {context.subject.name}
                </Link>
              </>
            ) : null}
          </div>

          <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <div className="min-w-0 flex-1 basis-72">
              <h1 className="font-display text-2xl leading-tight font-medium break-words text-fg sm:text-4xl">
                {resource.title}
              </h1>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted">
                <span>{resourceTypeMeta(resource.type).label}</span>
                <span className="text-dim" aria-hidden="true">
                  ·
                </span>
                <span>{formatNumber(resource.charCount)} car.</span>
                <span className="text-dim" aria-hidden="true">
                  ·
                </span>
                <span>{pluralize(resource.chunkCount, 'extrait')}</span>
                {hasFile ? (
                  <>
                    <span className="text-dim" aria-hidden="true">
                      ·
                    </span>
                    <span>{formatBytes(resource.fileSize)}</span>
                  </>
                ) : null}
                {resource.extractionStatus === 'error' ? (
                  <span className="chip chip-warn">Sans texte extrait</span>
                ) : null}
                {imageSource && transcriptionPending ? (
                  <span className="chip chip-accent">
                    <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                    Transcription IA…
                  </span>
                ) : null}
                {imageSource && !transcriptionPending && transcriptionError ? (
                  <span className="chip chip-warn">Transcription échouée</span>
                ) : null}
              </p>
            </div>

            <div className="flex w-full flex-wrap items-center gap-x-2 gap-y-2 sm:w-auto">
              <div
                className="grid w-full grid-cols-4 gap-1.5 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:gap-0.5"
                role="group"
                aria-label="Entraînement sur cette ressource"
              >
                {PRACTICE_ACTIONS.map((action) => {
                  const Icon = action.icon;
                  return (
                    <button
                      key={action.id}
                      type="button"
                      onClick={() =>
                        ui.openPractice({
                          chapterId: resource.chapterId,
                          tab: action.id,
                          resourceId: resource.id,
                        })
                      }
                      title={action.title}
                      className="inline-flex min-h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-lg border border-line bg-canvas px-1 text-[11px] leading-tight font-medium text-muted transition-colors hover:border-line-strong hover:text-accent active:scale-[0.98] sm:h-8 sm:min-h-0 sm:flex-row sm:gap-1.5 sm:border-0 sm:bg-transparent sm:px-2.5 sm:text-xs"
                    >
                      <Icon size={16} className="shrink-0" aria-hidden="true" />
                      <span className="max-w-full truncate">{action.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex w-full items-center gap-2 sm:w-auto">
                <div
                  className="inline-flex gap-0.5 rounded-lg border border-line bg-surface p-0.5"
                  role="group"
                  aria-label="Mode d’affichage"
                >
                  {VIEW_MODES.map((item) => {
                    const Icon = item.icon;
                    const active = mode === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => setMode(item.value)}
                        aria-pressed={active}
                        title={item.label}
                        className={`h-11 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors lg:h-7 lg:px-2.5 ${
                          item.value === 'split' ? 'hidden lg:inline-flex' : 'inline-flex'
                        } ${
                          active
                            ? 'bg-accent-soft text-accent-strong'
                            : 'text-muted hover:text-fg'
                        }`}
                      >
                        <Icon size={16} aria-hidden="true" />
                        <span>{item.short}</span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  className="btn btn-sm ml-auto w-11 sm:ml-0 sm:w-auto"
                  onClick={() => ui.openResourceEditModal(resource.id)}
                  aria-label="Modifier la ressource"
                  title="Modifier"
                >
                  <Pencil size={16} aria-hidden="true" />
                  <span className="hidden sm:inline">Modifier</span>
                </button>
                <ActionMenu
                  label={`Actions pour ${resource.title}`}
                  items={[
                    {
                      label: 'Supprimer',
                      icon: Trash2,
                      danger: true,
                      onSelect: () => actions.confirmDeleteResource(resource),
                    },
                  ]}
                />
              </div>
            </div>
          </div>
        </div>
      </header>

      <div
        className={
          isSplit
            ? 'min-h-0 flex-1 overflow-y-auto lg:grid lg:grid-cols-2 lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden'
            : 'flex min-h-0 flex-1 flex-col overflow-hidden'
        }
      >
        {showRendered ? (
          <section
            aria-label="Rendu du document"
            className={`flex min-w-0 flex-col ${
              isSplit
                ? 'border-b border-line lg:min-h-0 lg:border-r lg:border-b-0'
                : 'min-h-0 flex-1'
            }`}
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-surface/60 px-3 py-1.5">
              <span className="flex items-center gap-1.5 text-xs font-medium text-muted">
                <Eye size={16} className="text-dim" aria-hidden="true" />
                Rendu
              </span>
              <div className="flex min-w-0 items-center justify-end gap-2">
                <span className="hidden truncate text-xs text-dim sm:inline" title={sourceSubtitle}>
                  {hasContent
                    ? hasFormatted
                      ? 'Markdown mis en forme par IA'
                      : imageSource
                        ? resource.transcriptionStatus === 'none'
                          ? 'Markdown · LaTeX · code'
                          : 'Texte transcrit par IA'
                        : 'Markdown · LaTeX · code'
                    : imageSource
                      ? 'Photo'
                      : 'Aperçu'}
                </span>
                {imageSource ? (
                  transcriptionPending ? (
                    <span
                      className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-accent"
                      aria-live="polite"
                    >
                      <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                      <span className="hidden sm:inline">Transcription IA…</span>
                    </span>
                  ) : visionReady ? (
                    <button
                      type="button"
                      onClick={handleTranscribe}
                      disabled={transcribeBusy || transcriptionPending}
                      className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 text-xs font-medium text-muted transition-colors hover:border-accent hover:text-accent disabled:opacity-50 sm:h-8 sm:px-2.5"
                      title={
                        rawHasContent
                          ? 'Relancer la transcription IA de la photo'
                          : 'Transcrire la photo avec l’IA vision'
                      }
                      aria-label={rawHasContent ? 'Relancer la transcription' : 'Transcrire la photo'}
                    >
                      {transcriptionIcon}
                      <span className="hidden sm:inline">
                        {rawHasContent ? 'Relancer la transcription' : 'Transcrire la photo'}
                      </span>
                    </button>
                  ) : (
                    <Link
                      to="/settings"
                      className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 text-xs font-medium text-muted transition-colors hover:border-accent hover:text-accent sm:h-8 sm:px-2.5"
                      title="Configurer un modèle vision dans Paramètres IA"
                      aria-label="Configurer un modèle vision dans Paramètres IA"
                    >
                      <Sparkles size={16} aria-hidden="true" />
                      <span className="hidden sm:inline">Modèle vision</span>
                    </Link>
                  )
                ) : rawHasContent ? (
                  formatPending ? (
                    <span
                      className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-accent"
                      aria-live="polite"
                    >
                      <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                      Mise en forme IA…{formatProgress > 0 ? ` ${formatProgress} %` : ''}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={handleFormat}
                      disabled={formatBusy}
                      className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 text-xs font-medium text-muted transition-colors hover:border-accent hover:text-accent disabled:opacity-50 sm:h-8 sm:px-2.5"
                      title={
                        hasFormatted
                          ? 'Relancer la mise en forme IA de ce texte'
                          : 'Mettre en forme ce texte avec l’IA pour un rendu lisible'
                      }
                    >
                      {formatBusy ? (
                        <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Pilcrow size={16} aria-hidden="true" />
                      )}
                      {formatActionLabel}
                    </button>
                  )
                ) : null}
              </div>
            </div>
            {renderedBody}
          </section>
        ) : null}

        {showSource ? (
          <section
            aria-label="Source du document"
            className={`flex min-w-0 flex-col ${isSplit ? 'lg:min-h-0' : 'min-h-0 flex-1'}`}
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-surface/60 px-3 py-1.5">
              <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted">
                <Code2 size={16} className="text-dim" aria-hidden="true" />
                Source
              </span>
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate text-xs text-dim" title={sourceSubtitle}>
                  {sourceSubtitle}
                </span>
                {hasContent ? (
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 text-xs font-medium text-muted transition-colors hover:border-accent hover:text-accent sm:h-8 sm:px-2.5"
                    title={
                      hasFormatted
                        ? 'Copier le Markdown mis en forme'
                        : imageSource
                          ? 'Copier le texte transcrit'
                          : 'Copier le texte source'
                    }
                  >
                    {copied ? (
                      <Check size={16} className="text-ok" aria-hidden="true" />
                    ) : (
                      <Copy size={16} aria-hidden="true" />
                    )}
                    {copied ? 'Copié' : 'Copier'}
                  </button>
                ) : null}
              </div>
            </div>
            {sourceBody}
            <ResourceDetails resource={resource} isImage={isImage} />
          </section>
        ) : null}
      </div>
    </div>
  );
}

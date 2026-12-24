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
  Image as ImageIcon,
  ListChecks,
  MessageSquare,
  Pencil,
  Trash2,
  Type,
  ClipboardList,
} from 'lucide-react';
import { Link, useRouter } from '../lib/router.jsx';
import { api } from '../lib/api.js';
import { useLibrary } from '../context/LibraryContext.jsx';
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
      <dt className="text-[11px] font-medium text-dim">{label}</dt>
      <dd className={`mt-0.5 text-[12px] leading-relaxed break-words ${danger ? 'text-danger' : 'text-fg'}`}>
        {children}
      </dd>
    </div>
  );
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
      <summary className="flex cursor-pointer items-center gap-1.5 px-3 py-2.5 text-xs font-medium text-muted transition-colors select-none hover:text-accent">
        <ChevronRight size={12} className="transition-transform group-open:rotate-90" aria-hidden="true" />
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
            <ExternalLink size={12} aria-hidden="true" />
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
  const { subjects, version } = useLibrary();
  const ui = useUi();
  const toast = useToast();
  const actions = useLibraryActions();

  const [data, setData] = useState({ id: null, resource: null, status: 'loading', error: null });
  const [reloadTick, setReloadTick] = useState(0);
  const [mode, setMode] = useState('split');
  const [copied, setCopied] = useState(false);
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

  const content = resource.content ?? '';
  const hasContent = content.trim().length > 0;
  const fileName = resource.originalFilename || '';
  const isPdf = resource.mimeType === 'application/pdf' || /\.pdf$/i.test(fileName);
  const isImage = /^image\//i.test(resource.mimeType || '') || /\.(png|jpe?g|webp)$/i.test(fileName);
  const hasFile = Boolean(resource.fileUrl);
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
      toast.success('Source copiée', 'Le Markdown brut a été copié dans le presse-papiers.');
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

  // ── Panneau Rendu ────────────────────────────────────────────────
  let renderedBody;
  if (hasContent) {
    renderedBody = (
      <div
        className={`min-h-0 px-5 py-5 sm:px-7 sm:py-6 ${
          isSplit ? 'lg:flex-1 lg:overflow-y-auto' : 'flex-1 overflow-y-auto'
        }`}
      >
        <MarkdownView content={content} />
      </div>
    );
  } else if (hasFile && isImage) {
    renderedBody = (
      <div
        className={`min-h-0 px-5 py-6 ${
          isSplit ? 'lg:flex-1 lg:overflow-y-auto' : 'flex-1 overflow-y-auto'
        }`}
      >
        <figure className="flex min-h-full flex-col items-center justify-center gap-3">
          <img
            src={resource.fileUrl}
            alt={resource.title}
            className="max-h-[68vh] w-auto max-w-full border border-line bg-canvas object-contain"
          />
          <figcaption className="text-[11px] text-dim">
            {fileName || 'Image importée'} · {formatBytes(resource.fileSize)}
          </figcaption>
        </figure>
      </div>
    );
  } else if (resource.extractionStatus === 'error') {
    renderedBody = (
      <div
        className={`min-h-0 px-5 py-6 sm:px-7 ${
          isSplit ? 'lg:flex-1 lg:overflow-y-auto' : 'flex-1 overflow-y-auto'
        }`}
      >
        <div className="max-w-lg border border-warn/40 bg-warn/[0.06] p-4">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-fg">Aucun texte n’a pu être extrait</p>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                {resource.extractionError ||
                  'Le document est probablement scanné, protégé ou composé uniquement d’images.'}
              </p>
              <p className="mt-2 text-[12px] leading-relaxed text-dim">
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
        className={`min-h-0 px-5 py-6 sm:px-7 ${
          isSplit ? 'lg:flex-1 lg:overflow-y-auto' : 'flex-1 overflow-y-auto'
        }`}
      >
        <div className="max-w-lg border border-line bg-surface/60 p-4">
          <div className="flex items-start gap-2.5">
            <FileText size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-fg">PDF sans texte extrait</p>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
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
        className={`min-h-0 px-5 py-6 sm:px-7 ${
          isSplit ? 'lg:flex-1 lg:overflow-y-auto' : 'flex-1 overflow-y-auto'
        }`}
      >
        <div className="max-w-lg border border-line bg-surface/60 p-4">
          <p className="text-sm font-semibold text-fg">Aucun contenu texte</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
            Cette ressource ne contient pas de texte à afficher dans le panneau Rendu.
          </p>
        </div>
      </div>
    );
  }

  // ── Panneau Source ───────────────────────────────────────────────
  let sourceSubtitle = 'Markdown brut';
  if (hasFile && isPdf) sourceSubtitle = fileName || 'Document PDF';
  else if (hasFile && isImage) sourceSubtitle = fileName || 'Image';
  else if (hasFile && fileName) sourceSubtitle = `${fileName} · texte extrait`;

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
  } else if (hasFile && isImage) {
    sourceBody = (
      <div className={`${sourceScroll} px-5 py-6`}>
        <div className="max-w-md border border-line bg-surface/60 p-4">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center border border-line bg-canvas text-accent">
              <ImageIcon size={16} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-fg">{fileName || 'Image importée'}</p>
              <p className="mt-0.5 text-[11px] text-dim">
                {(resource.mimeType || 'image').toUpperCase()} · {formatBytes(resource.fileSize)}
              </p>
            </div>
          </div>
          <p className="mt-3 text-[12.5px] leading-relaxed text-muted">
            L’image est affichée dans le panneau Rendu. Le fichier d’origine est conservé tel quel et reste
            consultable ou téléchargeable ci-dessous.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {!showRendered ? (
              <button type="button" className="btn btn-sm" onClick={() => setMode('rendered')}>
                <Eye size={13} aria-hidden="true" />
                Afficher l’image
              </button>
            ) : null}
            <a href={resource.fileUrl} target="_blank" rel="noreferrer" className="btn btn-sm">
              <ExternalLink size={12} aria-hidden="true" />
              Ouvrir le fichier
            </a>
          </div>
        </div>
      </div>
    );
  } else if (hasContent) {
    sourceBody = (
      <div className={`flex min-h-0 flex-col ${isSplit ? 'lg:flex-1' : 'flex-1'}`}>
        {hasFile ? (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas/50 px-3 py-1.5 text-[11px] text-dim">
            <span className="min-w-0 truncate">Fichier d’origine : {fileName || 'fichier importé'}</span>
            <a
              href={resource.fileUrl}
              target="_blank"
              rel="noreferrer"
              className="link-accent inline-flex shrink-0 items-center gap-1"
            >
              Ouvrir <ExternalLink size={10} aria-hidden="true" />
            </a>
          </div>
        ) : null}
        <pre
          tabIndex={0}
          className={`min-h-0 ${sourceScroll} border-line bg-surface/40 p-4 font-mono text-[12.5px] leading-relaxed break-words whitespace-pre-wrap select-text sm:p-5 ${
            isSplit ? '' : 'flex-1'
          }`}
        >
          {content}
        </pre>
      </div>
    );
  } else {
    sourceBody = (
      <div className={`${sourceScroll} px-5 py-6`}>
        <p className="text-sm text-muted">Aucun texte source à afficher pour cette ressource.</p>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-line bg-panel/70 px-4 py-3 sm:px-6">
        <div className="mx-auto w-full max-w-[110rem]">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] font-medium">
            <Link
              to={`/chapters/${resource.chapterId}`}
              className="inline-flex min-w-0 items-center gap-1 text-muted transition-colors hover:text-accent"
              title={context ? `Retour au chapitre ${context.chapter.title}` : 'Retour au chapitre'}
            >
              <ArrowLeft size={13} className="shrink-0" aria-hidden="true" />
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
              <h1 className="text-xl leading-snug font-semibold tracking-tight break-words text-fg sm:text-2xl">
                {resource.title}
              </h1>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-muted">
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
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
              <div
                className="flex flex-wrap items-center gap-0.5"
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
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted transition-colors hover:bg-accent/[0.08] hover:text-accent"
                    >
                      <Icon size={13} aria-hidden="true" />
                      {action.label}
                    </button>
                  );
                })}
              </div>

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
                      className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors ${
                        active
                          ? 'bg-accent-soft font-semibold text-accent-strong'
                          : 'text-muted hover:text-fg'
                      }`}
                    >
                      <Icon size={12} aria-hidden="true" />
                      <span className="hidden sm:inline">{item.short}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                className="btn btn-sm"
                onClick={() => ui.openResourceEditModal(resource.id)}
              >
                <Pencil size={13} aria-hidden="true" />
                Modifier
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
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
                <Eye size={12} className="text-dim" aria-hidden="true" />
                Rendu
              </span>
              <span className="truncate text-[11px] text-dim">
                {hasContent ? 'Markdown · LaTeX · code' : hasFile && isImage ? 'Image' : 'Aperçu'}
              </span>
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
              <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-muted">
                <Code2 size={12} className="text-dim" aria-hidden="true" />
                Source
              </span>
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate text-[11px] text-dim" title={sourceSubtitle}>
                  {sourceSubtitle}
                </span>
                {hasContent ? (
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-line px-2 text-[11px] font-medium text-muted transition-colors hover:border-accent hover:text-accent"
                    title="Copier le Markdown brut"
                  >
                    {copied ? (
                      <Check size={11} className="text-ok" aria-hidden="true" />
                    ) : (
                      <Copy size={11} aria-hidden="true" />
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

import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  FilePlus2,
  ListChecks,
  MessageSquare,
  Pencil,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import { Link, useRouter } from '../lib/router.jsx';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useLibraryActions } from '../hooks/useLibraryActions.js';
import { LibraryFallback, PageContainer } from '../components/Page.jsx';
import { EmptyState } from '../components/States.jsx';
import { ActionMenu } from '../components/ActionMenu.jsx';
import { resourceTypeIcon } from '../components/ResourceTypeBadge.jsx';
import { findChapter } from '../lib/library.js';
import { resourceTypeMeta } from '../lib/constants.js';
import { PRACTICE_TABS } from '../lib/practice.js';
import { formatDate, pluralize } from '../lib/format.js';

const PRACTICE_TAB_ICONS = {
  quiz: ListChecks,
  blanks: Type,
  exercises: ClipboardList,
  tutor: MessageSquare,
};

export function ChapterPage() {
  const { route } = useRouter();
  const { subjects, status } = useLibrary();
  const ui = useUi();
  const actions = useLibraryActions();

  if (subjects.length === 0 && (status === 'loading' || status === 'error')) {
    return <LibraryFallback />;
  }

  const found = findChapter(subjects, route.id);
  if (!found) {
    return (
      <PageContainer>
        <EmptyState
          icon={BookOpen}
          title="Ce chapitre n’existe pas ou a été supprimé"
          description="Revenez au tableau de bord pour retrouver la bibliothèque."
        >
          <Link to="/" className="btn btn-primary">
            Retour au tableau de bord
          </Link>
        </EmptyState>
      </PageContainer>
    );
  }

  const { subject, chapter } = found;
  const resources = chapter.resources ?? [];
  const chunkTotal = resources.reduce((total, resource) => total + (resource.chunkCount ?? 0), 0);
  const reorderingResources = actions.reordering === `resources:${chapter.id}`;

  return (
    <PageContainer>
      <header className="mb-5 sm:mb-6">
        <Link
          to={`/subjects/${subject.id}`}
          className="-mt-2 inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-muted transition-colors hover:text-accent sm:mt-0 sm:min-h-0"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          <span className="truncate">{subject.name}</span>
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-3 sm:mt-2 sm:gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-2xl leading-tight font-medium break-words text-fg sm:text-4xl">
              {chapter.title}
            </h1>
            <p className="mt-1 text-dense text-muted sm:mt-1.5">
              {pluralize(resources.length, 'ressource')} · {pluralize(chunkTotal, 'extrait')} indexé
              {chunkTotal > 1 ? 's' : ''}
            </p>
          </div>
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <button
              type="button"
              className="btn btn-primary flex-1 sm:flex-none"
              onClick={() => ui.openImportModal({ chapterId: chapter.id })}
            >
              <Upload size={16} aria-hidden="true" />
              <span className="sm:hidden">Importer</span>
              <span className="hidden sm:inline">Importer une ressource</span>
            </button>
            <ActionMenu
              label={`Actions pour ${chapter.title}`}
              items={[
                {
                  label: 'Modifier',
                  icon: Pencil,
                  onSelect: () => ui.openChapterModal({ subjectId: subject.id, chapter }),
                },
                {
                  label: 'Supprimer',
                  icon: Trash2,
                  danger: true,
                  onSelect: () => actions.confirmDeleteChapter(chapter),
                },
              ]}
            />
          </div>
        </div>
      </header>

      {resources.length > 0 ? (
        <section
          aria-labelledby="chapter-practice-heading"
          className="panel mb-5 px-4 py-4 sm:mb-6 sm:flex sm:flex-wrap sm:items-center sm:gap-2 sm:py-3"
        >
          <h2
            id="chapter-practice-heading"
            className="font-display text-xl leading-snug font-medium text-fg sm:mr-auto"
          >
            Entraînement
          </h2>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:mt-0 sm:flex sm:flex-wrap sm:items-center">
            {PRACTICE_TABS.map((tab) => {
              const Icon = PRACTICE_TAB_ICONS[tab.id] ?? ListChecks;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => ui.openPractice({ chapterId: chapter.id, tab: tab.id })}
                  title={tab.description}
                  className="btn btn-sm w-full sm:w-auto"
                >
                  <Icon size={16} className="text-accent" aria-hidden="true" />
                  {tab.panelLabel}
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {resources.length === 0 ? (
        <EmptyState
          icon={FilePlus2}
          title="Ajoutez votre première ressource"
          description="Importez un PDF, un Markdown, une image ou un texte collé pour commencer le chapitre."
        >
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => ui.openImportModal({ chapterId: chapter.id })}
          >
            <Upload size={16} aria-hidden="true" />
            Importer une ressource
          </button>
        </EmptyState>
      ) : (
        <ul className="space-y-2">
          {resources.map((resource, index) => {
            const Icon = resourceTypeIcon(resource.type);
            return (
              <li key={resource.id} className="panel flex items-center gap-2 pr-2">
                <Link
                  to={`/resources/${resource.id}`}
                  className="group flex min-w-0 flex-1 items-center gap-3 py-3 pr-1 pl-4"
                  title={resource.title}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                    <Icon size={16} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-fg transition-colors group-hover:text-accent">
                      {resource.title}
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-dim">
                      <span>{resourceTypeMeta(resource.type).label}</span>
                      <span aria-hidden="true">·</span>
                      <span>{pluralize(resource.chunkCount, 'extrait')}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDate(resource.updatedAt)}</span>
                      {resource.extractionStatus === 'error' ? (
                        <span
                          className="chip chip-warn"
                          title={resource.extractionError || 'Texte non extrait'}
                        >
                          Sans texte extrait
                        </span>
                      ) : null}
                    </span>
                  </span>
                </Link>
                <ActionMenu
                  label={`Actions pour ${resource.title}`}
                  items={[
                    {
                      label: 'Modifier',
                      icon: Pencil,
                      onSelect: () => ui.openResourceEditModal(resource.id),
                    },
                    {
                      label: 'Monter',
                      icon: ChevronUp,
                      disabled: index === 0 || reorderingResources,
                      onSelect: () => actions.reorderResources(chapter, index, -1),
                    },
                    {
                      label: 'Descendre',
                      icon: ChevronDown,
                      disabled: index === resources.length - 1 || reorderingResources,
                      onSelect: () => actions.reorderResources(chapter, index, 1),
                    },
                    {
                      label: 'Supprimer',
                      icon: Trash2,
                      danger: true,
                      onSelect: () => actions.confirmDeleteResource(resource),
                    },
                  ]}
                />
              </li>
            );
          })}
        </ul>
      )}
    </PageContainer>
  );
}

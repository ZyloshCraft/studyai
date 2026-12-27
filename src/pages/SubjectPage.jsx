import { BookOpen, ChevronDown, ChevronUp, FolderPlus, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { Link, useRouter } from '../lib/router.jsx';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useLibraryActions } from '../hooks/useLibraryActions.js';
import { LibraryFallback, PageContainer } from '../components/Page.jsx';
import { EmptyState } from '../components/States.jsx';
import { ActionMenu } from '../components/ActionMenu.jsx';
import { resourceTypeIcon } from '../components/ResourceTypeBadge.jsx';
import { findSubject } from '../lib/library.js';
import { resourceTypeMeta } from '../lib/constants.js';
import { formatDate, pluralize } from '../lib/format.js';

export function SubjectPage() {
  const { route } = useRouter();
  const { subjects, status } = useLibrary();
  const ui = useUi();
  const actions = useLibraryActions();

  if (subjects.length === 0 && (status === 'loading' || status === 'error')) {
    return <LibraryFallback />;
  }

  const subject = findSubject(subjects, route.id);
  if (!subject) {
    return (
      <PageContainer>
        <EmptyState
          icon={FolderPlus}
          title="Cette matière n’existe pas ou a été supprimée"
          description="Revenez au tableau de bord pour retrouver votre bibliothèque."
        >
          <Link to="/" className="btn btn-primary">
            Retour au tableau de bord
          </Link>
        </EmptyState>
      </PageContainer>
    );
  }

  const chapters = subject.chapters ?? [];
  const resourceCount = chapters.reduce((total, chapter) => total + (chapter.resources?.length ?? 0), 0);
  const reorderingChapters = actions.reordering === `chapters:${subject.id}`;

  return (
    <PageContainer>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3 sm:mb-6 sm:gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl leading-tight font-medium break-words text-fg sm:text-4xl">
            {subject.name}
          </h1>
          <p className="mt-1 text-dense text-muted sm:mt-1.5">
            {pluralize(chapters.length, 'chapitre')} · {pluralize(resourceCount, 'ressource')}
          </p>
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <button
            type="button"
            className="btn btn-primary flex-1 sm:flex-none"
            onClick={() => ui.openChapterModal({ subjectId: subject.id })}
          >
            <Plus size={16} aria-hidden="true" />
            Nouveau chapitre
          </button>
          <ActionMenu
            label={`Actions pour ${subject.name}`}
            items={[
              {
                label: 'Renommer',
                icon: Pencil,
                onSelect: () => ui.openSubjectModal(subject),
              },
              {
                label: 'Supprimer',
                icon: Trash2,
                danger: true,
                onSelect: () => actions.confirmDeleteSubject(subject),
              },
            ]}
          />
        </div>
      </header>

      {chapters.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title="Découpez cette matière en chapitres"
          description="Un chapitre regroupe les cours, exercices et fiches d’un même thème."
        >
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => ui.openChapterModal({ subjectId: subject.id })}
          >
            <Plus size={16} aria-hidden="true" />
            Créer un chapitre
          </button>
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {chapters.map((chapter, index) => {
            const resources = chapter.resources ?? [];
            return (
              <li key={chapter.id} className="panel">
                <div className="flex items-center gap-1.5 border-b border-line px-3 py-3 sm:gap-2 sm:px-4">
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/chapters/${chapter.id}`}
                      className="block truncate py-0.5 font-display text-lg leading-snug font-medium text-fg transition-colors hover:text-accent sm:text-xl"
                      title={chapter.title}
                    >
                      {chapter.title}
                    </Link>
                    <p className="mt-0.5 text-xs text-dim">
                      {pluralize(resources.length, 'ressource')} · modifié le {formatDate(chapter.updatedAt)}
                    </p>
                  </div>
                  {resources.length > 0 ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => ui.openImportModal({ chapterId: chapter.id })}
                      title={`Importer une ressource dans ${chapter.title}`}
                    >
                      <Upload size={16} aria-hidden="true" />
                      Importer
                    </button>
                  ) : null}
                  <ActionMenu
                    label={`Actions pour ${chapter.title}`}
                    items={[
                      {
                        label: 'Modifier',
                        icon: Pencil,
                        onSelect: () => ui.openChapterModal({ subjectId: subject.id, chapter }),
                      },
                      {
                        label: 'Monter',
                        icon: ChevronUp,
                        disabled: index === 0 || reorderingChapters,
                        onSelect: () => actions.reorderChapters(subject, index, -1),
                      },
                      {
                        label: 'Descendre',
                        icon: ChevronDown,
                        disabled: index === chapters.length - 1 || reorderingChapters,
                        onSelect: () => actions.reorderChapters(subject, index, 1),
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

                {resources.length > 0 ? (
                  <ul className="divide-y divide-line">
                    {resources.map((resource) => {
                      const Icon = resourceTypeIcon(resource.type);
                      return (
                        <li key={resource.id}>
                          <Link
                            to={`/resources/${resource.id}`}
                            className="group flex min-h-12 items-center gap-2.5 px-3 py-2.5 transition-colors hover:bg-surface/60 sm:px-4"
                            title={resource.title}
                          >
                            <Icon
                              size={16}
                              className="shrink-0 text-dim transition-colors group-hover:text-accent"
                              aria-hidden="true"
                            />
                            <span className="min-w-0 flex-1 truncate text-dense text-fg transition-colors group-hover:text-accent">
                              {resource.title}
                            </span>
                            {resource.extractionStatus === 'error' ? (
                              <span
                                className="chip chip-warn hidden shrink-0 sm:inline-flex"
                                title={resource.extractionError || 'Texte non extrait'}
                              >
                                Sans texte
                              </span>
                            ) : null}
                            <span className="hidden shrink-0 text-xs text-dim sm:inline">
                              {resourceTypeMeta(resource.type).short}
                            </span>
                            <span className="hidden w-24 shrink-0 text-right text-xs text-dim md:inline">
                              {formatDate(resource.updatedAt)}
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
                    <span className="text-xs text-dim">Aucune ressource dans ce chapitre.</span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => ui.openImportModal({ chapterId: chapter.id })}
                    >
                      <Upload size={16} aria-hidden="true" />
                      Importer une ressource
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </PageContainer>
  );
}

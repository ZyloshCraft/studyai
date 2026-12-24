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
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight break-words text-fg sm:text-3xl">
            {subject.name}
          </h1>
          <p className="mt-1.5 text-[13px] text-muted">
            {pluralize(chapters.length, 'chapitre')} · {pluralize(resourceCount, 'ressource')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => ui.openChapterModal({ subjectId: subject.id })}
          >
            <Plus size={15} aria-hidden="true" />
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
            <Plus size={15} aria-hidden="true" />
            Créer un chapitre
          </button>
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {chapters.map((chapter, index) => {
            const resources = chapter.resources ?? [];
            return (
              <li key={chapter.id} className="panel">
                <div className="flex items-center gap-2 border-b border-line px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/chapters/${chapter.id}`}
                      className="block truncate text-[14.5px] font-semibold tracking-tight text-fg transition-colors hover:text-accent"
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
                      <Upload size={13} aria-hidden="true" />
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
                        <li
                          key={resource.id}
                          className="flex items-center gap-2.5 px-4 py-2.5 transition-colors hover:bg-surface/60"
                        >
                          <Icon size={14} className="shrink-0 text-dim" aria-hidden="true" />
                          <Link
                            to={`/resources/${resource.id}`}
                            className="min-w-0 flex-1 truncate text-[13px] text-fg transition-colors hover:text-accent"
                            title={resource.title}
                          >
                            {resource.title}
                          </Link>
                          {resource.extractionStatus === 'error' ? (
                            <span
                              className="chip chip-warn hidden shrink-0 sm:inline-flex"
                              title={resource.extractionError || 'Texte non extrait'}
                            >
                              Sans texte
                            </span>
                          ) : null}
                          <span className="hidden shrink-0 text-[11.5px] text-dim sm:inline">
                            {resourceTypeMeta(resource.type).short}
                          </span>
                          <span className="hidden w-24 shrink-0 text-right text-[11.5px] text-dim md:inline">
                            {formatDate(resource.updatedAt)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                    <span className="text-xs text-dim">Aucune ressource dans ce chapitre.</span>
                    <button
                      type="button"
                      className="text-xs font-medium text-accent transition-colors hover:text-accent-strong"
                      onClick={() => ui.openImportModal({ chapterId: chapter.id })}
                    >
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

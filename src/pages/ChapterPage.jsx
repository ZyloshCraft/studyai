import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  FilePlus2,
  Pencil,
  Plus,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import { Link, useRouter } from '../lib/router.jsx';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useLibraryActions } from '../hooks/useLibraryActions.js';
import { LibraryFallback, PageContainer } from '../components/Page.jsx';
import { EmptyState } from '../components/States.jsx';
import { ActionMenu } from '../components/ActionMenu.jsx';
import { PushedBar } from '../components/PageHeader.jsx';
import { resourceTypeIcon } from '../components/ResourceTypeBadge.jsx';
import { findChapter } from '../lib/library.js';
import { resourceTypeMeta } from '../lib/constants.js';
import { formatDate, pluralize } from '../lib/format.js';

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
      <PageContainer variant="pushed" innerClassName="max-w-3xl">
        <PushedBar fallback="/" />
        <EmptyState
          icon={BookOpen}
          title="Ce chapitre n’existe pas ou a été supprimé"
          description="Il a peut-être été déplacé dans la corbeille : restaurez-le depuis Réglages › Corbeille, ou revenez à l’accueil pour retrouver la bibliothèque."
        >
          <Link to="/" className="btn btn-primary">
            Retour à l’accueil
          </Link>
          <Link to="/settings?tab=trash" className="btn">
            Ouvrir la corbeille
          </Link>
        </EmptyState>
      </PageContainer>
    );
  }

  const { subject, chapter } = found;
  const resources = chapter.resources ?? [];
  const reorderingResources = actions.reordering === `resources:${chapter.id}`;

  return (
    <PageContainer variant="pushed" innerClassName="max-w-3xl">
      <PushedBar
        fallback={`/subjects/${subject.id}`}
        backLabel={`Retour à ${subject.name}`}
        actions={
          <>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => ui.openImportModal({ chapterId: chapter.id })}
              title="Importer une ressource"
            >
              <Plus size={16} aria-hidden="true" />
              Importer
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
          </>
        }
      />

      <header className="mb-5 sm:mb-6">
        <h1 className="page-title break-words">{chapter.title}</h1>
        <p className="mt-1 text-dense text-muted">{pluralize(resources.length, 'ressource')}</p>
      </header>

      {resources.length === 0 ? (
        <div className="rounded-xl border border-line bg-panel px-5 py-8 text-center">
          <FilePlus2 size={20} className="mx-auto text-accent" aria-hidden="true" />
          <p className="mt-3 text-sm text-muted">
            Aucune ressource dans ce chapitre. Importez un PDF, un Markdown, une image ou un texte collé.
          </p>
          <button
            type="button"
            className="btn btn-primary mt-4 w-full sm:w-auto"
            onClick={() => ui.openImportModal({ chapterId: chapter.id })}
          >
            <Upload size={16} aria-hidden="true" />
            Importer une ressource
          </button>
        </div>
      ) : (
        <>
          <button
            type="button"
            className="btn btn-primary btn-hero w-full"
            onClick={() => ui.openPractice({ chapterId: chapter.id })}
          >
            <Zap size={18} aria-hidden="true" />
            S’entraîner
          </button>

          <ul className="mt-5 divide-y divide-line border-y border-line sm:mt-6">
            {resources.map((resource, index) => {
              const Icon = resourceTypeIcon(resource.type);
              return (
                <li key={resource.id} className="flex items-center gap-1 py-0.5">
                  <Link
                    to={`/resources/${resource.id}`}
                    className="group flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-surface/60"
                    title={resource.title}
                  >
                    <Icon size={18} className="shrink-0 text-dim transition-colors group-hover:text-accent" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-fg transition-colors group-hover:text-accent">
                        {resource.title}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-dim">
                        {resourceTypeMeta(resource.type).label} · {formatDate(resource.updatedAt)}
                        {resource.extractionStatus === 'error' ? ' · sans texte extrait' : ''}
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
        </>
      )}
    </PageContainer>
  );
}

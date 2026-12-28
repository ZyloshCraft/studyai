import { BookOpen, ChevronDown, ChevronRight, ChevronUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { Link, useRouter } from '../lib/router.jsx';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useLibraryActions } from '../hooks/useLibraryActions.js';
import { LibraryFallback, PageContainer } from '../components/Page.jsx';
import { EmptyState } from '../components/States.jsx';
import { ActionMenu } from '../components/ActionMenu.jsx';
import { PushedBar } from '../components/PageHeader.jsx';
import { findSubject } from '../lib/library.js';
import { pluralize } from '../lib/format.js';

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
      <PageContainer variant="pushed" innerClassName="max-w-3xl">
        <PushedBar fallback="/" />
        <EmptyState
          icon={BookOpen}
          title="Cette matière n’existe pas ou a été supprimée"
          description="Elle a peut-être été déplacée dans la corbeille : restaurez-la depuis Réglages › Corbeille, ou revenez à l’accueil pour retrouver votre bibliothèque."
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

  const chapters = subject.chapters ?? [];
  const resourceCount = chapters.reduce((total, chapter) => total + (chapter.resources?.length ?? 0), 0);
  const reorderingChapters = actions.reordering === `chapters:${subject.id}`;

  return (
    <PageContainer variant="pushed" innerClassName="max-w-3xl">
      <PushedBar
        fallback="/"
        actions={
          <>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => ui.openChapterModal({ subjectId: subject.id })}
              title="Nouveau chapitre"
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
          </>
        }
      />

      <header className="mb-5 sm:mb-6">
        <h1 className="page-title break-words">{subject.name}</h1>
        <p className="mt-1 text-dense text-muted">
          {pluralize(chapters.length, 'chapitre')} · {pluralize(resourceCount, 'ressource')}
        </p>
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
        <ul className="divide-y divide-line border-y border-line">
          {chapters.map((chapter, index) => {
            const resources = chapter.resources ?? [];
            return (
              <li key={chapter.id} className="flex items-center gap-1 py-0.5">
                <Link
                  to={`/chapters/${chapter.id}`}
                  className="group flex min-h-14 min-w-0 flex-1 items-center justify-between gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-surface/60"
                  title={chapter.title}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[0.95rem] font-medium text-fg group-hover:text-accent">
                      {chapter.title}
                    </span>
                    <span className="mt-0.5 block text-xs text-dim">
                      {pluralize(resources.length, 'ressource')}
                    </span>
                  </span>
                  <ChevronRight
                    size={16}
                    className="shrink-0 text-dim transition-colors group-hover:text-accent"
                    aria-hidden="true"
                  />
                </Link>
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
              </li>
            );
          })}
        </ul>
      )}
    </PageContainer>
  );
}

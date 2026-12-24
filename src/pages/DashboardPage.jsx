import { useMemo } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  FolderPlus,
  Library,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { Link } from '../lib/router.jsx';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useLibraryActions } from '../hooks/useLibraryActions.js';
import { LibraryFallback, PageContainer } from '../components/Page.jsx';
import { EmptyState } from '../components/States.jsx';
import { ActionMenu } from '../components/ActionMenu.jsx';
import { resourceTypeIcon } from '../components/ResourceTypeBadge.jsx';
import { flattenLibrary, libraryStats } from '../lib/library.js';
import { formatNumber, pluralize } from '../lib/format.js';

function StatCard({ label, value }) {
  return (
    <div className="panel px-4 py-3.5">
      <p className="text-[12px] font-medium text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight text-fg">{formatNumber(value)}</p>
    </div>
  );
}

export function DashboardPage() {
  const { subjects, status } = useLibrary();
  const ui = useUi();
  const actions = useLibraryActions();

  const stats = useMemo(() => libraryStats(subjects), [subjects]);
  const recent = useMemo(() => {
    const { resources } = flattenLibrary(subjects);
    return [...resources]
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, 4);
  }, [subjects]);

  if (subjects.length === 0 && (status === 'loading' || status === 'error')) {
    return <LibraryFallback />;
  }

  const reorderingSubjects = actions.reordering === 'subjects';

  return (
    <PageContainer>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-fg sm:text-3xl">Tableau de bord</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">
            Vos cours, exercices et fiches, révisés avec un tuteur IA local.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" onClick={() => ui.openSubjectModal()}>
            <FolderPlus size={15} aria-hidden="true" />
            Nouvelle matière
          </button>
          <button type="button" className="btn" onClick={() => ui.openImportModal()}>
            <Upload size={15} aria-hidden="true" />
            Importer
          </button>
        </div>
      </header>

      <section aria-label="Statistiques" className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Matières" value={stats.subjects} />
        <StatCard label="Chapitres" value={stats.chapters} />
        <StatCard label="Ressources" value={stats.resources} />
        <StatCard label="Extraits indexés" value={stats.chunks} />
      </section>

      <div className="mt-7 grid gap-7 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <section aria-label="Matières">
          <h2 className="mb-3 text-sm font-semibold tracking-tight text-fg">Matières</h2>

          {subjects.length === 0 ? (
            <EmptyState
              icon={Library}
              title="Commencez par une matière"
              description="Créez une matière, ajoutez-y des chapitres, puis importez cours, exercices ou fiches."
            >
              <button type="button" className="btn btn-primary" onClick={() => ui.openSubjectModal()}>
                <FolderPlus size={15} aria-hidden="true" />
                Nouvelle matière
              </button>
            </EmptyState>
          ) : (
            <ul className="space-y-3">
              {subjects.map((subject, index) => {
                const chapters = subject.chapters ?? [];
                const resourceCount = chapters.reduce(
                  (total, chapter) => total + (chapter.resources?.length ?? 0),
                  0,
                );
                return (
                  <li key={subject.id} className="panel">
                    <div className="flex items-center gap-2 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <Link
                          to={`/subjects/${subject.id}`}
                          className="block truncate text-[14.5px] font-semibold tracking-tight text-fg transition-colors hover:text-accent"
                          title={subject.name}
                        >
                          {subject.name}
                        </Link>
                        <p className="mt-0.5 text-xs text-dim">
                          {pluralize(chapters.length, 'chapitre')} · {pluralize(resourceCount, 'ressource')}
                        </p>
                      </div>
                      {chapters.length > 0 ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => ui.openChapterModal({ subjectId: subject.id })}
                          title={`Nouveau chapitre dans ${subject.name}`}
                        >
                          <Plus size={13} aria-hidden="true" />
                          Chapitre
                        </button>
                      ) : null}
                      <ActionMenu
                        label={`Actions pour ${subject.name}`}
                        items={[
                          {
                            label: 'Renommer',
                            icon: Pencil,
                            onSelect: () => ui.openSubjectModal(subject),
                          },
                          {
                            label: 'Monter',
                            icon: ChevronUp,
                            disabled: index === 0 || reorderingSubjects,
                            onSelect: () => actions.reorderSubjects(index, -1),
                          },
                          {
                            label: 'Descendre',
                            icon: ChevronDown,
                            disabled: index === subjects.length - 1 || reorderingSubjects,
                            onSelect: () => actions.reorderSubjects(index, 1),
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

                    {chapters.length > 0 ? (
                      <ul className="border-t border-line px-4 py-1.5">
                        {chapters.slice(0, 3).map((chapter) => (
                          <li key={chapter.id}>
                            <Link
                              to={`/chapters/${chapter.id}`}
                              className="flex items-center justify-between gap-3 rounded-lg py-1.5 text-[13px] text-muted transition-colors hover:text-accent"
                              title={chapter.title}
                            >
                              <span className="truncate">{chapter.title}</span>
                              <span className="shrink-0 text-[11px] tabular-nums text-dim">
                                {(chapter.resources ?? []).length}
                              </span>
                            </Link>
                          </li>
                        ))}
                        {chapters.length > 3 ? (
                          <li>
                            <Link
                              to={`/subjects/${subject.id}`}
                              className="inline-flex py-1.5 text-xs font-medium text-accent hover:text-accent-strong"
                            >
                              + {chapters.length - 3} autre{chapters.length - 3 > 1 ? 's' : ''} chapitre
                              {chapters.length - 3 > 1 ? 's' : ''}
                            </Link>
                          </li>
                        ) : null}
                      </ul>
                    ) : (
                      <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2">
                        <span className="text-xs text-dim">Aucun chapitre</span>
                        <button
                          type="button"
                          className="text-xs font-medium text-accent transition-colors hover:text-accent-strong"
                          onClick={() => ui.openChapterModal({ subjectId: subject.id })}
                        >
                          Ajouter un chapitre
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-label="Dernières ressources" className="panel h-fit">
          <header className="flex items-center gap-2 border-b border-line px-4 py-2.5">
            <BookOpen size={14} className="text-accent" aria-hidden="true" />
            <h2 className="text-sm font-semibold tracking-tight text-fg">Dernières ressources</h2>
          </header>
          {recent.length === 0 ? (
            <p className="px-4 py-4 text-xs leading-relaxed text-muted">
              Aucune ressource importée pour l’instant.
            </p>
          ) : (
            <ul className="p-1.5">
              {recent.map((resource) => {
                const Icon = resourceTypeIcon(resource.type);
                return (
                  <li key={resource.id}>
                    <Link
                      to={`/resources/${resource.id}`}
                      className="group flex items-start gap-2.5 rounded-lg px-2.5 py-2 transition-colors hover:bg-surface"
                    >
                      <Icon
                        size={14}
                        className="mt-0.5 shrink-0 text-dim group-hover:text-accent"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-fg group-hover:text-accent">
                          {resource.title}
                        </span>
                        <span className="mt-0.5 block truncate text-[11.5px] text-dim">
                          {resource.subject.name} · {resource.chapter.title}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </PageContainer>
  );
}

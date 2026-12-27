import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Code2,
  Eye,
  FolderPlus,
  Library,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { Link } from '../lib/router.jsx';
import { api } from '../lib/api.js';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useLibraryActions } from '../hooks/useLibraryActions.js';
import { LibraryFallback, PageContainer } from '../components/Page.jsx';
import { EmptyState } from '../components/States.jsx';
import { ActionMenu } from '../components/ActionMenu.jsx';
import { MarkdownView } from '../components/MarkdownView.jsx';
import { ReviewPlanCard } from '../components/ReviewPlanCard.jsx';
import { resourceTypeIcon } from '../components/ResourceTypeBadge.jsx';
import { flattenLibrary, libraryStats } from '../lib/library.js';
import { formatNumber, pluralize } from '../lib/format.js';

const PREVIEW_CHARS = 700;

function excerpt(text, max = PREVIEW_CHARS) {
  const value = typeof text === 'string' ? text.replace(/\r\n/g, '\n').trim() : '';
  if (!value) return '';
  if (value.length <= max) return value;
  const slice = value.slice(0, max);
  const minimum = Math.floor(max * 0.55);
  const breakAt = Math.max(slice.lastIndexOf('\n\n'), slice.lastIndexOf('\n'));
  const cut = breakAt >= minimum ? slice.slice(0, breakAt) : slice;
  return `${cut.trimEnd()}…`;
}

function ReaderPreview({ selected, version }) {
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    if (!selected) {
      setPreview(null);
      return undefined;
    }
    let cancelled = false;
    api
      .getResource(selected.id)
      .then((resource) => {
        if (cancelled) return;
        setPreview({ id: selected.id, resource, subject: selected.subject, chapter: selected.chapter });
      })
      .catch(() => {
        if (cancelled) return;
        setPreview((previous) => (previous?.id === selected.id ? previous : null));
      });
    return () => {
      cancelled = true;
    };
  }, [selected, version]);

  if (!preview?.resource) return null;

  const { resource, subject, chapter } = preview;
  const formatted =
    resource.formatStatus === 'ready' && typeof resource.formattedContent === 'string' && resource.formattedContent.trim()
      ? resource.formattedContent
      : null;
  const rendered = excerpt(formatted ?? resource.content);
  const source = excerpt(resource.content);

  return (
    <section aria-label="Aperçu du lecteur" className="panel mt-8 hidden overflow-hidden lg:block">
      <div className="flex flex-wrap items-end justify-between gap-3 px-5 pt-5 pb-4">
        <div className="min-w-0">
          <p className="kicker">
            <BookOpen size={16} aria-hidden="true" />
            Aperçu du lecteur
          </p>
          <h2 className="mt-1.5 truncate font-display text-2xl leading-tight font-medium text-fg">
            {resource.title}
          </h2>
          <p className="mt-1 truncate text-xs text-muted">
            {subject.name} · {chapter.title}
            {formatted ? ' · version mise en forme' : ' · texte source'}
          </p>
        </div>
        <Link to={`/resources/${resource.id}`} className="btn btn-sm shrink-0">
          Ouvrir le lecteur
          <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </div>

      <div className="grid border-t border-line lg:grid-cols-2">
        <div className="border-b border-line lg:border-r lg:border-b-0">
          <div className="flex items-center gap-2 border-b border-line bg-surface/60 px-4 py-2.5">
            <Eye size={16} className="text-accent" aria-hidden="true" />
            <span className="text-xs font-medium text-muted">Rendu</span>
          </div>
          <div className="h-72 overflow-hidden px-5 py-4">
            {rendered ? (
              <MarkdownView content={rendered} className="margin-rule prose-preview" />
            ) : (
              <p className="text-sm text-dim">Cette ressource ne contient pas de texte lisible.</p>
            )}
          </div>
        </div>

        <div>
          <div className="flex items-center gap-2 border-b border-line bg-surface/60 px-4 py-2.5">
            <Code2 size={16} className="text-accent" aria-hidden="true" />
            <span className="text-xs font-medium text-muted">Source</span>
          </div>
          <div className="h-72 overflow-hidden px-5 py-4">
            {source ? (
              <pre className="font-mono text-xs leading-relaxed break-words whitespace-pre-wrap text-muted">
                {source}
              </pre>
            ) : (
              <p className="text-sm text-dim">Aucun texte source.</p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export function DashboardPage() {
  const { subjects, status, version } = useLibrary();
  const ui = useUi();
  const actions = useLibraryActions();

  const stats = useMemo(() => libraryStats(subjects), [subjects]);

  const { recent, previewSource } = useMemo(() => {
    const { resources } = flattenLibrary(subjects);
    const sorted = [...resources].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    );
    const readable = sorted.filter((resource) => (resource.charCount ?? 0) > 0);
    const formatted = readable.find(
      (resource) => resource.formatStatus === 'ready' && (resource.formattedCharCount ?? 0) > 0,
    );
    return {
      recent: sorted.slice(0, 4),
      previewSource: formatted ?? readable[0] ?? null,
    };
  }, [subjects]);

  if (subjects.length === 0 && (status === 'loading' || status === 'error')) {
    return <LibraryFallback />;
  }

  const reorderingSubjects = actions.reordering === 'subjects';

  return (
    <PageContainer innerClassName="max-w-7xl">
      <header>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-display text-2xl leading-tight font-medium text-fg sm:text-4xl">
              Tableau de bord
            </h1>
            <p className="mt-1 text-sm leading-relaxed text-muted">
              Vos cours et fiches, prêts à réviser.
            </p>
          </div>
          <div className="flex w-full gap-2 sm:w-auto">
            <button
              type="button"
              className="btn btn-primary flex-1 sm:flex-none"
              onClick={() => ui.openImportModal()}
            >
              <Upload size={16} aria-hidden="true" />
              Importer
            </button>
            <button
              type="button"
              className="btn btn-ghost flex-1 sm:flex-none"
              onClick={() => ui.openSubjectModal()}
            >
              <FolderPlus size={16} aria-hidden="true" />
              Nouvelle matière
            </button>
          </div>
        </div>

        <p aria-label="Statistiques de la bibliothèque" className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-dim">
          <span>
            <span className="font-medium text-fg tabular-nums">{formatNumber(stats.subjects)}</span>{' '}
            {stats.subjects > 1 ? 'matières' : 'matière'}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <span className="font-medium text-fg tabular-nums">{formatNumber(stats.chapters)}</span>{' '}
            {stats.chapters > 1 ? 'chapitres' : 'chapitre'}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <span className="font-medium text-fg tabular-nums">{formatNumber(stats.resources)}</span>{' '}
            {stats.resources > 1 ? 'ressources' : 'ressource'}
          </span>
        </p>
      </header>

      <ReviewPlanCard version={version} />

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <section aria-label="Matières">
          <h2 className="mb-3 font-display text-2xl leading-snug font-medium text-fg">Matières</h2>

          {subjects.length === 0 ? (
            <EmptyState
              icon={Library}
              title="Commencez par une matière"
              description="Créez une matière, ajoutez un chapitre, puis importez un cours, un exercice ou une fiche."
            >
              <button type="button" className="btn btn-primary" onClick={() => ui.openSubjectModal()}>
                <FolderPlus size={16} aria-hidden="true" />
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
                          className="block truncate py-0.5 font-display text-lg leading-snug font-medium text-fg transition-colors hover:text-accent"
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
                          className="btn btn-ghost btn-sm"
                          onClick={() => ui.openChapterModal({ subjectId: subject.id })}
                          title={`Nouveau chapitre dans ${subject.name}`}
                        >
                          <Plus size={16} aria-hidden="true" />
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
                              className="flex min-h-11 items-center justify-between gap-3 rounded-lg py-2 text-dense text-muted transition-colors hover:text-accent lg:min-h-0 lg:py-1.5"
                              title={chapter.title}
                            >
                              <span className="truncate">{chapter.title}</span>
                              <span className="shrink-0 text-xs tabular-nums text-dim">
                                {(chapter.resources ?? []).length}
                              </span>
                            </Link>
                          </li>
                        ))}
                        {chapters.length > 3 ? (
                          <li>
                            <Link
                              to={`/subjects/${subject.id}`}
                              className="inline-flex min-h-11 items-center py-1.5 text-xs font-medium text-accent hover:text-accent-strong lg:min-h-0"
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
                          className="inline-flex min-h-11 items-center text-xs font-medium text-accent transition-colors hover:text-accent-strong lg:min-h-0"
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
          <header className="flex items-center gap-2 border-b border-line px-4 py-3">
            <BookOpen size={16} className="text-accent" aria-hidden="true" />
            <h2 className="font-display text-lg leading-snug font-medium text-fg">Dernières ressources</h2>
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
                      className="group flex min-h-11 items-start gap-2.5 rounded-lg px-2.5 py-2 transition-colors hover:bg-surface lg:min-h-0"
                    >
                      <Icon
                        size={16}
                        className="mt-0.5 shrink-0 text-dim group-hover:text-accent"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-dense font-medium text-fg group-hover:text-accent">
                          {resource.title}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-dim">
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

      <ReaderPreview selected={previewSource} version={version} />
    </PageContainer>
  );
}

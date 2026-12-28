import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronRight,
  FolderPlus,
  Library,
  Pencil,
  Play,
  Plus,
  Trash2,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { Link } from '../lib/router.jsx';
import { api } from '../lib/api.js';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useGamification } from '../context/GamificationContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useLibraryActions } from '../hooks/useLibraryActions.js';
import { LibraryFallback, PageContainer } from '../components/Page.jsx';
import { EmptyState } from '../components/States.jsx';
import { ActionMenu } from '../components/ActionMenu.jsx';
import { RootHeader } from '../components/PageHeader.jsx';
import { resolveRecents, useRecents } from '../lib/recents.js';
import { formatNumber, pluralize } from '../lib/format.js';

function clampProgress(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.min(1, Math.max(0, numeric));
}

export function DashboardPage() {
  const { subjects, status, version } = useLibrary();
  const { summary: progress } = useGamification();
  const ui = useUi();
  const actions = useLibraryActions();
  const recents = useRecents();
  const [dueCount, setDueCount] = useState(0);

  const lastRead = useMemo(() => {
    const resolved = resolveRecents(recents, subjects);
    return resolved[0] ?? null;
  }, [recents, subjects]);

  // Ligne de révision : uniquement quand des questions sont réellement dues.
  useEffect(() => {
    let cancelled = false;
    api
      .getReviewToday()
      .then((data) => {
        if (cancelled) return;
        const count = Number(data?.summary?.dueCount);
        setDueCount(Number.isFinite(count) && count > 0 ? count : 0);
      })
      .catch(() => {
        if (!cancelled) setDueCount(0);
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  if (subjects.length === 0 && (status === 'loading' || status === 'error')) {
    return <LibraryFallback />;
  }

  const lastReadProgress = lastRead ? clampProgress(lastRead.resource?.readingProgress) : 0;
  const lastReadCompleted = Boolean(lastRead?.resource?.readingCompleted) || lastReadProgress >= 0.95;
  const lastReadPercent = Math.round(lastReadProgress * 100);

  return (
    <PageContainer innerClassName="max-w-3xl">
      <RootHeader
        title="Accueil"
        actions={
          <ActionMenu
            label="Ajouter"
            icon={Plus}
            items={[
              {
                id: 'import',
                label: 'Importer un cours',
                icon: Upload,
                onSelect: () => ui.openImportModal(),
              },
              {
                id: 'subject',
                label: 'Nouvelle matière',
                icon: FolderPlus,
                onSelect: () => ui.openSubjectModal(),
              },
            ]}
          />
        }
      />

      {lastRead ? (
        <section aria-label="Reprendre la lecture" className="mb-4">
          <Link
            to={`/resources/${lastRead.resourceId}`}
            className="group flex items-center gap-3 rounded-xl border border-line bg-panel px-4 py-3.5 transition-colors hover:border-line-strong hover:bg-surface/60"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
              <Play size={16} aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-medium text-accent">Reprendre la lecture</span>
              <span className="mt-0.5 block truncate font-display text-lg leading-snug font-medium text-fg group-hover:text-accent">
                {lastRead.title}
              </span>
              <span className="mt-0.5 block truncate text-xs text-dim">
                {lastRead.subject.name} · {lastRead.chapter.title}
              </span>
              <span className="mt-1.5 flex items-center gap-2">
                {lastReadCompleted ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-ok">
                    <Check size={14} aria-hidden="true" />
                    Terminé
                  </span>
                ) : (
                  <>
                    <span
                      className="h-1 w-16 shrink-0 overflow-hidden rounded-full bg-line"
                      aria-hidden="true"
                    >
                      <span
                        className="block h-full rounded-full bg-accent"
                        style={{ width: `${lastReadPercent}%` }}
                      />
                    </span>
                    <span className="text-xs text-muted tabular-nums">{lastReadPercent} % lu</span>
                  </>
                )}
              </span>
            </span>
            <ChevronRight
              size={18}
              className="shrink-0 text-dim transition-colors group-hover:text-accent"
              aria-hidden="true"
            />
          </Link>
        </section>
      ) : null}

      {dueCount > 0 ? (
        <Link
          to="/review"
          className="group mb-6 flex min-h-12 items-center justify-between gap-3 rounded-xl bg-accent-soft px-4 py-2.5 text-sm font-medium text-accent-strong transition-colors hover:bg-accent-soft/80"
        >
          <span className="min-w-0">
            <span className="marker tabular-nums">{formatNumber(dueCount)}</span>{' '}
            {dueCount > 1 ? 'questions à réviser' : 'question à réviser'}
          </span>
          <ArrowRight
            size={16}
            className="shrink-0 transition-transform group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </Link>
      ) : null}

      <section aria-label="Matières" className="mt-8">
        <h2 className="section-title mb-2">Matières</h2>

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
          <ul className="divide-y divide-line border-y border-line">
            {subjects.map((subject) => {
              const chapters = subject.chapters ?? [];
              const resourceCount = chapters.reduce(
                (total, chapter) => total + (chapter.resources?.length ?? 0),
                0,
              );
              return (
                <li key={subject.id} className="flex items-center gap-1 py-0.5">
                  <Link
                    to={`/subjects/${subject.id}`}
                    className="group flex min-h-16 min-w-0 flex-1 items-center justify-between gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-surface/50"
                    title={subject.name}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[0.95rem] font-medium text-fg group-hover:text-accent">
                        {subject.name}
                      </span>
                      <span className="mt-0.5 block text-xs text-dim">
                        {pluralize(chapters.length, 'chapitre')} · {pluralize(resourceCount, 'ressource')}
                      </span>
                    </span>
                    <ChevronRight
                      size={16}
                      className="shrink-0 text-dim transition-colors group-hover:text-accent"
                      aria-hidden="true"
                    />
                  </Link>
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
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Link
        to="/stats"
        className="mt-8 flex min-h-12 w-full items-center gap-2.5 rounded-xl border border-line bg-panel px-4 py-3 text-sm text-muted transition-colors hover:border-line-strong hover:bg-surface/60"
      >
        <TrendingUp size={16} className="shrink-0 text-accent" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="font-medium text-fg">
            Progrès{progress ? ` · Niveau ${formatNumber(progress.level)}` : ''}
          </span>
          {progress ? (
            <span className="text-dim">
              {' '}
              · {formatNumber(progress.totalXp)} XP
              {progress.streak > 0
                ? ` · série de ${formatNumber(progress.streak)} jour${progress.streak > 1 ? 's' : ''}`
                : ''}
            </span>
          ) : null}
        </span>
        <ChevronRight size={16} className="shrink-0 text-dim" aria-hidden="true" />
      </Link>
    </PageContainer>
  );
}

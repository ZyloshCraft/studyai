import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ChevronRight,
  Flame,
  FolderPlus,
  Library,
  Pencil,
  Play,
  Plus,
  Trash2,
  Trophy,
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
import { Modal } from '../components/Modal.jsx';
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
  const [progressOpen, setProgressOpen] = useState(false);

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

  const progressRatio = progress ? clampProgress(progress.progress) : 0;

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

      {progress ? (
        <button
          type="button"
          onClick={() => setProgressOpen(true)}
          className="mt-8 flex min-h-12 w-full items-center gap-2.5 rounded-xl border border-line bg-panel px-4 py-3 text-left text-sm text-muted transition-colors hover:border-line-strong hover:bg-surface/60"
        >
          <Trophy size={16} className="shrink-0 text-accent" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="font-medium text-fg">Progression · Niveau {formatNumber(progress.level)}</span>
            <span className="text-dim">
              {' '}
              · {formatNumber(progress.totalXp)} XP
              {progress.streak > 0
                ? ` · série de ${formatNumber(progress.streak)} jour${progress.streak > 1 ? 's' : ''}`
                : ''}
            </span>
          </span>
          <ChevronRight size={16} className="shrink-0 text-dim" aria-hidden="true" />
        </button>
      ) : null}

      {progressOpen && progress ? (
        <Modal title="Progression" onClose={() => setProgressOpen(false)} size="sm">
          <div className="space-y-5">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <Trophy size={20} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="font-display text-2xl leading-none font-medium text-fg">
                  Niveau {formatNumber(progress.level)}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {formatNumber(progress.totalXp)} XP au total
                </p>
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted tabular-nums">
                <span>
                  {formatNumber(progress.xpIntoLevel)} / {formatNumber(progress.xpForNextLevel)} XP
                </span>
                <span>
                  {formatNumber(Math.max(0, progress.xpRemaining))} XP avant le niveau suivant
                </span>
              </div>
              <div
                className="mt-2 h-2 w-full overflow-hidden rounded-full bg-line"
                role="progressbar"
                aria-label="Progression vers le niveau suivant"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progressRatio * 100)}
              >
                <div
                  className="h-full origin-left rounded-full bg-accent transition-transform duration-500 ease-paper"
                  style={{ transform: `scaleX(${progressRatio})` }}
                />
              </div>
            </div>

            <div className="flex items-center gap-3 rounded-xl border border-line bg-surface/50 px-4 py-3">
              <Flame
                size={18}
                className={progress.streak > 0 ? 'shrink-0 text-warn' : 'shrink-0 text-dim'}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="text-sm font-medium text-fg">
                  {progress.streak > 0
                    ? `Série de ${formatNumber(progress.streak)} jour${progress.streak > 1 ? 's' : ''}`
                    : 'Aucune série en cours'}
                </p>
                <p className="text-xs text-dim">
                  {progress.streak > 0
                    ? 'Revenez chaque jour pour la prolonger.'
                    : 'Révisez aujourd’hui pour lancer votre série.'}
                </p>
              </div>
            </div>
          </div>
        </Modal>
      ) : null}
    </PageContainer>
  );
}

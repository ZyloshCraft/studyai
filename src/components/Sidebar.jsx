import { useEffect, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Flame,
  Folder,
  LayoutDashboard,
  Pencil,
  Plus,
  Settings,
  Trash2,
  Trophy,
  Upload,
  X,
} from 'lucide-react';
import { Link, useRouter } from '../lib/router.jsx';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useSettings } from '../context/SettingsContext.jsx';
import { useGamification } from '../context/GamificationContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useLibraryActions } from '../hooks/useLibraryActions.js';
import { formatNumber } from '../lib/format.js';
import { resourceTypeIcon } from './ResourceTypeBadge.jsx';

const COLLAPSE_KEY = 'studyai.sidebar.collapsedSubjects';

function readCollapsed() {
  try {
    const raw = window.localStorage.getItem(COLLAPSE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => Number.isInteger(id)) : []);
  } catch {
    return new Set();
  }
}

const ROW_ACTIONS =
  'flex shrink-0 items-center gap-0.5 pr-0.5 transition-opacity lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100';

const ICON_ACTION = 'flex h-6 w-6 items-center justify-center text-dim transition-colors hover:text-accent';
const ICON_DANGER = 'flex h-6 w-6 items-center justify-center text-dim transition-colors hover:text-danger';

function AiFooter() {
  const { ai, status, lastUsage } = useSettings();

  let dot = 'bg-warn';
  let toneClass = 'text-warn';
  let toneLabel = 'À configurer';
  let detail = 'Aucun provider prêt';

  if (status === 'loading' && !ai) {
    dot = 'bg-dim';
    toneClass = 'text-muted';
    toneLabel = 'Chargement';
    detail = 'IA locale';
  } else if (status === 'error' && !ai) {
    dot = 'bg-danger';
    toneClass = 'text-danger';
    toneLabel = 'Hors ligne';
    detail = 'Configuration indisponible';
  } else if (ai) {
    const ready = ai.providerOrder
      .map((id) => ai.providers[id])
      .filter((provider) => provider?.ready);
    if (lastUsage) {
      dot = lastUsage.usedFallback ? 'bg-warn' : 'bg-ok';
      toneClass = lastUsage.usedFallback ? 'text-warn' : 'text-ok';
      toneLabel = lastUsage.usedFallback ? 'Secours' : 'Prête';
      detail = `${lastUsage.providerLabel} · ${lastUsage.model}`;
    } else if (ready.length > 0) {
      dot = 'bg-ok';
      toneClass = 'text-ok';
      toneLabel = 'Prête';
      detail = `${ready[0].label} · ${ready[0].model}`;
    }
  }

  return (
    <Link
      to="/settings"
      className="flex items-center gap-2 text-xs text-muted transition-colors hover:text-fg"
      title={`IA locale — ${detail}`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">IA · {detail}</span>
      <span className={`shrink-0 text-[11px] font-medium ${toneClass}`}>{toneLabel}</span>
    </Link>
  );
}

/** Progression sobre : niveau, barre fine et série de jours, sans popup ni encombrement. */
function GamificationFooter() {
  const { summary, status } = useGamification();

  if (!summary) {
    if (status === 'error') return null;
    return (
      <div aria-hidden="true">
        <div className="flex items-center justify-between gap-2">
          <span className="h-2.5 w-16 animate-pulse rounded-full bg-line" />
          <span className="h-2.5 w-9 animate-pulse rounded-full bg-line" />
        </div>
        <div className="mt-2 h-1 w-full rounded-full bg-line" />
      </div>
    );
  }

  const level = Number.isFinite(summary.level) ? Math.max(1, summary.level) : 1;
  const streak = Number.isFinite(summary.streak) ? Math.max(0, summary.streak) : 0;
  const totalXp = Number.isFinite(summary.totalXp) ? Math.max(0, summary.totalXp) : 0;
  const xpIntoLevel = Number.isFinite(summary.xpIntoLevel) ? Math.max(0, summary.xpIntoLevel) : 0;
  const xpForNextLevel = Number.isFinite(summary.xpForNextLevel) ? Math.max(1, summary.xpForNextLevel) : 1;
  const xpRemaining = Number.isFinite(summary.xpRemaining) ? Math.max(0, summary.xpRemaining) : 0;
  const rawProgress = Number.isFinite(summary.progress) ? summary.progress : 0;
  const percent = Math.round(Math.min(1, Math.max(0, rawProgress)) * 100);
  const streakTitle =
    streak > 0
      ? `Série de ${streak} jour${streak > 1 ? 's' : ''} consécutif${streak > 1 ? 's' : ''}`
      : 'Aucune série en cours — une action aujourd’hui en lance une.';

  return (
    <div role="group" aria-label="Progression de révision">
      <div className="flex items-center justify-between gap-2">
        <span
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted"
          title={`Niveau ${level} · ${formatNumber(totalXp)} XP au total`}
        >
          <Trophy size={11} className="text-accent" aria-hidden="true" />
          Niveau {level}
        </span>
        <span
          className={`inline-flex items-center gap-1 text-xs ${streak > 0 ? 'text-warn' : 'text-dim'}`}
          title={streakTitle}
        >
          <Flame size={11} aria-hidden="true" />
          {streak} j
          <span className="sr-only"> de série</span>
        </span>
      </div>
      <div
        className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-line"
        role="progressbar"
        aria-label={`Progression vers le niveau ${level + 1}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        title={`${formatNumber(xpIntoLevel)} / ${formatNumber(xpForNextLevel)} XP dans le niveau ${level}`}
      >
        <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-1.5 text-[11px] text-dim">
        {formatNumber(totalXp)} XP
        {xpRemaining > 0 ? ` · ${formatNumber(xpRemaining)} XP avant N${level + 1}` : ''}
      </p>
    </div>
  );
}

function SidebarBody({ onNavigate, onClose }) {
  const { subjects, status, reload } = useLibrary();
  const ui = useUi();
  const { route } = useRouter();
  const actions = useLibraryActions();
  const [collapsed, setCollapsed] = useState(readCollapsed);

  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...collapsed]));
    } catch {
      // Le stockage local peut être indisponible (navigation privée) : l'état reste en mémoire.
    }
  }, [collapsed]);

  const toggleSubject = (id) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const navLink = (to, label, Icon, active) => (
    <Link
      to={to}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={`mx-2 flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13.5px] transition-colors ${
        active
          ? 'bg-accent/10 font-semibold text-accent'
          : 'text-muted hover:bg-surface hover:text-fg'
      }`}
    >
      <Icon size={15} className={active ? 'text-accent' : 'text-dim'} aria-hidden="true" />
      {label}
    </Link>
  );

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-panel">
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
        <Link to="/" onClick={onNavigate} className="flex min-w-0 items-center gap-2.5">
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent-solid text-sm font-bold text-white shadow-sm shadow-blue-900/30"
            aria-hidden="true"
          >
            S
          </span>
          <span className="flex min-w-0 items-center">
            <span className="text-[15px] font-semibold tracking-tight text-fg">StudyAI</span>
          </span>
        </Link>
        {onClose ? (
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm"
            onClick={onClose}
            aria-label="Fermer la navigation"
          >
            <X size={16} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <nav aria-label="Navigation principale" className="shrink-0 space-y-0.5 border-b border-line py-2.5">
        {navLink('/', 'Tableau de bord', LayoutDashboard, route.name === 'dashboard')}
        {navLink('/settings', 'Paramètres IA', Settings, route.name === 'settings')}
      </nav>

      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-3 pb-1.5">
          <span className="text-[11.5px] font-medium text-dim">Bibliothèque</span>
          <button
            type="button"
            onClick={() => ui.openSubjectModal()}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-accent-soft hover:text-accent"
            title="Nouvelle matière"
            aria-label="Nouvelle matière"
          >
            <Plus size={13} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {status === 'loading' && subjects.length === 0 ? (
            <p className="px-3 py-3 text-xs text-dim">Chargement de l’arborescence…</p>
          ) : null}

          {status === 'error' && subjects.length === 0 ? (
            <div className="mx-1 rounded-xl border border-danger/25 bg-danger/[0.05] px-3 py-2.5">
              <p className="text-xs text-danger">Bibliothèque indisponible.</p>
              <button type="button" className="btn btn-sm mt-2" onClick={reload}>
                Réessayer
              </button>
            </div>
          ) : null}

          {status === 'ready' && subjects.length === 0 ? (
            <div className="mx-2 rounded-xl border border-dashed border-line-strong px-3 py-4 text-center">
              <p className="text-xs leading-relaxed text-muted">
                Aucune matière pour l’instant. Créez-en une pour commencer.
              </p>
              <button
                type="button"
                className="btn btn-primary btn-sm mt-3"
                onClick={() => ui.openSubjectModal()}
              >
                <Plus size={12} aria-hidden="true" />
                Créer une matière
              </button>
            </div>
          ) : null}

          <ul className="space-y-0.5">
            {subjects.map((subject) => {
              const chapters = subject.chapters ?? [];
              const isCollapsed = collapsed.has(subject.id);
              const subjectActive = route.name === 'subject' && route.id === subject.id;
              const subjectContains =
                subjectActive ||
                (route.name === 'chapter' && chapters.some((chapter) => chapter.id === route.id)) ||
                (route.name === 'resource' &&
                  chapters.some((chapter) => (chapter.resources ?? []).some((resource) => resource.id === route.id)));
              return (
                <li key={subject.id}>
                  <div
                    className={`group mx-1 flex items-center gap-0.5 rounded-lg pr-1 transition-colors ${
                      subjectActive
                        ? 'bg-accent/10'
                        : 'hover:bg-surface'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSubject(subject.id)}
                      className="flex h-7 w-6 shrink-0 items-center justify-center text-dim transition-colors hover:text-fg"
                      aria-label={isCollapsed ? `Déplier ${subject.name}` : `Replier ${subject.name}`}
                      aria-expanded={!isCollapsed}
                      disabled={chapters.length === 0}
                    >
                      {chapters.length === 0 ? (
                        <span className="block h-1 w-1 bg-line-strong" aria-hidden="true" />
                      ) : isCollapsed ? (
                        <ChevronRight size={13} aria-hidden="true" />
                      ) : (
                        <ChevronDown size={13} aria-hidden="true" />
                      )}
                    </button>
                    <Link
                      to={`/subjects/${subject.id}`}
                      onClick={onNavigate}
                      aria-current={subjectActive ? 'page' : undefined}
                      className={`flex min-w-0 flex-1 items-center gap-2 py-1.5 text-[13px] ${
                        subjectContains ? 'font-medium text-fg' : 'text-muted hover:text-fg'
                      }`}
                      title={subject.name}
                    >
                      <Folder
                        size={14}
                        className={`shrink-0 ${subjectActive ? 'text-accent' : 'text-dim'}`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{subject.name}</span>
                    </Link>
                    <div className={ROW_ACTIONS}>
                      <button
                        type="button"
                        className={ICON_ACTION}
                        onClick={() => ui.openChapterModal({ subjectId: subject.id })}
                        title={`Nouveau chapitre dans ${subject.name}`}
                        aria-label={`Nouveau chapitre dans ${subject.name}`}
                      >
                        <Plus size={13} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className={ICON_ACTION}
                        onClick={() => ui.openSubjectModal(subject)}
                        title={`Renommer ${subject.name}`}
                        aria-label={`Renommer ${subject.name}`}
                      >
                        <Pencil size={12} aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {!isCollapsed && chapters.length > 0 ? (
                    <ul className="space-y-0.5">
                      {chapters.map((chapter) => {
                        const resources = chapter.resources ?? [];
                        const chapterActive = route.name === 'chapter' && route.id === chapter.id;
                        const chapterContains =
                          chapterActive ||
                          (route.name === 'resource' && resources.some((resource) => resource.id === route.id));
                        return (
                          <li key={chapter.id}>
                            <div
                              className={`group mx-1 flex items-center gap-0.5 rounded-lg pr-1 pl-4 transition-colors ${
                                chapterActive
                                  ? 'bg-accent/10'
                                  : 'hover:bg-surface'
                              }`}
                            >
                              <Link
                                to={`/chapters/${chapter.id}`}
                                onClick={onNavigate}
                                aria-current={chapterActive ? 'page' : undefined}
                                className={`flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-2 text-[12.5px] ${
                                  chapterContains ? 'font-medium text-fg' : 'text-muted hover:text-fg'
                                }`}
                                title={chapter.title}
                              >
                                <BookOpen
                                  size={13}
                                  className={`shrink-0 ${chapterActive ? 'text-accent' : 'text-dim'}`}
                                  aria-hidden="true"
                                />
                                <span className="truncate">{chapter.title}</span>
                              </Link>
                              <div className={ROW_ACTIONS}>
                                <button
                                  type="button"
                                  className={ICON_ACTION}
                                  onClick={() => ui.openImportModal({ chapterId: chapter.id })}
                                  title={`Importer dans ${chapter.title}`}
                                  aria-label={`Importer une ressource dans ${chapter.title}`}
                                >
                                  <Upload size={12} aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  className={ICON_ACTION}
                                  onClick={() => ui.openChapterModal({ subjectId: subject.id, chapter })}
                                  title={`Modifier ${chapter.title}`}
                                  aria-label={`Modifier le chapitre ${chapter.title}`}
                                >
                                  <Pencil size={12} aria-hidden="true" />
                                </button>
                              </div>
                            </div>

                            {resources.length > 0 ? (
                              <ul className="space-y-0.5 pl-5">
                                {resources.map((resource) => {
                                  const Icon = resourceTypeIcon(resource.type);
                                  const active = route.name === 'resource' && route.id === resource.id;
                                  return (
                                    <li key={resource.id}>
                                      <div
                                        className={`group mx-1 flex items-center gap-0.5 rounded-lg pr-1 transition-colors ${
                                          active
                                            ? 'bg-accent/10'
                                            : 'hover:bg-surface'
                                        }`}
                                      >
                                        <Link
                                          to={`/resources/${resource.id}`}
                                          onClick={onNavigate}
                                          aria-current={active ? 'page' : undefined}
                                          className={`flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-3 text-[12px] ${
                                            active ? 'font-medium text-fg' : 'text-muted hover:text-fg'
                                          }`}
                                          title={resource.title}
                                        >
                                          <Icon
                                            size={12}
                                            className={`shrink-0 ${active ? 'text-accent' : 'text-dim'}`}
                                            aria-hidden="true"
                                          />
                                          <span className="truncate">{resource.title}</span>
                                        </Link>
                                        <div className={ROW_ACTIONS}>
                                          <button
                                            type="button"
                                            className={ICON_ACTION}
                                            onClick={() => ui.openResourceEditModal(resource.id)}
                                            title={`Modifier ${resource.title}`}
                                            aria-label={`Modifier la ressource ${resource.title}`}
                                          >
                                            <Pencil size={11} aria-hidden="true" />
                                          </button>
                                          <button
                                            type="button"
                                            className={ICON_DANGER}
                                            onClick={() => actions.confirmDeleteResource(resource)}
                                            title={`Supprimer ${resource.title}`}
                                            aria-label={`Supprimer la ressource ${resource.title}`}
                                          >
                                            <Trash2 size={11} aria-hidden="true" />
                                          </button>
                                        </div>
                                      </div>
                                    </li>
                                  );
                                })}
                              </ul>
                            ) : (
                              <div className="pl-7">
                                <button
                                  type="button"
                                  onClick={() => ui.openImportModal({ chapterId: chapter.id })}
                                  className="py-1 text-[11px] text-dim transition-colors hover:text-accent"
                                >
                                  + Importer une ressource
                                </button>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}

                  {!isCollapsed && chapters.length === 0 ? (
                    <div className="pl-7">
                      <button
                        type="button"
                        onClick={() => ui.openChapterModal({ subjectId: subject.id })}
                        className="py-1 text-[11px] text-dim transition-colors hover:text-accent"
                      >
                        + Ajouter un chapitre
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      <div className="flex shrink-0 flex-col gap-2.5 border-t border-line px-4 py-3">
        <GamificationFooter />
        <AiFooter />
      </div>
    </div>
  );
}

/** Barre latérale desktop + tiroir mobile (même contenu). */
export function Sidebar() {
  const ui = useUi();
  const { pathname } = useRouter();
  const { sidebarOpen, setSidebarOpen } = ui;

  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname, setSidebarOpen]);

  useEffect(() => {
    if (!sidebarOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidebarOpen, setSidebarOpen]);

  return (
    <>
      <aside className="hidden h-full w-72 shrink-0 border-r border-line lg:flex" aria-label="Bibliothèque">
        <SidebarBody />
      </aside>

      {sidebarOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div
            className="anim-fade absolute inset-0 bg-slate-900/40 backdrop-blur-[2px]"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <div className="anim-slide-in relative flex h-full w-[min(20rem,88vw)] flex-col border-r border-line-strong bg-panel shadow-2xl shadow-slate-900/20">
            <SidebarBody onNavigate={() => setSidebarOpen(false)} onClose={() => setSidebarOpen(false)} />
          </div>
        </div>
      ) : null}
    </>
  );
}

import { useEffect, useMemo, useRef } from 'react';
import { ArrowRight, Brain, LayoutDashboard, Search, Settings, TrendingUp, X } from 'lucide-react';
import { Link, useRouter } from '../lib/router.jsx';
import { BrandMark } from './BrandMark.jsx';
import { resourceTypeIcon } from './ResourceTypeBadge.jsx';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useSettings } from '../context/SettingsContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useDragDismiss } from '../hooks/useDragDismiss.js';
import { resolveRecents, useRecents } from '../lib/recents.js';

const NAV_ITEMS = [
  { to: '/', label: 'Accueil', icon: LayoutDashboard, match: 'dashboard' },
  { to: '/review', label: 'Réviser', icon: Brain, match: 'review' },
  { to: '/stats', label: 'Progrès', icon: TrendingUp, match: 'stats' },
  { to: '/search', label: 'Recherche', icon: Search, match: 'search' },
  { to: '/settings', label: 'Réglages', icon: Settings, match: 'settings' },
];

function subjectContains(route, subject) {
  if (route.name === 'subject') return route.id === subject.id;
  const chapters = subject.chapters ?? [];
  if (route.name === 'chapter') return chapters.some((chapter) => chapter.id === route.id);
  if (route.name === 'resource') {
    return chapters.some((chapter) => (chapter.resources ?? []).some((resource) => resource.id === route.id));
  }
  return false;
}

function isAiReady(ai) {
  if (!ai || !Array.isArray(ai.providerOrder)) return false;
  return ai.providerOrder.some((id) => ai.providers?.[id]?.ready);
}

function SidebarBody({ onNavigate, onClose }) {
  const { subjects, status, reload } = useLibrary();
  const { ai, status: aiStatus } = useSettings();
  const ui = useUi();
  const { route } = useRouter();
  const recents = useRecents();

  const recentItems = useMemo(() => resolveRecents(recents, subjects).slice(0, 5), [recents, subjects]);

  // Message discret uniquement quand l'IA n'est pas prête (ou que sa configuration est indisponible).
  const showAiWarning =
    !isAiReady(ai) && (aiStatus === 'ready' || aiStatus === 'error' || Boolean(ai));

  const navLink = (item) => {
    const Icon = item.icon;
    const active = route.name === item.match;
    return (
      <Link
        key={item.to}
        to={item.to}
        onClick={onNavigate}
        aria-current={active ? 'page' : undefined}
        className={`flex h-11 items-center gap-2.5 rounded-lg px-3 text-sm transition-colors lg:h-10 ${
          active
            ? 'bg-accent-soft font-medium text-accent'
            : 'text-muted hover:bg-surface hover:text-fg'
        }`}
      >
        <Icon size={17} className={active ? 'text-accent' : 'text-dim'} aria-hidden="true" />
        {item.label}
      </Link>
    );
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-panel">
      <div className="flex min-h-14 shrink-0 items-center justify-between gap-2 px-4 pt-[env(safe-area-inset-top)]">
        <Link to="/" onClick={onNavigate} className="flex min-w-0 items-center gap-2.5 py-2">
          <BrandMark />
          <span className="font-display text-lg leading-none font-medium text-fg">StudyAI</span>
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

      <div className="min-h-0 flex-1 overflow-y-auto pb-3">
        <nav aria-label="Navigation principale" className="px-2 py-2">
          <div className="space-y-0.5">{NAV_ITEMS.map(navLink)}</div>
        </nav>

        {recentItems.length > 0 ? (
          <section aria-labelledby="sidebar-recents" className="mt-2 border-t border-line px-2 pt-3">
            <h2 id="sidebar-recents" className="px-3 pb-1.5 text-xs font-medium text-dim">
              Récents
            </h2>
            <ul className="space-y-0.5">
              {recentItems.map((item) => {
                const Icon = resourceTypeIcon(item.resource.type);
                return (
                  <li key={item.resourceId}>
                    <Link
                      to={`/resources/${item.resourceId}`}
                      onClick={onNavigate}
                      className="flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-1.5 text-dense text-muted transition-colors hover:bg-surface hover:text-fg lg:min-h-10"
                      title={`${item.title} — ${item.subject.name} · ${item.chapter.title}`}
                    >
                      <Icon size={16} className="shrink-0 text-dim" aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{item.title}</span>
                        <span className="mt-0.5 block truncate text-xs text-dim">
                          {item.subject.name} · {item.chapter.title}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        <section aria-labelledby="sidebar-subjects" className="mt-2 border-t border-line px-2 pt-3">
          <h2 id="sidebar-subjects" className="px-3 pb-1.5 text-xs font-medium text-dim">
            Matières
          </h2>

          {status === 'loading' && subjects.length === 0 ? (
            <p className="px-3 py-1 text-xs text-dim">Chargement…</p>
          ) : null}

          {status === 'error' && subjects.length === 0 ? (
            <div className="mx-1 rounded-lg border border-line bg-surface px-3 py-2.5">
              <p className="text-xs text-danger">Bibliothèque indisponible.</p>
              <button type="button" className="btn btn-sm mt-2" onClick={reload}>
                Réessayer
              </button>
            </div>
          ) : null}

          {status === 'ready' && subjects.length === 0 ? (
            <p className="px-3 py-1 text-xs text-dim">Aucune matière pour l’instant.</p>
          ) : null}

          {subjects.length > 0 ? (
            <ul className="space-y-0.5">
              {subjects.map((subject) => {
                const active = subjectContains(route, subject);
                return (
                  <li key={subject.id}>
                    <Link
                      to={`/subjects/${subject.id}`}
                      onClick={onNavigate}
                      aria-current={active ? 'page' : undefined}
                      className={`flex min-h-11 items-center rounded-lg px-3 text-sm transition-colors lg:min-h-10 ${
                        active
                          ? 'bg-accent-soft font-medium text-accent'
                          : 'text-muted hover:bg-surface hover:text-fg'
                      }`}
                      title={subject.name}
                    >
                      <span className="truncate">{subject.name}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : null}

          <Link
            to="/"
            onClick={onNavigate}
            className="mt-1 flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-accent transition-colors hover:bg-surface hover:text-accent-strong lg:min-h-9"
          >
            Toutes les matières
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </section>
      </div>

      {showAiWarning ? (
        <div className="shrink-0 border-t border-line px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <Link
            to="/settings"
            onClick={onNavigate}
            className="flex min-h-11 items-center gap-2 text-xs text-muted transition-colors hover:text-fg lg:min-h-9"
            title="Configurer l’IA dans les réglages"
          >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" aria-hidden="true" />
            <span className="min-w-0 flex-1">IA à configurer</span>
            <ArrowRight size={14} className="shrink-0 text-dim" aria-hidden="true" />
          </Link>
        </div>
      ) : null}
    </div>
  );
}

/** Barre latérale desktop + tiroir mobile (même contenu, fermeture par glissement conservée). */
export function Sidebar() {
  const ui = useUi();
  const { pathname } = useRouter();
  const { sidebarOpen, setSidebarOpen } = ui;
  const panelRef = useRef(null);
  const backdropRef = useRef(null);

  // Glissement vers la gauche sur le tiroir ouvert pour le refermer.
  const drag = useDragDismiss({
    axis: 'x',
    media: '(max-width: 1023px)',
    targetRef: panelRef,
    backdropRef,
    threshold: 84,
    onDismiss: () => setSidebarOpen(false),
  });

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
      <aside
        className="hidden h-full w-[17rem] shrink-0 border-r border-line lg:flex"
        aria-label="Navigation latérale"
      >
        <SidebarBody />
      </aside>

      {sidebarOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div
            ref={backdropRef}
            className="anim-fade absolute inset-0 bg-black/40 backdrop-blur-[2px]"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <div
            ref={panelRef}
            onPointerDown={drag.handlers.onPointerDown}
            className="anim-slide-in drawer-swipe relative flex h-full w-[min(20rem,88vw)] flex-col border-r border-line-strong bg-panel shadow-xl"
          >
            <SidebarBody onNavigate={() => setSidebarOpen(false)} onClose={() => setSidebarOpen(false)} />
          </div>
        </div>
      ) : null}
    </>
  );
}

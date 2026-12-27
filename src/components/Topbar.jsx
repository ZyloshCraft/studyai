import { ChevronRight, Menu, Moon, Search, Sun } from 'lucide-react';
import { Link, useRouter } from '../lib/router.jsx';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { findChapter, findResource, findSubject } from '../lib/library.js';
import { ProviderBadge } from './ProviderBadge.jsx';

function useBreadcrumbs() {
  const { route } = useRouter();
  const { subjects, status } = useLibrary();
  const loading = status === 'loading' && subjects.length === 0;
  const unknown = loading ? 'Chargement…' : 'Introuvable';

  switch (route.name) {
    case 'dashboard':
      return [{ label: 'Tableau de bord' }];
    case 'settings':
      return [{ label: 'Paramètres IA' }];
    case 'search':
      return [{ label: 'Recherche' }];
    case 'review':
      return [{ label: 'Révision guidée' }];
    case 'subject': {
      const subject = findSubject(subjects, route.id);
      return [
        { label: 'Bibliothèque', to: '/' },
        { label: subject ? subject.name : unknown },
      ];
    }
    case 'chapter': {
      const found = findChapter(subjects, route.id);
      if (!found) {
        return [{ label: 'Bibliothèque', to: '/' }, { label: unknown }];
      }
      return [
        { label: found.subject.name, to: `/subjects/${found.subject.id}` },
        { label: found.chapter.title },
      ];
    }
    case 'resource': {
      const found = findResource(subjects, route.id);
      if (!found) {
        return [{ label: 'Bibliothèque', to: '/' }, { label: unknown }];
      }
      return [
        { label: found.subject.name, to: `/subjects/${found.subject.id}` },
        { label: found.chapter.title, to: `/chapters/${found.chapter.id}` },
        { label: found.resource.title },
      ];
    }
    case 'not-found':
      return [{ label: 'Page introuvable' }];
    default:
      return [{ label: 'StudyAI' }];
  }
}

export function Topbar() {
  const ui = useUi();
  const { isDark, toggleTheme } = useTheme();
  const crumbs = useBreadcrumbs();
  const lastIndex = crumbs.length - 1;

  return (
    <header className="topbar-safe flex shrink-0 items-center border-b border-line bg-panel/90 backdrop-blur">
      <div className="flex h-14 w-full items-center gap-2 px-3 sm:gap-3 sm:px-4">
        <button
          type="button"
          className="btn btn-ghost btn-icon shrink-0 lg:hidden"
          onClick={() => ui.setSidebarOpen(true)}
          aria-label="Ouvrir la bibliothèque"
          title="Bibliothèque"
        >
          <Menu size={16} aria-hidden="true" />
        </button>

        <nav aria-label="Fil d’Ariane" className="flex min-w-0 flex-1 items-center gap-1 text-dense">
          {crumbs.map((crumb, index) => {
            const isLast = index === lastIndex;
            return (
              <span
                key={`${crumb.label}-${index}`}
                className={`min-w-0 items-center gap-1 ${isLast ? 'flex flex-1' : 'hidden sm:flex'}`}
              >
                {index > 0 ? (
                  <ChevronRight size={16} className="shrink-0 text-dim" aria-hidden="true" />
                ) : null}
                {crumb.to && !isLast ? (
                  <Link
                    to={crumb.to}
                    className="max-w-[11rem] truncate text-muted transition-colors hover:text-accent lg:max-w-[16rem]"
                  >
                    {crumb.label}
                  </Link>
                ) : (
                  <span
                    key={crumb.label}
                    className={`anim-crumb block truncate ${isLast ? 'font-medium text-fg' : 'text-muted'}`}
                    aria-current={isLast ? 'page' : undefined}
                    title={crumb.label}
                  >
                    {crumb.label}
                  </span>
                )}
              </span>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-1.5">
          <div className="hidden sm:block">
            <ProviderBadge />
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            className="btn btn-ghost btn-icon shrink-0"
            title={isDark ? 'Passer en thème clair' : 'Passer en thème sombre'}
            aria-label={isDark ? 'Passer en thème clair' : 'Passer en thème sombre'}
            aria-pressed={isDark}
          >
            {isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
          </button>
          <button
            type="button"
            onClick={ui.openPalette}
            className="btn btn-ghost hidden shrink-0 items-center gap-2 px-2.5 text-xs font-normal sm:inline-flex"
            title="Ouvrir la palette de commandes (Ctrl+K)"
            aria-label="Ouvrir la palette de commandes"
          >
            <Search size={16} aria-hidden="true" />
            <span className="hidden md:inline">Rechercher</span>
            <kbd className="hidden items-center gap-0.5 rounded-md border border-line bg-surface px-1.5 py-0.5 font-sans text-xs text-dim lg:inline-flex">
              Ctrl K
            </kbd>
          </button>
        </div>
      </div>
    </header>
  );
}

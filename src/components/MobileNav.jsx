import { useCallback } from 'react';
import { Brain, LayoutDashboard, Search, Settings, TrendingUp } from 'lucide-react';
import { Link, useRouter } from '../lib/router.jsx';

const ITEMS = [
  { to: '/', label: 'Accueil', icon: LayoutDashboard, match: 'dashboard' },
  { to: '/review', label: 'Réviser', icon: Brain, match: 'review' },
  { to: '/stats', label: 'Progrès', icon: TrendingUp, match: 'stats' },
  { to: '/search', label: 'Recherche', icon: Search, match: 'search' },
  { to: '/settings', label: 'Réglages', icon: Settings, match: 'settings' },
];

/** Remonte en douceur le conteneur de page lorsque l’onglet actif est retapé. */
function scrollPageToTop() {
  const main = document.getElementById('contenu');
  if (!main) return;
  const reduced =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const scrollers = Array.from(main.querySelectorAll('*')).filter((element) => {
    if (element.scrollTop <= 0) return false;
    const style = window.getComputedStyle(element);
    return (
      (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
      element.scrollHeight > element.clientHeight + 4
    );
  });
  for (const scroller of scrollers) {
    scroller.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  }
}

/** Barre de navigation basse, rendue uniquement sur les cinq pages racines (hors mode concentration). */
export function MobileNav() {
  const { route } = useRouter();
  const activeIndex = ITEMS.findIndex((item) => item.match === route.name);

  const handleTap = useCallback(
    (active) => (event) => {
      if (!active) return;
      event.preventDefault();
      scrollPageToTop();
    },
    [],
  );

  return (
    <nav
      aria-label="Navigation principale"
      className="mobile-nav relative shrink-0 border-t border-line bg-panel/95 backdrop-blur lg:hidden"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 h-0.5 w-1/5 transition-[transform,opacity] duration-300 ease-paper"
        style={{
          transform: `translate3d(${Math.max(activeIndex, 0) * 100}%, 0, 0)`,
          opacity: activeIndex >= 0 ? 1 : 0,
        }}
      >
        <span className="mx-auto block h-0.5 w-10 rounded-full bg-accent" />
      </span>

      <ul className="grid grid-cols-5">
        {ITEMS.map((item, index) => {
          const Icon = item.icon;
          const active = index === activeIndex;
          return (
            <li key={item.to}>
              <Link
                to={item.to}
                aria-current={active ? 'page' : undefined}
                onClick={handleTap(active)}
                className={`mobile-nav-item relative flex min-h-[3.5rem] flex-col items-center justify-center gap-0.5 px-0.5 pt-1.5 pb-1 text-[11px] focus-visible:outline-none ${
                  active ? 'is-active text-accent' : 'text-muted'
                }`}
              >
                <span className="mobile-nav-pill flex h-7 w-11 items-center justify-center rounded-full">
                  <Icon
                    key={active ? 'active' : 'idle'}
                    size={20}
                    strokeWidth={active ? 2.15 : 1.8}
                    className={`mobile-nav-icon ${active ? 'nav-icon-pop' : ''}`}
                    aria-hidden="true"
                  />
                </span>
                <span
                  className={`transition-colors duration-200 ${
                    active ? 'font-semibold text-accent' : 'font-medium text-muted'
                  }`}
                >
                  {item.label}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

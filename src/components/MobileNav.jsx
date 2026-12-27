import { Brain, LayoutDashboard, Search, Settings } from 'lucide-react';
import { Link, useRouter } from '../lib/router.jsx';

const ITEMS = [
  {
    to: '/',
    label: 'Accueil',
    icon: LayoutDashboard,
    match: ['dashboard', 'subject', 'chapter', 'resource'],
  },
  { to: '/review', label: 'Réviser', icon: Brain, match: ['review'] },
  { to: '/search', label: 'Recherche', icon: Search, match: ['search'] },
  { to: '/settings', label: 'Réglages', icon: Settings, match: ['settings'] },
];

/** Barre de navigation basse, réservée au mobile et aux tablettes tactiles. */
export function MobileNav() {
  const { route } = useRouter();

  return (
    <nav
      aria-label="Navigation principale"
      className="mobile-nav shrink-0 border-t border-line bg-panel lg:hidden"
    >
      <ul className="grid grid-cols-4">
        {ITEMS.map((item) => {
          const Icon = item.icon;
          const active = item.match.includes(route.name);
          return (
            <li key={item.to}>
              <Link
                to={item.to}
                aria-current={active ? 'page' : undefined}
                className={`relative flex min-h-[3.25rem] flex-col items-center justify-center gap-0.5 px-1 pt-1.5 pb-1 text-[11px] font-medium transition-colors ${
                  active ? 'text-accent' : 'text-muted hover:text-fg'
                }`}
              >
                <span
                  className={`absolute top-0 h-0.5 w-8 rounded-full bg-accent transition-opacity ${
                    active ? 'opacity-100' : 'opacity-0'
                  }`}
                  aria-hidden="true"
                />
                <Icon size={20} aria-hidden="true" />
                <span>{item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

import { ArrowLeft, Menu } from 'lucide-react';
import { useRouter } from '../lib/router.jsx';
import { useUi } from '../context/UiContext.jsx';

/**
 * Chevron de retour des pages poussées : consomme d'abord un gestionnaire
 * interne (session de révision active), sinon remonte l'historique de
 * l'application, sinon retombe sur `fallback`.
 */
export function BackButton({ fallback = '/', label = 'Retour', className = '' }) {
  const { back } = useRouter();
  const { runBack } = useUi();

  return (
    <button
      type="button"
      onClick={() => {
        if (runBack()) return;
        back(fallback);
      }}
      aria-label={label}
      title={label}
      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-fg transition-colors hover:bg-raised active:scale-95 ${className}`}
    >
      <ArrowLeft size={20} aria-hidden="true" />
    </button>
  );
}

/** En-tête des pages racines : grand titre, bouton tiroir sur mobile, action facultative. */
export function RootHeader({ title, subtitle, actions }) {
  const ui = useUi();

  return (
    <header className="mb-5 flex items-center gap-1 sm:mb-7">
      <button
        type="button"
        className="btn btn-ghost btn-icon -ml-2 shrink-0 lg:hidden"
        onClick={() => ui.setSidebarOpen(true)}
        aria-label="Ouvrir la navigation"
        title="Menu"
      >
        <Menu size={20} aria-hidden="true" />
      </button>
      <div className="min-w-0 flex-1 pl-1 lg:pl-0">
        <h1 className="page-title">{title}</h1>
        {subtitle ? <p className="mt-1 text-dense leading-snug text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
    </header>
  );
}

/**
 * Barre fine et collante des pages poussées : chevron retour, titre optionnel
 * et actions à droite. Elle porte elle-même la marge de sécurité haute.
 */
export function PushedBar({ fallback = '/', backLabel = 'Retour', title, subtitle, actions }) {
  return (
    <div className="sticky top-0 z-20 -mx-4 mb-3 border-b border-line bg-canvas/90 pt-[env(safe-area-inset-top)] pr-2 backdrop-blur sm:-mx-6 sm:mb-5 sm:pr-4">
      <div className="flex min-h-[3.25rem] items-center gap-1 pl-1">
        <BackButton fallback={fallback} label={backLabel} />
        <div className="min-w-0 flex-1 pl-1">
          {title ? (
            <p className="truncate text-[0.95rem] leading-tight font-semibold text-fg">{title}</p>
          ) : null}
          {subtitle ? <p className="mt-0.5 truncate text-xs leading-tight text-dim">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-0.5">{actions}</div> : null}
      </div>
    </div>
  );
}

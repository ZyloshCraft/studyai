import { Activity, CircleDot } from 'lucide-react';
import { Link } from '../lib/router.jsx';
import { useSettings } from '../context/SettingsContext.jsx';

/**
 * Badge du provider IA affiché dans la barre supérieure.
 * Affiche le dernier provider réellement utilisé (avec mention « secours »
 * si bascule), sinon le premier provider prêt.
 */
export function ProviderBadge() {
  const { ai, status, lastUsage } = useSettings();

  if (status === 'loading') {
    return (
      <span className="chip hidden sm:inline-flex" title="Chargement de la configuration IA">
        <CircleDot size={11} className="animate-pulse" aria-hidden="true" />
        IA…
      </span>
    );
  }

  if (status === 'error' || !ai) {
    return (
      <Link
        to="/settings"
        className="chip chip-danger max-w-[9rem] sm:max-w-none"
        title="Configuration IA indisponible"
      >
        <CircleDot size={11} className="shrink-0" aria-hidden="true" />
        <span className="truncate">IA hors ligne</span>
      </Link>
    );
  }

  if (lastUsage) {
    return (
      <Link
        to="/settings"
        className="chip chip-accent min-w-0 max-w-[8.5rem] overflow-hidden sm:max-w-[22rem]"
        title={`Dernier appel IA : ${lastUsage.providerLabel} (${lastUsage.model})`}
      >
        <Activity size={11} className="shrink-0" aria-hidden="true" />
        <span className="truncate">{lastUsage.providerLabel}</span>
        <span className="hidden truncate text-accent/70 md:inline">· {lastUsage.model}</span>
        {lastUsage.usedFallback ? (
          <span className="shrink-0 border border-warn/50 px-1 text-warn">SECOURS</span>
        ) : null}
      </Link>
    );
  }

  const ready = ai.providerOrder
    .map((id) => ai.providers[id])
    .filter((provider) => provider && provider.ready);

  if (ready.length === 0) {
    return (
      <Link
        to="/settings"
        className="chip chip-warn max-w-[9rem] sm:max-w-none"
        title="Aucun provider IA prêt : renseignez les clés dans .env, ajoutez un provider ou activez-en un dans Paramètres IA"
      >
        <CircleDot size={11} className="shrink-0" aria-hidden="true" />
        <span className="truncate">IA à configurer</span>
      </Link>
    );
  }

  const first = ready[0];
  return (
    <Link
      to="/settings"
      className="chip chip-accent min-w-0 max-w-[10rem] overflow-hidden sm:max-w-[22rem]"
      title={`Provider prioritaire prêt : ${first.label} — ${first.model}`}
    >
      <span className="h-1.5 w-1.5 shrink-0 bg-ok" aria-hidden="true" />
      <span className="truncate">Prêt : {first.label}</span>
      <span className="hidden truncate text-accent/70 md:inline">· {first.model}</span>
    </Link>
  );
}

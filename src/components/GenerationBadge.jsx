import { useEffect } from 'react';
import { Activity } from 'lucide-react';
import { useSettings } from '../context/SettingsContext.jsx';

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Badge discret du provider IA réellement employé pour une génération.
 * Signale « Secours » quand un provider de repli a répondu après un échec.
 * `report` (par défaut) met à jour le badge global et le pied de la barre
 * latérale ; le passer à `false` pour les générations relues de l’historique.
 */
export function GenerationBadge({ generation, report = true, className = '' }) {
  const { reportProviderUsage } = useSettings();
  const provider = clean(generation?.provider);
  const providerLabel = clean(generation?.providerLabel) || provider;
  const model = clean(generation?.model);
  const usedFallback = Boolean(generation?.usedFallback);
  const shouldReport = report === true && providerLabel.length > 0;

  useEffect(() => {
    if (!shouldReport) return;
    reportProviderUsage({
      provider: provider || null,
      providerLabel,
      model: model || null,
      usedFallback,
    });
  }, [shouldReport, provider, providerLabel, model, usedFallback, reportProviderUsage]);

  if (!providerLabel) return null;

  const title = `Généré par ${providerLabel}${model ? ` (${model})` : ''}${
    usedFallback ? ' — provider de secours après l’échec du provider prioritaire' : ''
  }`;

  return (
    <span
      className={`chip chip-accent max-w-full min-w-0 overflow-hidden ${className}`}
      title={title}
      data-generation-badge=""
    >
      <Activity size={16} className="shrink-0" aria-hidden="true" />
      <span className="truncate">{providerLabel}</span>
      {model ? <span className="hidden truncate text-accent/70 sm:inline">· {model}</span> : null}
      {usedFallback ? (
        <span className="shrink-0 rounded border border-warn/50 px-1.5 text-warn">Secours</span>
      ) : null}
    </span>
  );
}

import { AlertTriangle } from 'lucide-react';
import { resourceTypeIcon } from '../ResourceTypeBadge.jsx';

/** Liste cochable des ressources d’un chapitre (formulaires quiz et exercices). */
export function ResourceChecklist({ resources, selected, onChange, disabled = false, hint }) {
  const allSelected = resources.length > 0 && resources.every((resource) => selected.has(resource.id));

  const toggle = (id) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next);
  };

  const toggleAll = () => {
    onChange(allSelected ? new Set() : new Set(resources.map((resource) => resource.id)));
  };

  if (resources.length === 0) {
    return (
      <div className="rounded-lg border border-line bg-canvas/60 px-3 py-2 text-xs leading-relaxed text-muted">
        Ce chapitre ne contient aucune ressource. Importez un cours pour lancer la génération.
      </div>
    );
  }

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="label !mb-0">Ressources sources</span>
        {resources.length > 1 ? (
          <button
            type="button"
            onClick={toggleAll}
            disabled={disabled}
            className="inline-flex min-h-11 items-center px-1 text-xs font-medium text-accent transition-colors hover:text-accent-strong disabled:cursor-not-allowed disabled:opacity-45 lg:min-h-0"
          >
            {allSelected ? 'Tout décocher' : 'Tout cocher'}
          </button>
        ) : null}
      </div>
      <ul className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-line bg-canvas/50 p-1.5">
        {resources.map((resource) => {
          const Icon = resourceTypeIcon(resource.type);
          const checked = selected.has(resource.id);
          return (
            <li key={resource.id}>
              <label
                className={`flex min-h-11 items-start gap-2.5 rounded-md border px-2.5 py-2 text-dense transition-colors ${
                  checked
                    ? 'border-accent/40 bg-accent/[0.06] text-fg'
                    : 'border-transparent text-muted hover:text-fg'
                } ${disabled ? 'opacity-60' : 'cursor-pointer'}`}
              >
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-accent)]"
                  checked={checked}
                  onChange={() => toggle(resource.id)}
                  disabled={disabled}
                />
                <Icon size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
                <span className="min-w-0 break-words">{resource.title}</span>
              </label>
            </li>
          );
        })}
      </ul>
      {hint ? <p className="mt-1.5 text-xs leading-relaxed text-dim">{hint}</p> : null}
    </div>
  );
}

/** Erreur de formulaire ou d’action, affichée dans le flux (jamais en popup). */
export function InlineError({ children, className = '' }) {
  if (!children) return null;
  return (
    <div
      role="alert"
      className={`flex items-start gap-2 rounded-lg border border-danger/40 bg-danger/[0.08] px-3 py-2 text-dense leading-relaxed break-words text-danger ${className}`}
    >
      <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </div>
  );
}

/** Note discrète d’information contextuelle. */
export function InlineNote({ children, className = '' }) {
  if (!children) return null;
  return (
    <div className={`rounded-lg border border-line bg-canvas/50 px-3 py-2 text-xs leading-relaxed text-muted ${className}`}>
      {children}
    </div>
  );
}

/** Initialise la sélection de ressources : pré-sélection explicite si fournie, sinon tout cocher. */
export function initialResourceSelection(resources, presetResourceIds) {
  const existing = new Set(resources.map((resource) => resource.id));
  if (Array.isArray(presetResourceIds)) {
    const preset = presetResourceIds.filter((id) => existing.has(id));
    if (preset.length > 0) return new Set(preset);
  }
  return new Set(resources.map((resource) => resource.id));
}

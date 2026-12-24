import { AlertTriangle, Loader2, RefreshCw, WifiOff } from 'lucide-react';

export function LoadingState({ label = 'Chargement…', compact = false }) {
  return (
    <div
      className={`flex items-center justify-center gap-2.5 text-muted ${compact ? 'py-6' : 'py-16'}`}
      role="status"
      aria-live="polite"
    >
      <Loader2 size={16} className="animate-spin text-accent" aria-hidden="true" />
      <span className="text-dense">{label}</span>
    </div>
  );
}

export function ErrorState({ title = 'Erreur', message, onRetry, retryLabel = 'Réessayer' }) {
  return (
    <div className="panel mx-auto max-w-lg p-6 text-center">
      <AlertTriangle size={16} className="mx-auto text-danger" aria-hidden="true" />
      <h2 className="mt-3 font-display text-xl leading-snug font-medium text-fg">{title}</h2>
      <p className="mt-1.5 text-sm leading-relaxed text-muted">{message || 'Une erreur inattendue est survenue.'}</p>
      {onRetry ? (
        <button type="button" className="btn mt-4" onClick={onRetry}>
          <RefreshCw size={16} aria-hidden="true" />
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}

export function ConnectionErrorState({ message, onRetry }) {
  return (
    <div className="panel mx-auto max-w-xl p-6">
      <div className="flex items-start gap-4">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-danger/40 bg-danger/10 text-danger">
          <WifiOff size={16} aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="kicker text-danger">Connexion impossible</p>
          <h2 className="mt-1 font-display text-xl leading-snug font-medium text-fg">Le serveur local ne répond pas</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            {message || "L'API StudyAI n'est pas joignable."} Vérifiez que le serveur tourne sur le port 8790 puis
            relancez la vérification.
          </p>
          <pre className="mt-3 overflow-x-auto rounded-lg border border-line bg-canvas px-3 py-2 font-mono text-xs text-accent">
            npm run dev
          </pre>
          <div className="mt-4 flex flex-wrap gap-2">
            {onRetry ? (
              <button type="button" className="btn btn-primary" onClick={onRetry}>
                <RefreshCw size={16} aria-hidden="true" />
                Réessayer
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

export function EmptyState({ icon: Icon, kicker, title, description, children }) {
  return (
    <div className="panel flex flex-col items-center justify-center px-6 py-12 text-center">
      {Icon ? (
        <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-line-strong bg-surface text-accent">
          <Icon size={16} aria-hidden="true" />
        </div>
      ) : null}
      {kicker ? <p className="kicker mt-4">{kicker}</p> : null}
      <h2 className="mt-1.5 font-display text-2xl leading-snug font-medium text-fg">{title}</h2>
      {description ? (
        <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">{description}</p>
      ) : null}
      {children ? <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div> : null}
    </div>
  );
}

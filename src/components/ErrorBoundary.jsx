import { Component } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

/** Filet de sécurité React : évite une page blanche en cas d'erreur de rendu. */
export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[Interface] Erreur de rendu :', error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="app-grid flex h-full min-h-screen items-center justify-center p-6">
        <div className="panel w-full max-w-lg p-6">
          <p className="kicker text-danger">Incident d’affichage</p>
          <h1 className="mt-2 flex items-center gap-2 font-display text-2xl leading-snug font-medium text-fg">
            <AlertTriangle size={16} className="text-danger" aria-hidden="true" />
            L’interface a rencontré une erreur
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Vos données locales ne sont pas affectées. Rechargez la page pour reprendre ; si le problème persiste,
            videz le cache du navigateur ou redémarrez le serveur.
          </p>
          <pre className="mt-3 max-h-32 overflow-auto rounded-lg border border-line bg-canvas px-3 py-2 font-mono text-xs text-danger">
            {String(this.state.error?.message || this.state.error)}
          </pre>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
              <RefreshCw size={16} aria-hidden="true" />
              Recharger la page
            </button>
            <a className="btn" href="/">
              Retour à l’accueil
            </a>
          </div>
        </div>
      </div>
    );
  }
}

import { ArrowLeft, Search, Settings } from 'lucide-react';
import { Link, useRouter } from '../lib/router.jsx';
import { useUi } from '../context/UiContext.jsx';
import { PageContainer } from '../components/Page.jsx';

export function NotFoundPage() {
  const { pathname } = useRouter();
  const ui = useUi();

  return (
    <PageContainer innerClassName="max-w-3xl">
      <div className="panel relative overflow-hidden px-6 py-12 text-center sm:px-10">
        <div className="absolute top-0 left-0 h-px w-24 bg-accent" aria-hidden="true" />
        <div className="flex justify-center">
          <p className="kicker">Erreur 404</p>
        </div>
        <p className="mt-4 font-display text-6xl leading-none font-medium text-accent sm:text-7xl" aria-hidden="true">
          404
        </p>
        <h1 className="mt-4 font-display text-3xl leading-tight font-medium text-fg">Cette page n’existe pas</h1>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">
          Le chemin{' '}
          <code className="font-mono text-xs break-all text-fg">{pathname}</code> ne correspond à aucune page de
          StudyAI. Il a peut-être été déplacé, ou l’adresse comporte une erreur.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Link to="/" className="btn btn-primary">
            <ArrowLeft size={16} aria-hidden="true" />
            Tableau de bord
          </Link>
          <button type="button" className="btn" onClick={ui.openPalette}>
            <Search size={16} aria-hidden="true" />
            Rechercher…
            <kbd className="rounded-md border border-line bg-canvas px-1.5 py-0.5 font-mono text-xs text-dim">Ctrl K</kbd>
          </button>
          <Link to="/settings" className="btn">
            <Settings size={16} aria-hidden="true" />
            Paramètres IA
          </Link>
        </div>
      </div>
    </PageContainer>
  );
}

import { ConnectionErrorState, ErrorState, LoadingState } from './States.jsx';
import { useLibrary } from '../context/LibraryContext.jsx';

/**
 * Conteneur défilant standard des pages (le lecteur de ressource gère sa propre mise en page).
 * `variant="root"` porte la marge de sécurité haute (pas de barre supérieure globale) ;
 * `variant="pushed"` laisse la barre poussée collante gérer cette marge.
 */
export function PageContainer({
  children,
  className = '',
  innerClassName = 'max-w-6xl',
  variant = 'root',
}) {
  const padding =
    variant === 'pushed'
      ? 'px-4 pb-8 sm:px-6 sm:pb-12'
      : 'px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-8 sm:px-6 sm:pt-8 sm:pb-12';
  return (
    <div className={`h-full overflow-x-hidden overflow-y-auto ${className}`}>
      <div className={`mx-auto w-full min-w-0 ${innerClassName} ${padding}`}>{children}</div>
    </div>
  );
}

/**
 * Affiche un chargement ou une erreur tant que la bibliothèque n'est pas prête.
 * Renvoie `null` quand les données sont disponibles (l'appelant peut alors rendre la page).
 * Usage : `const gate = libraryGate(...); if (gate) return gate;`
 */
export function LibraryFallback() {
  const { status, error, reload, subjects } = useLibrary();
  if (subjects.length > 0) return null;
  if (status === 'loading') {
    return (
      <PageContainer>
        <LoadingState label="Chargement de la bibliothèque…" />
      </PageContainer>
    );
  }
  if (status === 'error') {
    return (
      <PageContainer>
        {error?.code === 'NETWORK_ERROR' ? (
          <ConnectionErrorState message={error.message} onRetry={reload} />
        ) : (
          <ErrorState
            title="Bibliothèque indisponible"
            message={error?.message}
            onRetry={reload}
          />
        )}
      </PageContainer>
    );
  }
  return null;
}

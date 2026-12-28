import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

const RouterContext = createContext(null);

/** Interprète le chemin courant en route structurée. */
export function parseRoute(pathname) {
  const path = (pathname || '/').replace(/\/+$/, '') || '/';
  if (path === '/') return { name: 'dashboard' };
  let match;
  if ((match = path.match(/^\/subjects\/(\d+)$/))) return { name: 'subject', id: Number(match[1]) };
  if ((match = path.match(/^\/chapters\/(\d+)$/))) return { name: 'chapter', id: Number(match[1]) };
  if ((match = path.match(/^\/resources\/(\d+)$/))) return { name: 'resource', id: Number(match[1]) };
  if (path === '/settings') return { name: 'settings' };
  if (path === '/search') return { name: 'search' };
  if (path === '/review') return { name: 'review' };
  if (path === '/stats') return { name: 'stats' };
  return { name: 'not-found', path };
}

/** Profondeur de la route : sert à orienter l’animation d’entrée (aller / retour). */
function routeDepth(pathname) {
  switch (parseRoute(pathname).name) {
    case 'subject':
      return 1;
    case 'chapter':
      return 2;
    case 'resource':
      return 3;
    default:
      return 0;
  }
}

function currentLocation() {
  return {
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
    hash: window.location.hash || '',
  };
}

function pathnameOf(to) {
  return to.split(/[?#]/)[0] || '/';
}

function storedIndex() {
  const raw = window.history.state?.studyaiIndex;
  return Number.isInteger(raw) ? raw : 0;
}

export function RouterProvider({ children }) {
  const [state, setState] = useState(() => ({
    location: currentLocation(),
    direction: 'none',
    seq: 0,
  }));
  const indexRef = useRef(0);

  useEffect(() => {
    // Marque l'entrée d'historique courante pour distinguer retours et avancées.
    indexRef.current = storedIndex();
    try {
      window.history.replaceState(
        { ...(window.history.state || {}), studyaiIndex: indexRef.current },
        '',
      );
    } catch {
      // Historique non modifiable : la direction retombera sur l'animation d'onglet.
    }

    const onPop = () => {
      const nextIndex = storedIndex();
      let direction = 'tab';
      if (nextIndex < indexRef.current) direction = 'back';
      else if (nextIndex > indexRef.current) direction = 'forward';
      indexRef.current = nextIndex;
      setState((previous) => ({
        location: currentLocation(),
        direction,
        seq: previous.seq + 1,
      }));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((to, { replace = false } = {}) => {
    if (typeof to !== 'string' || !to.startsWith('/')) {
      console.warn(`Navigation refusée vers « ${String(to)} » : le chemin doit commencer par « / ».`);
      return;
    }
    const fromPath = window.location.pathname || '/';
    const toPath = pathnameOf(to);
    let direction = 'tab';
    if (toPath !== fromPath) {
      const fromDepth = routeDepth(fromPath);
      const toDepth = routeDepth(toPath);
      if (toDepth > fromDepth) direction = 'forward';
      else if (toDepth < fromDepth) direction = 'back';
    }

    if (replace) {
      try {
        window.history.replaceState(
          { ...(window.history.state || {}), studyaiIndex: indexRef.current },
          '',
          to,
        );
      } catch {
        window.history.replaceState({}, '', to);
      }
    } else {
      indexRef.current += 1;
      window.history.pushState({ studyaiIndex: indexRef.current }, '', to);
    }
    setState((previous) => ({
      location: currentLocation(),
      direction: replace ? 'none' : direction,
      seq: previous.seq + 1,
    }));
  }, []);

  /**
   * Retour arrière : remonte l'historique de l'application s'il existe une entrée
   * interne précédente, sinon bascule sur `fallback` sans empiler l'historique.
   */
  const back = useCallback(
    (fallback = '/') => {
      if (storedIndex() > 0 && window.history.length > 1) {
        window.history.back();
        return;
      }
      const target = typeof fallback === 'string' && fallback.startsWith('/') ? fallback : '/';
      navigate(target, { replace: true });
    },
    [navigate],
  );

  const value = useMemo(
    () => ({
      ...state.location,
      route: parseRoute(state.location.pathname),
      navigate,
      back,
      transition: { seq: state.seq, direction: state.direction },
    }),
    [state, navigate, back],
  );

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useRouter() {
  const context = useContext(RouterContext);
  if (!context) throw new Error('useRouter doit être utilisé dans RouterProvider.');
  return context;
}

/** Lien SPA classique, respecte Ctrl/Cmd+clic et clic milieu. */
export function Link({ to, onClick, children, ...rest }) {
  const { navigate } = useRouter();
  return (
    <a
      href={to}
      onClick={(event) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }
        event.preventDefault();
        navigate(to);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}

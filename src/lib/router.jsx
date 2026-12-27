import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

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
  return { name: 'not-found', path };
}

function currentLocation() {
  return {
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
    hash: window.location.hash || '',
  };
}

export function RouterProvider({ children }) {
  const [location, setLocation] = useState(currentLocation);

  useEffect(() => {
    const onPop = () => setLocation(currentLocation());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((to, { replace = false } = {}) => {
    if (typeof to !== 'string' || !to.startsWith('/')) {
      console.warn(`Navigation refusée vers « ${String(to)} » : le chemin doit commencer par « / ».`);
      return;
    }
    if (replace) window.history.replaceState({}, '', to);
    else window.history.pushState({}, '', to);
    setLocation(currentLocation());
  }, []);

  const value = useMemo(
    () => ({
      ...location,
      route: parseRoute(location.pathname),
      navigate,
    }),
    [location, navigate],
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

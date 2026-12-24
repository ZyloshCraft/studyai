import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';

const LibraryContext = createContext(null);

/**
 * Charge une fois l'arborescence complète (matières > chapitres > ressources)
 * et la rafraîchit après chaque mutation. `version` s'incrémente à chaque
 * rechargement réussi pour déclencher le rechargement des pages de détail.
 */
export function LibraryProvider({ children }) {
  const [subjects, setSubjects] = useState([]);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);
  const requestId = useRef(0);

  const refresh = useCallback(async ({ silent = false } = {}) => {
    requestId.current += 1;
    const id = requestId.current;
    try {
      const data = await api.listSubjects();
      if (id !== requestId.current) return data;
      setSubjects(Array.isArray(data) ? data : []);
      setError(null);
      setStatus('ready');
      setVersion((value) => value + 1);
      return data;
    } catch (err) {
      if (id !== requestId.current) return null;
      if (!silent) {
        setError(err);
        setStatus('error');
      }
      throw err;
    }
  }, []);

  const reload = useCallback(() => {
    setStatus('loading');
    setError(null);
    refresh().catch(() => {});
  }, [refresh]);

  useEffect(() => {
    refresh().catch(() => {});
  }, [refresh]);

  const value = useMemo(
    () => ({
      subjects,
      status,
      error,
      version,
      refresh,
      reload,
    }),
    [subjects, status, error, version, refresh, reload],
  );

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

export function useLibrary() {
  const context = useContext(LibraryContext);
  if (!context) throw new Error('useLibrary doit être utilisé dans LibraryProvider.');
  return context;
}

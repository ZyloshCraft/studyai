import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';

const LibraryContext = createContext(null);

/**
 * Charge une fois l'arborescence complète (matières > chapitres > ressources)
 * et la rafraîchit après chaque mutation. `version` s'incrémente à chaque
 * rechargement réussi pour déclencher le rechargement des pages de détail.
 * `setResourceProgress` met à jour localement la progression de lecture sans
 * toucher à `version` (le lecteur n'a pas à recharger son contenu).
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

  const setResourceProgress = useCallback((resourceId, { progress, completed } = {}) => {
    const nextProgress =
      typeof progress === 'number' && Number.isFinite(progress)
        ? Math.min(1, Math.max(0, progress))
        : undefined;
    const nextCompleted = typeof completed === 'boolean' ? completed : undefined;
    if (nextProgress === undefined && nextCompleted === undefined) return;
    setSubjects((previous) => {
      let changed = false;
      const next = previous.map((subject) => {
        let subjectChanged = false;
        const chapters = (subject.chapters ?? []).map((chapter) => {
          let chapterChanged = false;
          const resources = (chapter.resources ?? []).map((resource) => {
            if (resource.id !== resourceId) return resource;
            const mergedProgress =
              nextProgress === undefined ? resource.readingProgress ?? 0 : nextProgress;
            const mergedCompleted =
              nextCompleted === undefined ? Boolean(resource.readingCompleted) : nextCompleted;
            if (
              resource.readingProgress === mergedProgress &&
              Boolean(resource.readingCompleted) === mergedCompleted
            ) {
              return resource;
            }
            chapterChanged = true;
            return {
              ...resource,
              readingProgress: mergedProgress,
              readingCompleted: mergedCompleted,
            };
          });
          if (!chapterChanged) return chapter;
          subjectChanged = true;
          return { ...chapter, resources };
        });
        if (!subjectChanged) return subject;
        changed = true;
        return { ...subject, chapters };
      });
      return changed ? next : previous;
    });
  }, []);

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
      setResourceProgress,
    }),
    [subjects, status, error, version, refresh, reload, setResourceProgress],
  );

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

export function useLibrary() {
  const context = useContext(LibraryContext);
  if (!context) throw new Error('useLibrary doit être utilisé dans LibraryProvider.');
  return context;
}

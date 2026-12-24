import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';

const GamificationContext = createContext(null);

function isSummary(value) {
  return (
    value &&
    typeof value === 'object' &&
    typeof value.totalXp === 'number' &&
    Number.isFinite(value.totalXp) &&
    typeof value.level === 'number' &&
    typeof value.streak === 'number'
  );
}

/**
 * Progression sobre de l’utilisateur (XP, niveau, série de jours).
 * `apply(summary)` évite un aller-retour réseau quand une réponse d’API
 * embarque déjà le résumé ; `refresh()` resynchronise sans bruit.
 */
export function GamificationProvider({ children }) {
  const [summary, setSummary] = useState(null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState(null);
  const requestId = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    requestId.current += 1;
    const id = requestId.current;
    if (!silent) {
      setStatus((previous) => (previous === 'ready' ? previous : 'loading'));
    }
    try {
      const data = await api.getGamificationSummary();
      if (id !== requestId.current) return data;
      if (isSummary(data)) {
        setSummary(data);
        setError(null);
        setStatus('ready');
        return data;
      }
      throw new Error('Résumé de progression inexploitable.');
    } catch (err) {
      if (id !== requestId.current) return null;
      setError(err);
      setStatus((previous) => (previous === 'ready' ? 'ready' : 'error'));
      if (!silent) throw err;
      return null;
    }
  }, []);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  const apply = useCallback((value) => {
    if (!isSummary(value)) return false;
    requestId.current += 1;
    setSummary(value);
    setError(null);
    setStatus('ready');
    return true;
  }, []);

  const refresh = useCallback(() => load({ silent: true }), [load]);

  const value = useMemo(
    () => ({ summary, status, error, refresh, apply }),
    [summary, status, error, refresh, apply],
  );

  return <GamificationContext.Provider value={value}>{children}</GamificationContext.Provider>;
}

export function useGamification() {
  const context = useContext(GamificationContext);
  if (!context) throw new Error('useGamification doit être utilisé dans GamificationProvider.');
  return context;
}

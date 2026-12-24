import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';

const SettingsContext = createContext(null);

/**
 * Configuration IA publique (aucun secret) + dernier provider utilisé.
 * `reportProviderUsage` permet d'afficher le badge du provider et du modèle
 * réellement employés (avec mention « secours » en cas de bascule).
 */
export function SettingsProvider({ children }) {
  const [ai, setAi] = useState(null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState(null);
  const [lastUsage, setLastUsage] = useState(null);
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    requestId.current += 1;
    const id = requestId.current;
    try {
      const data = await api.getAiSettings();
      if (id !== requestId.current) return data;
      setAi(data);
      setError(null);
      setStatus('ready');
      return data;
    } catch (err) {
      if (id !== requestId.current) return null;
      setError(err);
      setStatus((previous) => (previous === 'ready' ? 'ready' : 'error'));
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

  const save = useCallback(async (payload) => {
    const updated = await api.updateAiSettings(payload);
    setAi(updated);
    setError(null);
    setStatus('ready');
    return updated;
  }, []);

  const applyAiConfig = useCallback((updated) => {
    setAi(updated);
    setError(null);
    setStatus('ready');
    return updated;
  }, []);

  const addProvider = useCallback(
    async (payload) => applyAiConfig(await api.addAiProvider(payload)),
    [applyAiConfig],
  );

  const updateProvider = useCallback(
    async (id, payload) => applyAiConfig(await api.updateAiProvider(id, payload)),
    [applyAiConfig],
  );

  const removeProvider = useCallback(
    async (id) => applyAiConfig(await api.deleteAiProvider(id)),
    [applyAiConfig],
  );

  const reportProviderUsage = useCallback((result) => {
    if (!result || typeof result !== 'object') return;
    setLastUsage({
      provider: result.provider ?? null,
      providerLabel: result.providerLabel ?? result.provider ?? 'Provider IA',
      model: result.model ?? null,
      usedFallback: Boolean(result.usedFallback),
      at: Date.now(),
    });
  }, []);

  const value = useMemo(
    () => ({
      ai,
      status,
      error,
      refresh,
      reload,
      save,
      addProvider,
      updateProvider,
      removeProvider,
      lastUsage,
      reportProviderUsage,
    }),
    [ai, status, error, refresh, reload, save, addProvider, updateProvider, removeProvider, lastUsage, reportProviderUsage],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const context = useContext(SettingsContext);
  if (!context) throw new Error('useSettings doit être utilisé dans SettingsProvider.');
  return context;
}

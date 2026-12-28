import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, clearApiCache } from '../lib/api.js';
import { AuthErrorScreen, AuthLoadingScreen, LoginScreen } from '../components/LoginScreen.jsx';

const AuthContext = createContext(null);

/** Vérifie la session au démarrage et n'affiche l'application qu'une fois l'accès accordé. */
export function AuthProvider({ children }) {
  const [state, setState] = useState({
    phase: 'loading',
    required: false,
    authenticated: false,
    error: null,
  });

  const refresh = useCallback(async () => {
    setState((previous) => ({ ...previous, phase: 'loading', error: null }));
    try {
      const data = await api.getAuthStatus();
      setState({
        phase: 'ready',
        required: Boolean(data?.required),
        authenticated: Boolean(data?.authenticated),
        error: null,
      });
    } catch (error) {
      setState({
        phase: 'error',
        required: false,
        authenticated: false,
        error: error?.message || 'Serveur injoignable.',
      });
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    const onUnauthorized = () => {
      clearApiCache();
      setState((previous) => {
        if (previous.phase === 'ready' && previous.required && !previous.authenticated) return previous;
        return { phase: 'ready', required: true, authenticated: false, error: null };
      });
    };
    window.addEventListener('studyai:auth-required', onUnauthorized);
    return () => window.removeEventListener('studyai:auth-required', onUnauthorized);
  }, []);

  const login = useCallback(async (code) => {
    await api.login(code);
    setState({ phase: 'ready', required: true, authenticated: true, error: null });
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // La session expirera d'elle-même : on revient quand même à l'écran de connexion.
    }
    await clearApiCache();
    setState({ phase: 'ready', required: true, authenticated: false, error: null });
  }, []);

  const value = useMemo(
    () => ({ ...state, login, logout, retry: refresh }),
    [state, login, logout, refresh],
  );

  if (state.phase === 'loading') return <AuthLoadingScreen />;
  if (state.phase === 'error') return <AuthErrorScreen message={state.error} onRetry={refresh} />;
  if (state.required && !state.authenticated) return <LoginScreen onLogin={login} />;

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth doit être utilisé dans AuthProvider.');
  return context;
}

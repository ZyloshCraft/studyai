import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const STORAGE_KEY = 'studyai.theme';
const REDUCE_MOTION_KEY = 'studyai.reduceMotion';
const SYSTEM_QUERY = '(prefers-color-scheme: dark)';
// Couleurs de la barre navigateur : alignées sur le canvas papier clair et sombre.
const THEME_COLORS = { light: '#f7f4ee', dark: '#161513' };
export const THEMES = ['light', 'dark', 'system'];

function normalizeTheme(value) {
  return value === 'dark' || value === 'system' ? value : 'light';
}

function systemPrefersDark() {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia(SYSTEM_QUERY).matches
    );
  } catch {
    return false;
  }
}

/** Lit le thème enregistré ; retombe sur le thème clair si le stockage est indisponible. */
function readStoredTheme() {
  try {
    return normalizeTheme(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return 'light';
  }
}

function readStoredReduceMotion() {
  try {
    return window.localStorage.getItem(REDUCE_MOTION_KEY) === 'true';
  } catch {
    return false;
  }
}

/** Applique le thème résolu au document : classe `dark` sur <html> et couleur de barre navigateur. */
function applyTheme(theme, prefersDark) {
  const dark = theme === 'dark' || (theme === 'system' && prefersDark);
  document.documentElement.classList.toggle('dark', dark);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? THEME_COLORS.dark : THEME_COLORS.light);
}

const ThemeContext = createContext(null);

/**
 * Fournit le thème de l'interface : clair (défaut), sombre ou système.
 * Le choix est mémorisé dans localStorage et synchronisé entre onglets ;
 * en mode système, les changements de préférence de l'appareil sont suivis en direct.
 */
export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(readStoredTheme);
  const [prefersDark, setPrefersDark] = useState(systemPrefersDark);
  const [reduceMotion, setReduceMotionState] = useState(readStoredReduceMotion);

  // Suit la préférence système, même si le thème choisi est clair/sombre (bascule instantanée si on passe en Système).
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mql = window.matchMedia(SYSTEM_QUERY);
    const onChange = () => setPrefersDark(mql.matches);
    onChange();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    }
    mql.addListener(onChange);
    return () => mql.removeListener(onChange);
  }, []);

  const setTheme = useCallback((value) => {
    setThemeState(normalizeTheme(value));
  }, []);

  useEffect(() => {
    applyTheme(theme, prefersDark);
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Stockage indisponible (navigation privée stricte) : le thème reste actif pour la session.
    }
  }, [theme, prefersDark]);

  const setReduceMotion = useCallback((value) => {
    setReduceMotionState(Boolean(value));
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', reduceMotion);
    try {
      window.localStorage.setItem(REDUCE_MOTION_KEY, reduceMotion ? 'true' : 'false');
    } catch {
      // Stockage indisponible : le réglage reste actif pour la session.
    }
  }, [reduceMotion]);

  // Un changement dans un autre onglet met à jour celui-ci.
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key === STORAGE_KEY) {
        const next = normalizeTheme(event.newValue);
        setThemeState((previous) => (previous === next ? previous : next));
      } else if (event.key === REDUCE_MOTION_KEY) {
        setReduceMotionState(event.newValue === 'true');
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const isDark = theme === 'dark' || (theme === 'system' && prefersDark);

  const toggleTheme = useCallback(() => {
    setThemeState((previous) => {
      const currentlyDark = previous === 'dark' || (previous === 'system' && systemPrefersDark());
      return currentlyDark ? 'light' : 'dark';
    });
  }, []);

  const value = useMemo(
    () => ({ theme, isDark, setTheme, toggleTheme, reduceMotion, setReduceMotion }),
    [theme, isDark, setTheme, toggleTheme, reduceMotion, setReduceMotion],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme doit être utilisé à l’intérieur de ThemeProvider.');
  }
  return context;
}

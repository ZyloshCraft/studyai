import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const STORAGE_KEY = 'studyai.reading';

export const READING_MODES = [
  {
    value: 'rendered',
    label: 'Cours',
    hint: 'Le rendu mis en forme, seul.',
  },
  {
    value: 'source',
    label: 'Source',
    hint: 'Le texte brut ou le fichier d’origine, seul.',
  },
  {
    value: 'split',
    label: 'Côte à côte',
    hint: 'Cours et source côte à côte sur ordinateur (repli sur le cours seul ailleurs).',
  },
];

export const READING_SIZES = [
  { value: 'compact', label: 'Compact', hint: 'Plus de texte à l’écran.' },
  { value: 'normal', label: 'Standard', hint: 'Équilibré pour lire longtemps.' },
  { value: 'large', label: 'Grand', hint: 'Confort visuel, moins de lignes.' },
];

export const READING_WIDTHS = [
  { value: 'comfortable', label: 'Colonne confortable', hint: 'Largeur idéale pour la lecture.' },
  { value: 'wide', label: 'Large', hint: 'Utilise davantage l’espace disponible.' },
];

const DEFAULTS = { mode: 'rendered', size: 'normal', width: 'comfortable' };

/** Valide et normalise des préférences de lecture (objet ou JSON localStorage). */
export function normalizeReading(raw) {
  let source = raw;
  if (typeof raw === 'string') {
    try {
      source = JSON.parse(raw);
    } catch {
      source = null;
    }
  }
  if (!source || typeof source !== 'object' || Array.isArray(source)) return { ...DEFAULTS };
  return {
    mode: READING_MODES.some((option) => option.value === source.mode) ? source.mode : DEFAULTS.mode,
    size: READING_SIZES.some((option) => option.value === source.size) ? source.size : DEFAULTS.size,
    width: READING_WIDTHS.some((option) => option.value === source.width) ? source.width : DEFAULTS.width,
  };
}

function readStoredReading() {
  try {
    return normalizeReading(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return { ...DEFAULTS };
  }
}

const ReadingContext = createContext(null);

/**
 * Préférences du lecteur (mode d’ouverture, taille du texte, largeur de colonne).
 * Mémorisées dans localStorage sur l’appareil et synchronisées entre onglets.
 */
export function ReadingProvider({ children }) {
  const [reading, setReadingState] = useState(readStoredReading);

  const setReading = useCallback((patch) => {
    setReadingState((previous) => {
      const next = patch && typeof patch === 'object' ? { ...previous, ...patch } : previous;
      return normalizeReading(next);
    });
  }, []);

  const resetReading = useCallback(() => {
    setReadingState({ ...DEFAULTS });
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(reading));
    } catch {
      // Stockage indisponible (navigation privée stricte) : le choix reste actif pour la session.
    }
  }, [reading]);

  useEffect(() => {
    const onStorage = (event) => {
      if (event.key !== STORAGE_KEY) return;
      const next = normalizeReading(event.newValue);
      setReadingState((previous) =>
        previous.mode === next.mode && previous.size === next.size && previous.width === next.width
          ? previous
          : next,
      );
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const value = useMemo(
    () => ({ reading, setReading, resetReading }),
    [reading, setReading, resetReading],
  );

  return <ReadingContext.Provider value={value}>{children}</ReadingContext.Provider>;
}

export function useReading() {
  const context = useContext(ReadingContext);
  if (!context) {
    throw new Error('useReading doit être utilisé à l’intérieur de ReadingProvider.');
  }
  return context;
}

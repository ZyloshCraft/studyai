import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { PRACTICE_TABS } from '../lib/practice.js';

const UiContext = createContext(null);
const LAST_PRACTICE_TAB_KEY = 'studyai.practice.lastTab';

function normalizeTab(tab) {
  return PRACTICE_TABS.some((item) => item.id === tab) ? tab : 'quiz';
}

function readLastPracticeTab() {
  try {
    const raw = window.localStorage.getItem(LAST_PRACTICE_TAB_KEY);
    return normalizeTab(raw);
  } catch {
    return 'quiz';
  }
}

function writeLastPracticeTab(tab) {
  try {
    window.localStorage.setItem(LAST_PRACTICE_TAB_KEY, tab);
  } catch {
    // Stockage indisponible : le dernier onglet reste retenu pour la session en cours.
  }
}

function normalizePositiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * État global des surfaces : modales CRUD, import, confirmation,
 * palette de commandes, tiroir de navigation mobile, panneau d’entraînement,
 * mode concentration de la révision et pile des retours internes.
 */
export function UiProvider({ children }) {
  const [modal, setModal] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [practice, setPractice] = useState(null);
  const [reviewFocus, setReviewFocusState] = useState(false);
  const practiceSeq = useRef(0);
  const backHandlers = useRef([]);

  const openSubjectModal = useCallback((subject = null) => {
    setModal({ type: 'subject', mode: subject ? 'edit' : 'create', subject });
  }, []);

  const openChapterModal = useCallback(({ subjectId = null, chapter = null } = {}) => {
    setModal({ type: 'chapter', mode: chapter ? 'edit' : 'create', subjectId, chapter });
  }, []);

  const openResourceEditModal = useCallback((resourceId) => {
    setModal({ type: 'resource-edit', resourceId });
  }, []);

  const openImportModal = useCallback(({ chapterId = null } = {}) => {
    setModal({ type: 'import', chapterId });
  }, []);

  const closeModal = useCallback(() => setModal(null), []);

  const openConfirm = useCallback((config) => setConfirm(config), []);
  const closeConfirm = useCallback(() => setConfirm(null), []);

  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);
  const togglePalette = useCallback(() => setPaletteOpen((open) => !open), []);

  /**
   * Ouvre le panneau d’entraînement sur un onglet du chapitre.
   * Sans `tab` explicite, reprend le dernier onglet utilisé (QCM par défaut).
   * `resourceIds` absent → toutes les ressources du chapitre sont pré-cochées ;
   * `resourceId` seul pré-coche et pré-porte l’entraînement sur cette ressource.
   */
  const openPractice = useCallback((options = {}) => {
    const chapterId = normalizePositiveId(options?.chapterId);
    if (!chapterId) return;
    const hasExplicitTab = options?.tab !== undefined && options?.tab !== null;
    const tab = hasExplicitTab ? normalizeTab(options.tab) : readLastPracticeTab();
    const resourceId = normalizePositiveId(options?.resourceId);
    let resourceIds = null;
    if (Array.isArray(options?.resourceIds)) {
      const ids = [
        ...new Set(
          options.resourceIds
            .map((value) => normalizePositiveId(value))
            .filter((value) => value !== null),
        ),
      ];
      if (ids.length > 0) resourceIds = ids;
    } else if (resourceId) {
      resourceIds = [resourceId];
    }
    practiceSeq.current += 1;
    setPractice({ seq: practiceSeq.current, chapterId, tab, resourceId, resourceIds });
  }, []);

  const setPracticeTab = useCallback((tab) => {
    if (!PRACTICE_TABS.some((item) => item.id === tab)) return;
    writeLastPracticeTab(tab);
    setPractice((previous) => (previous ? { ...previous, tab } : previous));
  }, []);

  const closePractice = useCallback(() => setPractice(null), []);

  const setReviewFocus = useCallback((value) => {
    setReviewFocusState(Boolean(value));
  }, []);

  /**
   * Enregistre un gestionnaire de retour interne (ex. sortie d’une session de révision).
   * Renvoie la fonction de désinscription à appeler au démontage.
   */
  const registerBackHandler = useCallback((handler) => {
    if (typeof handler !== 'function') return () => {};
    backHandlers.current = [...backHandlers.current, handler];
    return () => {
      backHandlers.current = backHandlers.current.filter((item) => item !== handler);
    };
  }, []);

  /** Consomme le dernier gestionnaire de retour enregistré ; renvoie false si aucun ne s’applique. */
  const runBack = useCallback(() => {
    const handler = backHandlers.current[backHandlers.current.length - 1];
    if (!handler) return false;
    handler();
    return true;
  }, []);

  const value = useMemo(
    () => ({
      modal,
      confirm,
      paletteOpen,
      sidebarOpen,
      setSidebarOpen,
      practice,
      reviewFocus,
      openSubjectModal,
      openChapterModal,
      openResourceEditModal,
      openImportModal,
      closeModal,
      openConfirm,
      closeConfirm,
      openPalette,
      closePalette,
      togglePalette,
      openPractice,
      setPracticeTab,
      closePractice,
      setReviewFocus,
      registerBackHandler,
      runBack,
    }),
    [
      modal,
      confirm,
      paletteOpen,
      sidebarOpen,
      practice,
      reviewFocus,
      openSubjectModal,
      openChapterModal,
      openResourceEditModal,
      openImportModal,
      closeModal,
      openConfirm,
      closeConfirm,
      openPalette,
      closePalette,
      togglePalette,
      openPractice,
      setPracticeTab,
      closePractice,
      setReviewFocus,
      registerBackHandler,
      runBack,
    ],
  );

  return <UiContext.Provider value={value}>{children}</UiContext.Provider>;
}

export function useUi() {
  const context = useContext(UiContext);
  if (!context) throw new Error('useUi doit être utilisé dans UiProvider.');
  return context;
}

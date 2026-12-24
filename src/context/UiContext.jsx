import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { PRACTICE_TABS } from '../lib/practice.js';

const UiContext = createContext(null);

function normalizeTab(tab) {
  return PRACTICE_TABS.some((item) => item.id === tab) ? tab : 'quiz';
}

function normalizePositiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * État global des surfaces : modales CRUD, import, confirmation,
 * palette de commandes, tiroir de navigation mobile et panneau d’entraînement.
 */
export function UiProvider({ children }) {
  const [modal, setModal] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [practice, setPractice] = useState(null);
  const practiceSeq = useRef(0);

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
   * `resourceIds` absent → toutes les ressources du chapitre sont pré-cochées ;
   * `resourceId` seul pré-coche et pré-porte l’entraînement sur cette ressource.
   */
  const openPractice = useCallback((options = {}) => {
    const chapterId = normalizePositiveId(options?.chapterId);
    if (!chapterId) return;
    const tab = normalizeTab(options?.tab);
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
    setPractice((previous) => (previous ? { ...previous, tab } : previous));
  }, []);

  const closePractice = useCallback(() => setPractice(null), []);

  const value = useMemo(
    () => ({
      modal,
      confirm,
      paletteOpen,
      sidebarOpen,
      setSidebarOpen,
      practice,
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
    }),
    [
      modal,
      confirm,
      paletteOpen,
      sidebarOpen,
      practice,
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
    ],
  );

  return <UiContext.Provider value={value}>{children}</UiContext.Provider>;
}

export function useUi() {
  const context = useContext(UiContext);
  if (!context) throw new Error('useUi doit être utilisé dans UiProvider.');
  return context;
}

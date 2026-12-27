import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ClipboardList, ListChecks, MessageSquare, Type, X } from 'lucide-react';
import { useLibrary } from '../../context/LibraryContext.jsx';
import { useUi } from '../../context/UiContext.jsx';
import { findChapter } from '../../lib/library.js';
import { CHOICE_KINDS, PRACTICE_TABS, TEXT_KINDS } from '../../lib/practice.js';
import { QuizTab } from './QuizTab.jsx';
import { ExercisesTab } from './ExercisesTab.jsx';
import { TutorTab } from './TutorTab.jsx';

const TAB_ICONS = {
  quiz: ListChecks,
  blanks: Type,
  exercises: ClipboardList,
  tutor: MessageSquare,
};

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Tiroir latéral d’entraînement : ancré à droite, il regroupe les quatre
 * activités du chapitre. Les onglets restent montés pendant la session pour
 * ne pas perdre une série en cours ; la clé `seq` les réinitialise à chaque
 * nouvelle ouverture.
 */
export function PracticePanel() {
  const { practice } = useUi();
  if (!practice) return null;
  return <PracticeDrawer key={practice.seq} practice={practice} />;
}

function PracticeDrawer({ practice }) {
  const ui = useUi();
  const { subjects, status } = useLibrary();
  const dialogRef = useRef(null);
  const closeRef = useRef(ui.closePractice);
  closeRef.current = ui.closePractice;
  const titleId = useId();

  const found = findChapter(subjects, practice.chapterId);
  const chapter = found?.chapter ?? null;
  const subject = found?.subject ?? null;
  const resources = chapter?.resources ?? [];

  // Échap, verrou de défilement, focus initial puis restauration à la fermeture.
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousActive = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog?.focus?.();

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current?.();
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const focusables = Array.from(dialog.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
        (element) => element.offsetParent !== null,
      );
      if (focusables.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (
        previousActive instanceof HTMLElement &&
        previousActive !== dialog &&
        document.contains(previousActive)
      ) {
        previousActive.focus?.();
      }
    };
  }, []);

  const activeTab = practice.tab;

  const renderPanel = (tabId) => {
    if (!chapter) return null;
    if (tabId === 'quiz') {
      return (
        <QuizTab
          chapterId={chapter.id}
          resources={resources}
          presetResourceIds={practice.resourceIds}
          allowedKinds={CHOICE_KINDS}
          initialKind="qcm"
          active={activeTab === 'quiz'}
        />
      );
    }
    if (tabId === 'blanks') {
      return (
        <QuizTab
          chapterId={chapter.id}
          resources={resources}
          presetResourceIds={practice.resourceIds}
          allowedKinds={TEXT_KINDS}
          initialKind="fill_blank"
          active={activeTab === 'blanks'}
        />
      );
    }
    if (tabId === 'exercises') {
      return (
        <ExercisesTab
          chapterId={chapter.id}
          resources={resources}
          presetResourceIds={practice.resourceIds}
          active={activeTab === 'exercises'}
        />
      );
    }
    return (
      <TutorTab
        chapterId={chapter.id}
        resources={resources}
        presetResourceId={practice.resourceId}
        active={activeTab === 'tutor'}
      />
    );
  };

  return createPortal(
    <div
      className="anim-fade fixed inset-0 z-40 flex justify-end bg-black/40 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) ui.closePractice();
      }}
    >
      <aside
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-practice-panel=""
        className="practice-drawer relative flex h-[100dvh] w-full flex-col overflow-hidden border-t border-line-strong bg-panel shadow-2xl outline-none lg:h-full lg:w-[min(44rem,100vw)] lg:border-t-0 lg:border-l"
      >
        <div
          className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-line-strong lg:hidden"
          aria-hidden="true"
        />
        <header className="topbar-safe shrink-0 border-b border-line">
          <div className="px-4 pt-2.5 sm:px-5 lg:pt-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="kicker">
                  Entraînement
                  {subject ? (
                    <>
                      <span className="text-dim" aria-hidden="true">
                        ·
                      </span>
                      <span className="truncate text-muted">
                        {subject.name}
                      </span>
                    </>
                  ) : null}
                </p>
                <h2
                  id={titleId}
                  className="mt-1 truncate font-display text-xl leading-snug font-medium text-fg sm:text-2xl"
                  title={chapter?.title ?? 'Chapitre introuvable'}
                >
                  {chapter ? chapter.title : status === 'loading' ? 'Chargement…' : 'Chapitre introuvable'}
                </h2>
              </div>
              <button
                type="button"
                onClick={ui.closePractice}
                className="btn btn-ghost btn-icon btn-sm -mt-0.5 -mr-1.5 shrink-0"
                aria-label="Fermer l’entraînement"
                title="Fermer (Échap)"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            <div
              role="tablist"
              aria-label="Activités d’entraînement"
              className="-mb-px mt-2 flex gap-0.5 overflow-x-auto lg:mt-3"
            >
              {PRACTICE_TABS.map((tab) => {
                const Icon = TAB_ICONS[tab.id] ?? ListChecks;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`practice-tab-${tab.id}`}
                    aria-selected={isActive}
                    aria-controls={`practice-tabpanel-${tab.id}`}
                    title={tab.label}
                    onClick={() => ui.setPracticeTab(tab.id)}
                    className={`inline-flex h-11 shrink-0 items-center gap-1.5 border-b-2 px-3 text-sm font-medium whitespace-nowrap transition-colors lg:h-9 lg:text-dense ${
                      isActive
                        ? 'border-accent text-accent'
                        : 'border-transparent text-muted hover:border-line-strong hover:text-fg'
                    }`}
                  >
                    <Icon size={16} aria-hidden="true" />
                    {tab.panelLabel}
                  </button>
                );
              })}
            </div>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-hidden bg-canvas/40">
          {chapter ? (
            PRACTICE_TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <div
                  key={tab.id}
                  id={`practice-tabpanel-${tab.id}`}
                  role="tabpanel"
                  aria-labelledby={`practice-tab-${tab.id}`}
                  hidden={!isActive}
                  className="h-full"
                >
                  {renderPanel(tab.id)}
                </div>
              );
            })
          ) : (
            <div className="flex h-full items-center justify-center p-6">
              <div className="panel max-w-md p-5 text-center">
                <p className="font-display text-xl font-medium text-accent">
                  Entraînement indisponible
                </p>
                <p className="mt-2 text-dense leading-relaxed text-muted">
                  {status === 'loading'
                    ? 'Lecture de la bibliothèque en cours…'
                    : 'Ce chapitre n’existe plus ou a été supprimé. Fermez ce panneau et choisissez un autre chapitre.'}
                </p>
                <button type="button" className="btn mt-4" onClick={ui.closePractice}>
                  Fermer le panneau
                </button>
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>,
    document.body,
  );
}

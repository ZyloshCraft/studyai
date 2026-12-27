import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ClipboardList, ListChecks, MessageSquare, Type, X } from 'lucide-react';
import { useLibrary } from '../../context/LibraryContext.jsx';
import { useUi } from '../../context/UiContext.jsx';
import { useDragDismiss } from '../../hooks/useDragDismiss.js';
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
  const backdropRef = useRef(null);
  const closeRef = useRef(ui.closePractice);
  closeRef.current = ui.closePractice;
  const titleId = useId();
  const tablistRef = useRef(null);
  const tabButtonsRef = useRef(new Map());
  const [indicator, setIndicator] = useState({ left: 0, width: 0, ready: false });

  const drag = useDragDismiss({
    axis: 'y',
    media: '(max-width: 1023px)',
    targetRef: dialogRef,
    backdropRef,
    threshold: 110,
    onDismiss: () => closeRef.current?.(),
  });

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

  const measureTabs = useCallback(() => {
    const list = tablistRef.current;
    const button = tabButtonsRef.current.get(activeTab);
    if (!list || !button) return;
    const listRect = list.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    const left = buttonRect.left - listRect.left + list.scrollLeft;
    setIndicator((previous) => {
      const next = { left, width: buttonRect.width, ready: true };
      if (
        previous.ready &&
        Math.abs(previous.left - next.left) < 0.5 &&
        Math.abs(previous.width - next.width) < 0.5
      ) {
        return previous;
      }
      return next;
    });
  }, [activeTab]);

  useLayoutEffect(() => {
    measureTabs();
    const list = tablistRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measureTabs);
    observer.observe(list);
    return () => observer.disconnect();
  }, [measureTabs]);

  // Centre l’onglet actif dans la rangée défilante à chaque changement d’onglet.
  useEffect(() => {
    const list = tablistRef.current;
    const button = tabButtonsRef.current.get(activeTab);
    if (!list || !button) return;
    const targetLeft = button.offsetLeft - (list.clientWidth - button.offsetWidth) / 2;
    const maxScroll = Math.max(0, list.scrollWidth - list.clientWidth);
    const nextScroll = Math.min(maxScroll, Math.max(0, targetLeft));
    if (Math.abs(list.scrollLeft - nextScroll) > 4) {
      const reduce =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      list.scrollTo({ left: nextScroll, behavior: reduce ? 'auto' : 'smooth' });
    }
  }, [activeTab]);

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
      ref={backdropRef}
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
          className="drag-surface mx-auto flex w-full shrink-0 justify-center pt-2 pb-1 lg:hidden"
          onPointerDown={drag.handlers.onPointerDown}
          aria-hidden="true"
        >
          <span className="block h-1 w-10 rounded-full bg-line-strong" />
        </div>
        <header className="topbar-safe shrink-0 border-b border-line">
          <div className="px-4 pt-2.5 sm:px-5 lg:pt-3.5">
            <div
              className="drag-surface flex items-start justify-between gap-3"
              onPointerDown={drag.handlers.onPointerDown}
            >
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
              ref={tablistRef}
              role="tablist"
              aria-label="Activités d’entraînement"
              className="tablist-scroll relative -mb-px mt-2 flex gap-0.5 overflow-x-auto lg:mt-3"
            >
              {PRACTICE_TABS.map((tab) => {
                const Icon = TAB_ICONS[tab.id] ?? ListChecks;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    ref={(node) => {
                      if (node) tabButtonsRef.current.set(tab.id, node);
                      else tabButtonsRef.current.delete(tab.id);
                    }}
                    type="button"
                    role="tab"
                    id={`practice-tab-${tab.id}`}
                    aria-selected={isActive}
                    aria-controls={`practice-tabpanel-${tab.id}`}
                    title={tab.label}
                    onClick={() => ui.setPracticeTab(tab.id)}
                    className={`inline-flex h-11 shrink-0 items-center gap-1.5 px-3 text-sm font-medium whitespace-nowrap transition-colors duration-200 lg:h-9 lg:text-dense ${
                      isActive ? 'text-accent' : 'text-muted hover:text-fg'
                    }`}
                  >
                    <Icon
                      size={16}
                      className={isActive ? 'nav-icon-pop' : ''}
                      aria-hidden="true"
                    />
                    {tab.panelLabel}
                  </button>
                );
              })}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-0 h-0.5 rounded-full bg-accent transition-[left,width,opacity] duration-300 ease-paper"
                style={{
                  left: indicator.left + 10,
                  width: Math.max(0, indicator.width - 20),
                  opacity: indicator.ready ? 1 : 0,
                }}
              />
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
                  className="practice-tab-enter h-full"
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

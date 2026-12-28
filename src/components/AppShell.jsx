import { useCallback, useEffect, useMemo, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { Sidebar } from './Sidebar.jsx';
import { MobileNav } from './MobileNav.jsx';
import { CommandPalette } from './CommandPalette.jsx';
import { OverlayHost } from './OverlayHost.jsx';
import { PracticePanel } from './practice/PracticePanel.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useRouter } from '../lib/router.jsx';
import { useSwipeBack } from '../hooks/useSwipeBack.js';
import { findChapter, findResource } from '../lib/library.js';

const ROOT_ROUTES = new Set(['dashboard', 'review', 'stats', 'search', 'settings']);

/** Cible de repli quand le geste retour n'a pas d'entrée d'historique interne à dépiler. */
function swipeFallback(route, subjects) {
  if (route.name === 'chapter') {
    const subjectId = findChapter(subjects, route.id)?.subject.id;
    return subjectId ? `/subjects/${subjectId}` : '/';
  }
  if (route.name === 'resource') {
    const chapterId = findResource(subjects, route.id)?.chapter.id;
    return chapterId ? `/chapters/${chapterId}` : '/';
  }
  if (route.name === 'review') return '/review';
  return '/';
}

function readOnline() {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

/**
 * Coque de l'application : barre latérale desktop / tiroir mobile (masqués en mode
 * concentration), bannière hors ligne, contenu à transitions orientées, navigation
 * basse sur les racines, geste de retour tactile, palette, modales et panneau d'entraînement.
 */
export function AppShell({ children }) {
  const { pathname, route, transition, back } = useRouter();
  const {
    modal,
    confirm,
    paletteOpen,
    sidebarOpen,
    practice,
    reviewFocus,
    closePractice,
    runBack,
  } = useUi();
  const { subjects } = useLibrary();
  const [online, setOnline] = useState(readOnline);
  const [servedFromCache, setServedFromCache] = useState(false);

  const reviewSession = route.name === 'review' && Boolean(reviewFocus);
  const focusMode = route.name === 'resource' || reviewSession;
  const showMobileNav = ROOT_ROUTES.has(route.name) && !focusMode;
  const canSwipeBack =
    route.name === 'subject' || route.name === 'chapter' || route.name === 'resource' || reviewSession;
  const gestureBlocked = Boolean(modal || confirm || paletteOpen || sidebarOpen || practice);
  const fallback = useMemo(() => swipeFallback(route, subjects), [route, subjects]);

  const handleSwipeComplete = useCallback(() => {
    if (runBack()) return;
    back(fallback);
  }, [runBack, back, fallback]);

  const swipe = useSwipeBack({
    enabled: canSwipeBack,
    blocked: gestureBlocked,
    onComplete: handleSwipeComplete,
  });

  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      setServedFromCache(false);
    };
    const handleOffline = () => setOnline(false);
    const handleCachedResponse = () => setServedFromCache(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('studyai:offline-response', handleCachedResponse);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('studyai:offline-response', handleCachedResponse);
    };
  }, []);

  // Changer de page referme le panneau d’entraînement (il est lié à un chapitre précis).
  useEffect(() => {
    closePractice();
  }, [pathname, closePractice]);

  const showOfflineBanner = !online || servedFromCache;

  return (
    <div className="app-grid flex h-dvh overflow-hidden">
      {!focusMode ? <Sidebar /> : null}
      <div
        className="app-main-column flex min-w-0 flex-1 flex-col"
        data-offline={showOfflineBanner ? 'true' : undefined}
      >
        {showOfflineBanner ? (
          <div
            role="status"
            aria-live="polite"
            data-offline-banner=""
            className="offline-banner flex shrink-0 items-center justify-center gap-2 px-3 py-1.5 text-xs leading-snug font-medium"
          >
            <WifiOff size={14} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 text-center">
              {!online
                ? 'Hors ligne — les données enregistrées restent consultables ; les modifications attendent le réseau.'
                : 'Serveur injoignable — affichage des dernières données enregistrées.'}
            </span>
          </div>
        ) : null}
        <main id="contenu" className="relative min-h-0 flex-1 overflow-hidden">
          {canSwipeBack && !gestureBlocked ? (
            <div
              aria-hidden="true"
              data-swipe-rail=""
              className="swipe-rail absolute inset-y-0 left-0 z-[5] w-5"
            />
          ) : null}
          <div
            key={pathname}
            style={swipe.style}
            className={`page-transition page-transition--${transition.direction} h-full ${
              swipe.dragging ? 'page-transition--gesture' : ''
            }`}
            data-direction={transition.direction}
          >
            {children}
          </div>
        </main>
        {showMobileNav ? <MobileNav /> : null}
      </div>
      <PracticePanel />
      <OverlayHost />
      <CommandPalette />
    </div>
  );
}

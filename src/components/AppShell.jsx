import { useEffect } from 'react';
import { Sidebar } from './Sidebar.jsx';
import { Topbar } from './Topbar.jsx';
import { MobileNav } from './MobileNav.jsx';
import { CommandPalette } from './CommandPalette.jsx';
import { OverlayHost } from './OverlayHost.jsx';
import { PracticePanel } from './practice/PracticePanel.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useRouter } from '../lib/router.jsx';

/** Coque de l'application : barre latérale, barre supérieure, contenu, navigation mobile, palette, modales et entraînement. */
export function AppShell({ children }) {
  const { pathname, transition } = useRouter();
  const { closePractice } = useUi();

  // Changer de page referme le panneau d’entraînement (il est lié à un chapitre précis).
  useEffect(() => {
    closePractice();
  }, [pathname, closePractice]);

  return (
    <div className="app-grid flex h-dvh overflow-hidden">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <main id="contenu" className="min-h-0 flex-1 overflow-hidden">
          <div
            key={pathname}
            className={`page-transition page-transition--${transition.direction} h-full`}
            data-direction={transition.direction}
          >
            {children}
          </div>
        </main>
        <MobileNav />
      </div>
      <PracticePanel />
      <OverlayHost />
      <CommandPalette />
    </div>
  );
}

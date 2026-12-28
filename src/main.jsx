import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/instrument-sans';
import '@fontsource-variable/newsreader';
import '@fontsource-variable/jetbrains-mono';
import './styles/index.css';
import { RouterProvider } from './lib/router.jsx';
import { ErrorBoundary } from './components/ErrorBoundary.jsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { ReadingProvider } from './context/ReadingContext.jsx';
import { ToastProvider } from './context/ToastContext.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { SettingsProvider } from './context/SettingsContext.jsx';
import { LibraryProvider } from './context/LibraryContext.jsx';
import { GamificationProvider } from './context/GamificationContext.jsx';
import { UiProvider } from './context/UiContext.jsx';
import App from './App.jsx';

const container = document.getElementById('root');
if (!container) {
  throw new Error('Élément #root introuvable dans index.html : impossible de monter StudyAI.');
}

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>
      <ThemeProvider>
        <ReadingProvider>
          <ToastProvider>
            <AuthProvider>
              <SettingsProvider>
                <LibraryProvider>
                  <GamificationProvider>
                    <UiProvider>
                      <RouterProvider>
                        <App />
                      </RouterProvider>
                    </UiProvider>
                  </GamificationProvider>
                </LibraryProvider>
              </SettingsProvider>
            </AuthProvider>
          </ToastProvider>
        </ReadingProvider>
      </ThemeProvider>
    </ErrorBoundary>
  </StrictMode>,
);

// PWA : le service worker n'est enregistré qu'en production (build servi par le serveur).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Installation hors ligne indisponible (navigateur ou contexte non sécurisé) : l'app reste fonctionnelle.
    });
  });
}

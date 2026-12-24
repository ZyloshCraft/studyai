import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/instrument-sans';
import '@fontsource-variable/newsreader';
import '@fontsource-variable/jetbrains-mono';
import './styles/index.css';
import { RouterProvider } from './lib/router.jsx';
import { ErrorBoundary } from './components/ErrorBoundary.jsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { ToastProvider } from './context/ToastContext.jsx';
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
        <ToastProvider>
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
        </ToastProvider>
      </ThemeProvider>
    </ErrorBoundary>
  </StrictMode>,
);

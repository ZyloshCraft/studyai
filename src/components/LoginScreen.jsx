import { useState } from 'react';
import { Eye, EyeOff, Loader2, LogIn, Moon, Sun } from 'lucide-react';
import { BrandMark } from './BrandMark.jsx';
import { useTheme } from '../context/ThemeContext.jsx';

function ThemeToggle() {
  const { isDark, toggleTheme } = useTheme();
  return (
    <button
      type="button"
      onClick={toggleTheme}
      className="btn btn-ghost btn-icon shrink-0"
      title={isDark ? 'Passer en thème clair' : 'Passer en thème sombre'}
      aria-label={isDark ? 'Passer en thème clair' : 'Passer en thème sombre'}
      aria-pressed={isDark}
    >
      {isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
    </button>
  );
}

/** Écran de connexion par code d'accès (affiché quand l'API est protégée). */
export function LoginScreen({ onLogin }) {
  const [code, setCode] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    const value = code.trim();
    if (!value) {
      setError('Saisissez le code d’accès.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await onLogin(value);
    } catch (loginError) {
      setError(loginError?.message || 'Connexion impossible. Réessayez.');
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-dvh items-center justify-center bg-canvas px-4 py-8">
      <div className="topbar-safe absolute top-3 right-3">
        <ThemeToggle />
      </div>
      <main className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <BrandMark className="h-8 w-8 shrink-0 text-accent" />
          <p className="mt-3 font-display text-2xl leading-none font-medium text-fg">StudyAI</p>
          <p className="kicker mt-4">Accès privé</p>
          <h1 className="mt-2 font-display text-2xl leading-tight font-medium text-fg sm:text-3xl">
            Entrez votre code d’accès
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-muted">
            Votre bibliothèque de révision est protégée. Saisissez le code pour ouvrir la session sur cet appareil.
          </p>
        </div>

        <form onSubmit={submit} className="panel px-4 py-5 sm:px-5" noValidate>
          <label htmlFor="access-code" className="text-dense font-medium text-fg">
            Code d’accès
          </label>
          <div className="relative mt-1.5">
            <input
              id="access-code"
              name="code"
              type={visible ? 'text' : 'password'}
              value={code}
              onChange={(event) => {
                setCode(event.target.value);
                if (error) setError('');
              }}
              className="field pr-12"
              autoComplete="current-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              maxLength={200}
              aria-invalid={error ? 'true' : undefined}
              aria-describedby={error ? 'access-code-error' : undefined}
              disabled={submitting}
            />
            <button
              type="button"
              onClick={() => setVisible((previous) => !previous)}
              className="absolute top-1/2 right-1 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-dim transition-colors hover:bg-raised hover:text-fg sm:h-9 sm:w-9"
              aria-label={visible ? 'Masquer le code' : 'Afficher le code'}
              aria-pressed={visible}
              title={visible ? 'Masquer le code' : 'Afficher le code'}
            >
              {visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
            </button>
          </div>

          {error ? (
            <p id="access-code-error" role="alert" className="mt-2.5 text-dense leading-relaxed text-danger">
              {error}
            </p>
          ) : null}

          <button type="submit" className="btn btn-primary mt-4 w-full" disabled={submitting}>
            {submitting ? (
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            ) : (
              <LogIn size={16} aria-hidden="true" />
            )}
            {submitting ? 'Vérification…' : 'Ouvrir StudyAI'}
          </button>
          <p className="mt-3 text-xs leading-relaxed text-dim">
            La session reste ouverte 30 jours sur cet appareil. Vous pourrez vous déconnecter depuis le menu.
          </p>
        </form>
      </main>
    </div>
  );
}

/** Écran d'attente pendant la vérification de la session. */
export function AuthLoadingScreen() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-canvas px-4">
      <BrandMark className="h-7 w-7 shrink-0 text-accent" />
      <p className="text-sm text-muted" role="status">
        Vérification de la session…
      </p>
    </div>
  );
}

/** Écran d'erreur si le serveur ne répond pas au démarrage. */
export function AuthErrorScreen({ message, onRetry }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-4">
      <div className="panel w-full max-w-sm px-5 py-5 text-center">
        <BrandMark className="mx-auto h-7 w-7 shrink-0 text-accent" />
        <h1 className="mt-3 font-display text-2xl leading-tight font-medium text-fg">Serveur injoignable</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted" role="alert">
          {message || 'Impossible de joindre StudyAI pour le moment.'}
        </p>
        <button type="button" className="btn btn-primary mt-4 w-full" onClick={onRetry}>
          Réessayer
        </button>
      </div>
    </div>
  );
}

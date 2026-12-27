import { useEffect, useState } from 'react';
import { Brain, CalendarClock, Flame, Play, RefreshCw, Trophy } from 'lucide-react';
import { Link } from '../lib/router.jsx';
import { api } from '../lib/api.js';
import { useGamification } from '../context/GamificationContext.jsx';
import { formatNumber, pluralize } from '../lib/format.js';
import { formatReviewDayShort, relativeDayLabel } from '../lib/review.js';

/**
 * Carte « Révision du jour » du tableau de bord : l'action principale de
 * l'écran. Elle résume les questions dues, la progression du jour et la
 * série en cours, puis mène à /review.
 */
export function ReviewPlanCard({ version = 0 }) {
  const { summary: progress } = useGamification();
  const [state, setState] = useState({ status: 'loading', data: null, error: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((previous) => ({
      status: previous.data ? 'ready' : 'loading',
      data: previous.data,
      error: null,
    }));
    api
      .getReviewToday()
      .then((data) => {
        if (cancelled) return;
        setState({ status: 'ready', data, error: null });
      })
      .catch((error) => {
        if (cancelled) return;
        setState((previous) => ({
          status: previous.data ? 'ready' : 'error',
          data: previous.data,
          error,
        }));
      });
    return () => {
      cancelled = true;
    };
  }, [tick, version]);

  const { status, data, error } = state;
  const summary = data?.summary;
  const hasDue = Boolean(summary && summary.dueCount > 0);
  const progressRatio =
    summary && summary.plannedToday > 0
      ? Math.min(1, Math.max(0, summary.reviewedToday / summary.plannedToday))
      : 0;
  const neglectedCount = data?.neglectedChapters?.length ?? 0;

  return (
    <section aria-label="Révision du jour" className="panel mt-4 overflow-hidden sm:mt-6">
      <div className="p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="kicker">
              <Brain size={16} aria-hidden="true" />
              Révision du jour
            </p>

            {status === 'loading' ? (
              <div className="mt-2" role="status" aria-live="polite">
                <div className="h-7 w-56 max-w-full rounded-md bg-line" aria-hidden="true" />
                <p className="mt-2 text-sm text-muted">Chargement du plan de révision…</p>
              </div>
            ) : null}

            {status === 'error' && !summary ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <p className="text-sm text-danger">Plan de révision indisponible.</p>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setTick((value) => value + 1)}
                >
                  <RefreshCw size={16} aria-hidden="true" />
                  Réessayer
                </button>
              </div>
            ) : null}

            {summary ? (
              <>
                {hasDue ? (
                  <h2 className="mt-2 font-display text-2xl leading-snug font-medium text-fg sm:text-3xl">
                    <span className="marker tabular-nums">{formatNumber(summary.dueCount)}</span>{' '}
                    {summary.dueCount > 1 ? 'questions à réviser' : 'question à réviser'}
                  </h2>
                ) : (
                  <h2 className="mt-2 font-display text-2xl leading-snug font-medium text-fg sm:text-3xl">
                    Tout est à jour
                  </h2>
                )}

                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {summary.errorCount > 0 ? (
                    <span className="chip chip-danger">
                      {pluralize(summary.errorCount, 'erreur')} de quiz en priorité
                    </span>
                  ) : null}
                  {summary.reviewCount > 0 ? (
                    <span className="chip">
                      {pluralize(summary.reviewCount, 'révision espacée')}
                    </span>
                  ) : null}
                  {!hasDue && summary.nextDueDay ? (
                    <span className="chip chip-accent">
                      <CalendarClock size={16} aria-hidden="true" />
                      Prochaine {relativeDayLabel(summary.nextDueDay, summary.today)}
                    </span>
                  ) : null}
                </div>

                {summary.plannedToday > 0 ? (
                  <div className="mt-4 max-w-md">
                    <div className="flex items-center justify-between gap-2 text-xs text-dim tabular-nums">
                      <span>Progression du jour</span>
                      <span>
                        {formatNumber(summary.reviewedToday)} / {formatNumber(summary.plannedToday)}
                      </span>
                    </div>
                    <div
                      className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-line"
                      role="progressbar"
                      aria-label="Progression de la révision du jour"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(progressRatio * 100)}
                    >
                      <div
                        className="h-full origin-left rounded-full bg-accent transition-transform duration-500 ease-paper"
                        style={{ transform: `scaleX(${progressRatio})` }}
                      />
                    </div>
                  </div>
                ) : null}

                {progress ? (
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                    <span className="inline-flex items-center gap-1.5">
                      <Flame
                        size={16}
                        className={progress.streak > 0 ? 'text-warn' : 'text-dim'}
                        aria-hidden="true"
                      />
                      {progress.streak > 0
                        ? `Série de ${formatNumber(progress.streak)} jour${progress.streak > 1 ? 's' : ''}`
                        : 'Lancez votre série aujourd’hui'}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Trophy size={16} className="text-accent" aria-hidden="true" />
                      Niveau {formatNumber(progress.level)}
                    </span>
                    {summary.nextDueDay && hasDue ? (
                      <span className="inline-flex items-center gap-1.5">
                        <CalendarClock size={16} className="text-dim" aria-hidden="true" />
                        Prochaine {relativeDayLabel(summary.nextDueDay, summary.today)}
                      </span>
                    ) : null}
                  </div>
                ) : null}

                {neglectedCount > 0 ? (
                  <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-muted">
                    <CalendarClock size={16} className="text-warn" aria-hidden="true" />
                    {pluralize(neglectedCount, 'chapitre')} délaissé{neglectedCount > 1 ? 's' : ''} — à relancer
                    en bas du plan.
                  </p>
                ) : null}

                {status === 'error' && data ? (
                  <p className="mt-2 text-xs text-danger">
                    Actualisation impossible : {error?.message || 'erreur inconnue.'}
                  </p>
                ) : null}
              </>
            ) : null}
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs leading-relaxed text-muted">
            {summary
              ? summary.totalItems === 0
                ? 'Répondez à un quiz pour lancer vos révisions.'
                : hasDue
                  ? 'Les erreurs passent en premier, puis les révisions espacées.'
                  : 'Continuez à vous entraîner en attendant la prochaine échéance.'
              : status === 'loading'
                ? 'Vos questions dues arrivent dans un instant.'
                : 'La révision guidée sera disponible dès que le serveur répondra.'}
          </p>
          <Link
            to="/review"
            className={`btn w-full shrink-0 sm:w-auto ${hasDue ? 'btn-primary' : ''}`}
            title="Ouvrir le plan de révision guidée"
          >
            {hasDue ? <Play size={16} aria-hidden="true" /> : <Brain size={16} aria-hidden="true" />}
            {hasDue ? 'Commencer la révision' : 'Ouvrir le plan'}
          </Link>
        </div>
      </div>
    </section>
  );
}

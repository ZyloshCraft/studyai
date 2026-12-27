import { useEffect, useState } from 'react';
import { Brain, CalendarClock, Play, RefreshCw } from 'lucide-react';
import { Link } from '../lib/router.jsx';
import { api } from '../lib/api.js';
import { formatNumber, pluralize } from '../lib/format.js';
import { formatReviewDayShort, relativeDayLabel } from '../lib/review.js';

/**
 * Carte « Plan du jour » du tableau de bord : résumé de la révision guidée
 * (questions dues, erreurs en attente, progression) et accès direct à /review.
 */
export function ReviewPlanCard({ version = 0 }) {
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
  const progress =
    summary && summary.plannedToday > 0
      ? Math.min(1, Math.max(0, summary.reviewedToday / summary.plannedToday))
      : 0;
  const neglectedCount = data?.neglectedChapters?.length ?? 0;

  return (
    <section aria-label="Révision guidée" className="panel mt-6 overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
        <div className="min-w-0 flex-1">
          <p className="kicker">
            <Brain size={16} aria-hidden="true" />
            Révision guidée
          </p>
          <h2 className="mt-1.5 font-display text-2xl leading-snug font-medium text-fg">Plan du jour</h2>

          {status === 'loading' ? (
            <p className="mt-1.5 text-sm text-muted" role="status">
              Chargement du plan de révision…
            </p>
          ) : null}

          {status === 'error' ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <p className="text-sm text-danger">Plan de révision indisponible.</p>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setTick((value) => value + 1)}
              >
                <RefreshCw size={16} aria-hidden="true" />
                Réessayer
              </button>
            </div>
          ) : null}

          {summary ? (
            <>
              <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted">
                {hasDue
                  ? `${pluralize(summary.dueCount, 'question')} à revoir aujourd’hui${
                      summary.errorCount > 0
                        ? `, dont ${pluralize(summary.errorCount, 'erreur')} de quiz`
                        : ''
                    }.`
                  : 'Aucune question due aujourd’hui.'}{' '}
                {summary.reviewedToday > 0
                  ? `${formatNumber(summary.reviewedToday)} déjà révisée${summary.reviewedToday > 1 ? 's' : ''}.`
                  : ''}
                {summary.nextDueDay
                  ? ` Prochaine échéance ${relativeDayLabel(summary.nextDueDay, summary.today)} (${formatReviewDayShort(summary.nextDueDay)}).`
                  : ''}
              </p>

              {summary.plannedToday > 0 ? (
                <div className="mt-3 max-w-md">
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
                    aria-valuenow={Math.round(progress * 100)}
                  >
                    <div
                      className="h-full origin-left rounded-full bg-accent transition-transform duration-500 ease-paper"
                      style={{ transform: `scaleX(${progress})` }}
                    />
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </div>

        <Link
          to="/review"
          className={`btn shrink-0 ${hasDue ? 'btn-primary' : ''}`}
          title="Ouvrir le plan de révision guidée"
        >
          {hasDue ? <Play size={16} aria-hidden="true" /> : <Brain size={16} aria-hidden="true" />}
          {hasDue ? 'Commencer la révision' : 'Ouvrir le plan'}
        </Link>
      </div>

      {summary ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line bg-canvas/40 px-5 py-2.5 text-xs text-muted">
          <span>
            Erreurs de quiz :{' '}
            <span className="font-medium text-fg tabular-nums">{formatNumber(summary.errorCount)}</span>
          </span>
          <span>
            Révisions espacées :{' '}
            <span className="font-medium text-fg tabular-nums">{formatNumber(summary.reviewCount)}</span>
          </span>
          <span>
            En révision :{' '}
            <span className="font-medium text-fg tabular-nums">{formatNumber(summary.totalItems)}</span>
          </span>
          {neglectedCount > 0 ? (
            <span className="inline-flex items-center gap-1">
              <CalendarClock size={16} className="text-warn" aria-hidden="true" />
              {pluralize(neglectedCount, 'chapitre')} délaissé{neglectedCount > 1 ? 's' : ''}
            </span>
          ) : null}
          {status === 'error' && data ? (
            <span className="text-danger">Actualisation impossible : {error?.message || 'erreur inconnue.'}</span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

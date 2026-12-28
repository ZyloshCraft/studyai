import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Flame, RefreshCw, TrendingUp, Trophy } from 'lucide-react';
import { Link } from '../lib/router.jsx';
import { api } from '../lib/api.js';
import { useLibrary } from '../context/LibraryContext.jsx';
import { PageContainer } from '../components/Page.jsx';
import { RootHeader } from '../components/PageHeader.jsx';
import {
  ConnectionErrorState,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../components/States.jsx';
import { formatNumber, pluralize } from '../lib/format.js';

const longDayFormatter = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const rangeYearFormatter = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

function parseDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const date = new Date(`${day}T12:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatLongDay(day) {
  const date = parseDay(day);
  return date ? longDayFormatter.format(date) : 'jour inconnu';
}

function formatRange(startDay, endDay) {
  const start = parseDay(startDay);
  const end = parseDay(endDay);
  if (!start || !end) return '';
  return `du ${rangeYearFormatter.format(start)} au ${rangeYearFormatter.format(end)}`;
}

function formatGrade(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${value.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}/20`;
}

function percentText(value) {
  return typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value)} %` : '—';
}

function clampPercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/** Barre de réussite : `aria-valuenow` porte le pourcentage (0 quand aucune donnée). */
function MeterBar({ value, label }) {
  const safe = clampPercent(value);
  const hasValue = typeof value === 'number' && Number.isFinite(value);
  return (
    <div
      className="h-1.5 w-full overflow-hidden rounded-full bg-line"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={safe}
      aria-valuetext={hasValue ? `${safe} %` : 'Aucune donnée'}
    >
      <div className="h-full rounded-full bg-accent" style={{ width: `${safe}%` }} />
    </div>
  );
}

function heatLevel(xp, maxXp) {
  if (!Number.isFinite(xp) || xp <= 0 || !Number.isFinite(maxXp) || maxXp <= 0) return 0;
  return Math.max(1, Math.min(4, Math.ceil((xp / maxXp) * 4)));
}

function StatTile({ label, value, hint, accent = false }) {
  return (
    <div className="bg-panel px-4 py-3.5">
      <p className="text-xs font-medium text-dim">{label}</p>
      <p
        className={`mt-1 font-display text-2xl leading-none font-medium tabular-nums ${
          accent ? 'text-accent' : 'text-fg'
        }`}
      >
        {value}
      </p>
      {hint ? <p className="mt-1.5 text-xs leading-snug text-muted">{hint}</p> : null}
    </div>
  );
}

function StatsContent({ stats }) {
  const totals = stats.totals ?? {};
  const gamification = stats.gamification ?? {};
  const bySubject = Array.isArray(stats.bySubject) ? stats.bySubject : [];
  const byQuestionType = Array.isArray(stats.byQuestionType) ? stats.byQuestionType : [];
  const heatmap = stats.heatmap ?? { entries: [] };
  const retention = stats.retention ?? {};
  const memory = stats.memory ?? {};

  const level = Number(gamification.level) || 1;
  const totalXp = Number(gamification.totalXp) || 0;
  const streak = Number(gamification.streak) || 0;
  const todayXp = Number(gamification.todayXp) || 0;
  const todayActions = Number(gamification.todayActions) || 0;
  const progressRatio = Math.min(1, Math.max(0, Number(gamification.progress) || 0));
  const xpIntoLevel = Number(gamification.xpIntoLevel) || 0;
  const xpForNextLevel = Number(gamification.xpForNextLevel) || 0;
  const xpRemaining = Math.max(0, Number(gamification.xpRemaining) || 0);

  const heatEntries = useMemo(
    () => (Array.isArray(heatmap.entries) ? heatmap.entries : []),
    [heatmap.entries],
  );
  const heatStats = useMemo(() => {
    let activeDays = 0;
    let totalHeatXp = 0;
    let maxXp = Number.isFinite(Number(heatmap.maxXp)) ? Number(heatmap.maxXp) : 0;
    for (const entry of heatEntries) {
      const xp = Number(entry?.xp) || 0;
      const actions = Number(entry?.actions) || 0;
      if (xp > 0 || actions > 0) activeDays += 1;
      totalHeatXp += xp;
      if (xp > maxXp) maxXp = xp;
    }
    return { activeDays, totalHeatXp, maxXp };
  }, [heatEntries, heatmap.maxXp]);

  const periodDays = Number(heatmap.periodDays) || heatEntries.length || 84;
  const retentionDays = Number(retention.days) || 30;
  const retentionReviewed = Number(retention.reviewed) || 0;
  const retentionCorrect = Number(retention.correct) || 0;
  const retentionRate =
    typeof retention.rate === 'number' && Number.isFinite(retention.rate) ? retention.rate : null;

  const rangeLabel = formatRange(heatmap.startDay, heatmap.endDay);
  const heatLabel = `Activité sur ${periodDays} jours : ${pluralize(heatStats.activeDays, 'jour actif', 'jours actifs')}, ${formatNumber(heatStats.totalHeatXp)} XP au total.`;

  return (
    <div className="space-y-9">
      {/* ── Niveau, XP et série ─────────────────────────────────── */}
      <section aria-label="Niveau et activité" className="panel p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-4">
          <div className="flex items-center gap-3.5">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <Trophy size={22} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-medium text-dim">Niveau</p>
              <p className="font-display text-3xl leading-none font-medium text-fg tabular-nums">
                {formatNumber(level)}
              </p>
              <p className="mt-1.5 text-xs text-muted tabular-nums">
                {formatNumber(totalXp)} XP au total
              </p>
            </div>
          </div>

          <div className="flex min-w-0 items-start gap-2.5 rounded-xl bg-surface/70 px-3.5 py-2.5">
            <Flame
              size={18}
              className={`mt-0.5 shrink-0 ${streak > 0 ? 'text-warn' : 'text-dim'}`}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-sm leading-snug font-medium text-fg">
                {streak > 0
                  ? `Série de ${pluralize(streak, 'jour')}`
                  : 'Aucune série en cours'}
              </p>
              <p className="mt-0.5 text-xs leading-snug text-dim">
                {streak > 0
                  ? 'Revenez chaque jour pour la prolonger.'
                  : 'Révisez aujourd’hui pour lancer votre série.'}
              </p>
            </div>
          </div>
        </div>

        <div className="mt-5">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted tabular-nums">
            <span>
              {formatNumber(xpIntoLevel)} / {formatNumber(xpForNextLevel)} XP
            </span>
            <span>{formatNumber(xpRemaining)} XP avant le niveau suivant</span>
          </div>
          <div
            className="mt-2 h-2 w-full overflow-hidden rounded-full bg-line"
            role="progressbar"
            aria-label="Progression vers le niveau suivant"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progressRatio * 100)}
          >
            <div
              className="h-full origin-left rounded-full bg-accent"
              style={{ transform: `scaleX(${progressRatio})` }}
            />
          </div>
          <p className="mt-3 text-xs leading-relaxed text-dim">
            Aujourd’hui : {formatNumber(todayXp)} XP · {pluralize(todayActions, 'action')} ·{' '}
            {pluralize(Number(gamification.totalActions) || 0, 'action')} depuis le début.
          </p>
        </div>
      </section>

      {/* ── Totaux ─────────────────────────────────────────────── */}
      <section aria-label="Totaux">
        <h2 className="section-title">Vue d’ensemble</h2>
        <div className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-4">
          <StatTile
            label="Ressources terminées"
            value={formatNumber(Number(totals.resourcesCompleted) || 0)}
            hint={`sur ${pluralize(Number(totals.resources) || 0, 'ressource')}`}
          />
          <StatTile
            label="Questions répondues"
            value={formatNumber(Number(totals.answeredQuestions) || 0)}
            hint={`Réussite : ${percentText(totals.accuracy)}`}
          />
          <StatTile
            label="Révisions"
            value={formatNumber(Number(totals.reviewed) || 0)}
            hint={`Sur ${retentionDays} jours : ${percentText(retentionRate)}`}
          />
          <StatTile
            label="Jours actifs"
            value={formatNumber(Number(totals.activeDays) || 0)}
            hint={`${pluralize(Number(totals.subjects) || 0, 'matière')} · ${pluralize(Number(totals.chapters) || 0, 'chapitre')}`}
          />
        </div>
      </section>

      {/* ── Réussite par matière ───────────────────────────────── */}
      <section aria-label="Réussite par matière">
        <h2 className="section-title">Réussite par matière</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Quiz et révisions confondus, avec la moyenne aux exercices notés sur 20.
        </p>
        {bySubject.length === 0 ? (
          <p className="mt-4 text-sm text-muted">Aucune matière active pour l’instant.</p>
        ) : (
          <ul className="mt-4 divide-y divide-line border-y border-line">
            {bySubject.map((subject) => {
              const answered = Number(subject.answered) || 0;
              const reviewed = Number(subject.reviewed) || 0;
              const submissions = Number(subject.exerciseSubmissions) || 0;
              const accuracy =
                typeof subject.accuracy === 'number' && Number.isFinite(subject.accuracy)
                  ? subject.accuracy
                  : null;
              const reviewAccuracy =
                typeof subject.reviewAccuracy === 'number' && Number.isFinite(subject.reviewAccuracy)
                  ? subject.reviewAccuracy
                  : null;
              const combinedAccuracy =
                typeof subject.combinedAccuracy === 'number' &&
                Number.isFinite(subject.combinedAccuracy)
                  ? subject.combinedAccuracy
                  : null;
              const hasActivity = (Number(subject.combinedAnswered) || 0) > 0 || submissions > 0;
              return (
                <li key={subject.id} className="py-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <Link
                      to={`/subjects/${subject.id}`}
                      className="inline-flex min-h-11 min-w-11 items-center font-display text-lg leading-snug font-medium break-words text-fg hover:text-accent"
                    >
                      {subject.name}
                    </Link>
                    <span className="shrink-0 text-xs text-dim tabular-nums">
                      {pluralize(Number(subject.chapters) || 0, 'chapitre')} ·{' '}
                      {pluralize(Number(subject.resources) || 0, 'ressource')}
                    </span>
                  </div>

                  <div className="mt-2.5 flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <MeterBar
                        value={combinedAccuracy}
                        label={`Taux de réussite en ${subject.name}`}
                      />
                    </div>
                    <span className="w-12 shrink-0 text-right text-sm font-medium text-fg tabular-nums">
                      {percentText(combinedAccuracy)}
                    </span>
                  </div>

                  {hasActivity ? (
                    <p className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                      <span>
                        Quiz :{' '}
                        {answered === 0
                          ? 'aucune réponse'
                          : `${pluralize(answered, 'réponse')} · ${percentText(accuracy)}`}
                      </span>
                      <span>
                        Révisions :{' '}
                        {reviewed === 0
                          ? 'aucune'
                          : `${formatNumber(reviewed)} · ${percentText(reviewAccuracy)}`}
                      </span>
                      <span>
                        Exercices :{' '}
                        {submissions === 0
                          ? 'aucun rendu'
                          : `${pluralize(submissions, 'rendu')} · ${formatGrade(subject.exerciseAverage)}`}
                      </span>
                    </p>
                  ) : (
                    <p className="mt-2.5 text-xs text-dim">Aucune activité pour l’instant.</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* ── Réussite par type de question ──────────────────────── */}
      <section aria-label="Réussite par type de question">
        <h2 className="section-title">Par type de question</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Les questions des séries de quiz, réparties par format.
        </p>
        {byQuestionType.length === 0 ? (
          <p className="mt-4 text-sm text-muted">Aucun type de question disponible.</p>
        ) : (
          <ul className="mt-4 divide-y divide-line border-y border-line">
            {byQuestionType.map((item) => {
              const answered = Number(item.answered) || 0;
              const accuracy =
                typeof item.accuracy === 'number' && Number.isFinite(item.accuracy)
                  ? item.accuracy
                  : null;
              return (
                <li key={item.type} className="py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <span className="text-sm font-medium text-fg">{item.label}</span>
                    <span className="text-xs text-muted tabular-nums">
                      {answered === 0
                        ? 'Aucune réponse'
                        : `${formatNumber(Number(item.correct) || 0)}/${formatNumber(answered)} · ${percentText(accuracy)}`}
                    </span>
                  </div>
                  <div className="mt-2">
                    <MeterBar value={accuracy} label={`Réussite ${item.label}`} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* ── Activité (carte de chaleur) ────────────────────────── */}
      <section aria-label="Activité">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 className="section-title">Activité</h2>
          {rangeLabel ? <p className="text-xs text-dim">{rangeLabel}</p> : null}
        </div>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Chaque case représente un jour ; la couleur s’intensifie avec l’XP gagnée.
        </p>
        <div className="mt-4 rounded-xl border border-line bg-panel p-4">
          <div
            className="heat-grid"
            role="img"
            aria-label={heatLabel}
          >
            {heatEntries.map((entry) => {
              const xp = Number(entry?.xp) || 0;
              const actions = Number(entry?.actions) || 0;
              return (
                <span
                  key={entry.day}
                  className="heat-cell"
                  data-level={heatLevel(xp, heatStats.maxXp)}
                  data-day={entry.day}
                  title={`${formatLongDay(entry.day)} : ${formatNumber(xp)} XP · ${pluralize(actions, 'action')}`}
                  aria-hidden="true"
                />
              );
            })}
          </div>
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs text-dim">
            <span className="tabular-nums">
              {pluralize(heatStats.activeDays, 'jour actif', 'jours actifs')} sur {periodDays} ·{' '}
              {formatNumber(heatStats.totalHeatXp)} XP
            </span>
            <span className="flex items-center gap-1.5" aria-hidden="true">
              Moins
              {[0, 1, 2, 3, 4].map((level) => (
                <span key={level} className="heat-cell inline-block h-3 w-3" data-level={level} />
              ))}
              Plus
            </span>
          </div>
        </div>
      </section>

      {/* ── Rétention ──────────────────────────────────────────── */}
      <section aria-label="Rétention">
        <h2 className="section-title">Rétention à {retentionDays} jours</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Part de bonnes réponses aux questions déjà rencontrées, sur les {retentionDays} derniers jours.
        </p>
        <div className="mt-4 flex flex-wrap items-end gap-x-5 gap-y-2">
          <p className="font-display text-4xl leading-none font-medium text-fg tabular-nums">
            {percentText(retentionRate)}
          </p>
          <p className="pb-0.5 text-sm text-muted">
            {retentionReviewed === 0
              ? 'Aucune révision sur la période.'
              : `${formatNumber(retentionCorrect)} ${retentionCorrect > 1 ? 'bonnes réponses' : 'bonne réponse'} sur ${pluralize(retentionReviewed, 'révision')}`}
          </p>
        </div>
        <div className="mt-3 max-w-md">
          <MeterBar value={retentionRate} label={`Rétention à ${retentionDays} jours`} />
        </div>
      </section>

      {/* ── Mémoire et file de révision ────────────────────────── */}
      <section aria-label="Mémoire">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div className="min-w-0">
            <h2 className="section-title">Mémoire</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">
              {Number(memory.total) > 0
                ? `${pluralize(Number(memory.total) || 0, 'question')} suivie${Number(memory.total) > 1 ? 's' : ''} pour la révision espacée.`
                : 'Aucune question en mémoire pour l’instant : lancez une révision pour en créer.'}
            </p>
          </div>
          <Link to="/review" className="btn btn-sm shrink-0">
            {Number(memory.dueToday) > 0
              ? `Réviser (${formatNumber(Number(memory.dueToday))})`
              : 'Ouvrir la révision'}
          </Link>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-4">
          <div className="bg-panel px-4 py-3.5">
            <dt className="text-xs font-medium text-dim">À revoir aujourd’hui</dt>
            <dd
              className={`mt-1 font-display text-2xl leading-none font-medium tabular-nums ${
                Number(memory.dueToday) > 0 ? 'text-accent' : 'text-fg'
              }`}
            >
              {formatNumber(Number(memory.dueToday) || 0)}
            </dd>
          </div>
          <div className="bg-panel px-4 py-3.5">
            <dt className="text-xs font-medium text-dim">En apprentissage</dt>
            <dd className="mt-1 font-display text-2xl leading-none font-medium text-fg tabular-nums">
              {formatNumber(Number(memory.learning) || 0)}
            </dd>
          </div>
          <div className="bg-panel px-4 py-3.5">
            <dt className="text-xs font-medium text-dim">En révision</dt>
            <dd className="mt-1 font-display text-2xl leading-none font-medium text-fg tabular-nums">
              {formatNumber(Number(memory.review) || 0)}
            </dd>
          </div>
          <div className="bg-panel px-4 py-3.5">
            <dt className="text-xs font-medium text-dim">Maîtrisées</dt>
            <dd className="mt-1 font-display text-2xl leading-none font-medium text-fg tabular-nums">
              {formatNumber(Number(memory.mastered) || 0)}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}

export function StatsPage() {
  const { version } = useLibrary();
  const [state, setState] = useState({ status: 'loading', data: null, error: null });
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const requestId = useRef(0);

  const reload = useCallback(() => setTick((value) => value + 1), []);

  useEffect(() => {
    requestId.current += 1;
    const id = requestId.current;
    setBusy(true);
    setState((previous) =>
      previous.data
        ? { ...previous, error: null }
        : { status: 'loading', data: null, error: null },
    );
    api
      .getStats()
      .then((data) => {
        if (id !== requestId.current) return;
        if (!data || typeof data !== 'object' || !data.totals || !data.gamification) {
          setState({ status: 'error', data: null, error: new Error('Réponse de statistiques invalide.') });
          return;
        }
        setState({ status: 'ready', data, error: null });
      })
      .catch((error) => {
        if (id !== requestId.current) return;
        setState((previous) =>
          previous.data
            ? { ...previous, error }
            : { status: 'error', data: null, error },
        );
      })
      .finally(() => {
        if (id === requestId.current) setBusy(false);
      });
    return () => {
      requestId.current += 1;
    };
  }, [version, tick]);

  const header = (
    <RootHeader
      title="Progrès"
      subtitle="Activité, réussite et mémoire de vos révisions."
      actions={
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          onClick={reload}
          disabled={busy}
          aria-label="Actualiser les statistiques"
          title="Actualiser"
        >
          <RefreshCw size={18} className={busy ? 'animate-spin' : ''} aria-hidden="true" />
        </button>
      }
    />
  );

  if (state.status === 'loading') {
    return (
      <PageContainer innerClassName="max-w-3xl">
        {header}
        <LoadingState label="Chargement des statistiques…" />
      </PageContainer>
    );
  }

  if (state.status === 'error' || !state.data) {
    const error = state.error;
    return (
      <PageContainer innerClassName="max-w-3xl">
        {header}
        {error?.code === 'NETWORK_ERROR' ? (
          <ConnectionErrorState message={error.message} onRetry={reload} />
        ) : (
          <ErrorState
            title="Statistiques indisponibles"
            message={error?.message}
            onRetry={reload}
          />
        )}
      </PageContainer>
    );
  }

  const stats = state.data;
  const totals = stats.totals ?? {};
  const gamification = stats.gamification ?? {};
  const isEmpty =
    (Number(totals.subjects) || 0) === 0 &&
    (Number(totals.resources) || 0) === 0 &&
    (Number(totals.answeredQuestions) || 0) === 0 &&
    (Number(totals.reviewed) || 0) === 0 &&
    (Number(totals.activeDays) || 0) === 0 &&
    (Number(gamification.totalXp) || 0) === 0;

  return (
    <PageContainer innerClassName="max-w-3xl">
      {header}

      {stats && state.error ? (
        <p
          role="status"
          className="mb-4 rounded-lg border border-warn/40 bg-warn/[0.06] px-3 py-2 text-xs leading-relaxed text-warn"
        >
          Actualisation impossible : les statistiques affichées datent de la dernière lecture réussie.
        </p>
      ) : null}

      {isEmpty ? (
        <EmptyState
          icon={TrendingUp}
          kicker="Progrès"
          title="Pas encore de progression à afficher"
          description="Ajoutez une matière, lisez un cours et lancez une révision : votre activité, votre réussite et votre mémoire apparaîtront ici."
        >
          <Link to="/" className="btn btn-primary">
            Aller à l’accueil
          </Link>
          <Link to="/review" className="btn">
            Ouvrir la révision
          </Link>
        </EmptyState>
      ) : (
        <StatsContent stats={stats} />
      )}
    </PageContainer>
  );
}

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Brain,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  ListChecks,
  Loader2,
  Play,
  RefreshCw,
  Trophy,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { Link } from '../lib/router.jsx';
import { api } from '../lib/api.js';
import { useGamification } from '../context/GamificationContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { PageContainer } from '../components/Page.jsx';
import { ErrorState, LoadingState } from '../components/States.jsx';
import { InlineError } from '../components/practice/Shared.jsx';
import { MarkdownView } from '../components/MarkdownView.jsx';
import { useCtrlEnter } from '../hooks/useCtrlEnter.js';
import { CHOICE_KINDS, MAX_QUIZ_TEXT_CHARS, difficultyLabel, quizKindLabel } from '../lib/practice.js';
import { formatNumber, pluralize } from '../lib/format.js';
import {
  formatReviewDay,
  formatReviewDayShort,
  neglectedActivityLabel,
  nextReviewLabel,
  overdueLabel,
  reviewReasonLabel,
  reviewStatusLabel,
  relativeDayLabel,
} from '../lib/review.js';

function answerMarker(type, index) {
  if (type === 'qcm') return String.fromCharCode(65 + index);
  if (type === 'true_false') return index === 0 ? 'V' : 'F';
  return String(index + 1);
}

function SummaryTile({ label, value, hint }) {
  return (
    <div className="rounded-lg border border-line bg-canvas/40 px-3.5 py-3">
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="mt-1 font-display text-2xl leading-none font-medium text-fg tabular-nums">{value}</dd>
      {hint ? <p className="mt-1.5 text-xs leading-snug text-dim">{hint}</p> : null}
    </div>
  );
}

function ReasonChip({ reason }) {
  return (
    <span className={reason === 'error' ? 'chip chip-danger' : 'chip chip-accent'}>
      {reviewReasonLabel(reason)}
    </span>
  );
}

function PlanOverview({ plan, onStart, onRefresh, refreshing, refreshError }) {
  const ui = useUi();
  const { summary, items, neglectedChapters } = plan;
  const progress = summary.plannedToday > 0 ? Math.min(1, summary.reviewedToday / summary.plannedToday) : 0;
  const extraDue = Math.max(0, summary.dueCount - items.length);
  const hasDue = summary.dueCount > 0;

  return (
    <div className="space-y-5 sm:space-y-6">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="kicker">
            <Brain size={16} aria-hidden="true" />
            Révision guidée
          </p>
          <h1 className="mt-1 font-display text-2xl leading-tight font-medium text-fg sm:text-4xl">
            Plan du jour
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted">
            Les erreurs reviennent le jour même, puis à 1, 3 et 7 jours jusqu’à maîtrise.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm shrink-0"
          onClick={onRefresh}
          disabled={refreshing}
          aria-busy={refreshing}
          aria-label="Actualiser le plan"
          title="Actualiser"
        >
          <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
          <span className="hidden sm:inline">Actualiser</span>
        </button>
      </header>

      {refreshError ? (
        <InlineError>Impossible d’actualiser le plan : {refreshError.message || 'erreur inconnue.'}</InlineError>
      ) : null}

      <section aria-label="Progression du jour" className="panel overflow-hidden">
        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-muted">Aujourd’hui</p>
              {hasDue ? (
                <h2 className="mt-1.5 font-display text-2xl leading-snug font-medium text-fg sm:text-3xl">
                  <span className="marker tabular-nums">{formatNumber(summary.dueCount)}</span>{' '}
                  {summary.dueCount > 1 ? 'questions à réviser' : 'question à réviser'}
                </h2>
              ) : (
                <h2 className="mt-1.5 font-display text-2xl leading-snug font-medium text-fg sm:text-3xl">
                  {summary.totalItems > 0 ? 'Tout est à jour' : 'Rien à réviser aujourd’hui'}
                </h2>
              )}
              <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-muted">
                {hasDue
                  ? summary.errorCount > 0
                    ? `${pluralize(summary.errorCount, 'erreur')} de quiz ${summary.errorCount > 1 ? 'passent' : 'passe'} en priorité${
                        extraDue > 0 ? ` · ${extraDue} autre${extraDue > 1 ? 's' : ''} ensuite` : ''
                      }.`
                    : 'Questions espacées prêtes à être révisées.'
                  : summary.totalItems > 0
                    ? summary.nextDueDay
                      ? `Prochaine révision ${relativeDayLabel(summary.nextDueDay, plan.today)} (${formatReviewDay(summary.nextDueDay)}).`
                      : 'Continuez à vous entraîner en attendant la prochaine échéance.'
                    : 'Les questions ratées en quiz arrivent ici automatiquement, le jour même.'}
              </p>
            </div>

            {items.length > 0 ? (
              <button type="button" className="btn btn-primary w-full sm:w-auto" onClick={onStart}>
                <Play size={16} aria-hidden="true" />
                Commencer ({items.length})
              </button>
            ) : null}
          </div>

          {summary.plannedToday > 0 ? (
            <div className="mt-5">
              <div className="flex items-center justify-between gap-2 text-xs text-muted tabular-nums">
                <span>Progression du jour</span>
                <span>
                  {formatNumber(summary.reviewedToday)} / {formatNumber(summary.plannedToday)} révisée
                  {summary.plannedToday > 1 ? 's' : ''}
                </span>
              </div>
              <div
                className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-line"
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

          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line pt-3 text-xs text-muted">
            <span>
              Erreurs de quiz :{' '}
              <span className="font-medium text-fg tabular-nums">{formatNumber(summary.errorCount)}</span>
            </span>
            <span>
              Révisions espacées :{' '}
              <span className="font-medium text-fg tabular-nums">{formatNumber(summary.reviewCount)}</span>
            </span>
            {summary.nextDueDay ? (
              <span className="inline-flex items-center gap-1">
                <CalendarClock size={16} className="text-dim" aria-hidden="true" />
                Prochaine : {relativeDayLabel(summary.nextDueDay, plan.today)} ({formatReviewDayShort(summary.nextDueDay)})
              </span>
            ) : null}
          </div>
        </div>
      </section>

      {items.length > 0 ? (
        <section aria-label="File de révision" className="panel overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
            <h2 className="font-display text-xl leading-snug font-medium text-fg">À réviser</h2>
            <span className="text-xs text-dim tabular-nums">{pluralize(items.length, 'question')}</span>
          </div>

          <ol className="divide-y divide-line">
            {items.map((item, index) => (
              <li key={item.id} className="flex items-start gap-3 px-4 py-3 sm:px-5">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-surface text-xs font-medium text-muted tabular-nums">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <ReasonChip reason={item.reason} />
                    <span className="chip">{quizKindLabel(item.type)}</span>
                    {overdueLabel(item.overdueDays) ? (
                      <span className="chip chip-warn">
                        <Clock size={16} aria-hidden="true" />
                        {overdueLabel(item.overdueDays)}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-1.5 line-clamp-3 overflow-hidden text-dense leading-relaxed text-fg sm:line-clamp-none">
                    <MarkdownView content={item.prompt} />
                  </div>
                  <p className="mt-1 truncate text-xs text-dim">
                    {item.subjectName} · {item.chapterTitle}
                    {item.lapses > 1 ? ` · ratée ${item.lapses} fois` : ''}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      ) : (
        <section aria-label="Aucune question due" className="panel px-5 py-7 text-center">
          <CheckCircle2 size={18} className="mx-auto text-ok" aria-hidden="true" />
          <h2 className="mt-2.5 font-display text-xl leading-snug font-medium text-fg">
            {summary.totalItems > 0 ? 'Tout est à jour' : 'Aucune question en révision'}
          </h2>
          <p className="mx-auto mt-1.5 max-w-lg text-sm leading-relaxed text-muted">
            {summary.totalItems > 0
              ? summary.nextDueDay
                ? `Prochaine révision ${relativeDayLabel(summary.nextDueDay, plan.today)} (${formatReviewDay(summary.nextDueDay)}). Continuez à vous entraîner en attendant.`
                : 'Continuez à vous entraîner en attendant la prochaine échéance.'
              : 'Les questions ratées en quiz arrivent ici le jour même, puis reviennent à intervalles espacés jusqu’à ce que vous les maîtrisiez.'}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Link to="/" className="btn w-full sm:w-auto">
              <BookOpen size={16} aria-hidden="true" />
              Retour à la bibliothèque
            </Link>
          </div>
        </section>
      )}

      {neglectedChapters.length > 0 ? (
        <section aria-label="Chapitres à relancer">
          <div className="mb-3">
            <h2 className="font-display text-2xl leading-snug font-medium text-fg">Chapitres à relancer</h2>
            <p className="mt-0.5 text-sm leading-relaxed text-muted">
              Sans entraînement depuis plus de 7 jours. Un quiz suffit à les relancer.
            </p>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {neglectedChapters.map((chapter) => (
              <li key={chapter.chapterId} className="panel flex flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <Link
                    to={`/chapters/${chapter.chapterId}`}
                    className="min-w-0 font-display text-lg leading-snug font-medium text-fg transition-colors hover:text-accent"
                    title={chapter.title}
                  >
                    {chapter.title}
                  </Link>
                  <span className={chapter.reason === 'never' ? 'chip chip-warn' : 'chip'}>
                    {chapter.reason === 'never'
                      ? 'Jamais pratiqué'
                      : `Délaissé depuis ${chapter.daysSince} j`}
                  </span>
                </div>
                <p className="mt-1 truncate text-xs text-dim">{chapter.subjectName}</p>
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  {pluralize(chapter.resourceCount, 'ressource')} · {neglectedActivityLabel(chapter)}
                </p>
                <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm flex-1 sm:flex-none"
                    onClick={() => ui.openPractice({ chapterId: chapter.chapterId, tab: 'quiz' })}
                  >
                    <ListChecks size={16} aria-hidden="true" />
                    Lancer un quiz
                  </button>
                  <Link
                    to={`/chapters/${chapter.chapterId}`}
                    className="btn btn-ghost btn-sm flex-1 sm:flex-none"
                  >
                    Ouvrir le chapitre
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function SessionSummary({ stats, plan, onContinue, onExit }) {
  const total = stats.correct + stats.wrong;
  const nextItems = Array.isArray(plan?.items) ? plan.items : [];
  const summary = plan?.summary;

  return (
    <div className="mx-auto max-w-2xl">
      <section className="panel p-5 sm:p-6">
        <p className="kicker">
          <Trophy size={16} aria-hidden="true" />
          Session terminée
        </p>
        <h1 className="mt-1.5 font-display text-2xl leading-tight font-medium text-fg sm:text-3xl">
          Bilan de la révision
        </h1>
        <p className="mt-1.5 text-sm leading-relaxed text-muted">
          {total === 0
            ? 'Aucune question révisée pendant cette session.'
            : stats.wrong === 0
              ? 'Tout est juste. Les prochaines échéances sont repoussées.'
              : 'Les questions ratées reviendront plus vite pour être consolidées.'}
        </p>

        <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <SummaryTile label="Répondues" value={formatNumber(total)} />
          <SummaryTile label="Justes" value={formatNumber(stats.correct)} />
          <SummaryTile label="Erreurs" value={formatNumber(stats.wrong)} />
          <SummaryTile label="XP gagnés" value={stats.xp > 0 ? `+${formatNumber(stats.xp)}` : '0'} />
        </dl>

        {summary ? (
          <div className="mt-4 rounded-lg border border-line bg-canvas/40 px-3.5 py-3 text-xs leading-relaxed text-muted">
            <p>
              Aujourd’hui : {formatNumber(summary.reviewedToday)} question
              {summary.reviewedToday > 1 ? 's' : ''} révisée{summary.reviewedToday > 1 ? 's' : ''}
              {summary.dueCount > 0
                ? ` · ${pluralize(summary.dueCount, 'question')} encore due${summary.dueCount > 1 ? 's' : ''}`
                : ' · plus rien de dû aujourd’hui'}
              .
            </p>
            {summary.nextDueDay ? (
              <p className="mt-1 flex flex-wrap items-center gap-1.5">
                <CalendarClock size={16} className="text-accent" aria-hidden="true" />
                Prochaine échéance :{' '}
                <span className="font-medium text-fg">
                  {relativeDayLabel(summary.nextDueDay, summary.today)} ({formatReviewDay(summary.nextDueDay)})
                </span>
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="mt-5 flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:flex-wrap sm:items-center">
          {nextItems.length > 0 ? (
            <button
              type="button"
              className="btn btn-primary w-full sm:w-auto"
              onClick={() => onContinue(nextItems)}
            >
              <Play size={16} aria-hidden="true" />
              Continuer ({nextItems.length})
            </button>
          ) : null}
          <button
            type="button"
            className={`btn w-full sm:w-auto ${nextItems.length > 0 ? '' : 'btn-primary'}`}
            onClick={onExit}
          >
            <ArrowLeft size={16} aria-hidden="true" />
            Retour au plan
          </button>
        </div>
      </section>
    </div>
  );
}

function ReviewSession({ initialItems, plan, onPlanUpdate, onExit, onContinue, onReload }) {
  const gamification = useGamification();
  const answerInputId = useId();
  const [remaining, setRemaining] = useState(() => initialItems);
  const [total] = useState(() => initialItems.length);
  const [selected, setSelected] = useState(null);
  const [answerText, setAnswerText] = useState('');
  const [semantic, setSemantic] = useState(true);
  const [answering, setAnswering] = useState(false);
  const [result, setResult] = useState(null);
  const [stats, setStats] = useState({ correct: 0, wrong: 0, xp: 0 });
  const [actionError, setActionError] = useState(null);
  const [stale, setStale] = useState(false);
  const [finished, setFinished] = useState(false);

  const current = remaining[0] ?? null;
  const isChoice = Boolean(current && CHOICE_KINDS.includes(current.type));

  const goNext = () => {
    if (remaining.length > 1) {
      setRemaining((previous) => previous.slice(1));
      setResult(null);
      setSelected(null);
      setAnswerText('');
      setActionError(null);
      setStale(false);
    } else {
      setFinished(true);
    }
  };

  const submitAnswer = async () => {
    if (!current || answering || result || finished) return;
    let answer;
    if (isChoice) {
      if (selected === null) {
        setActionError('Choisissez une réponse.');
        return;
      }
      answer = selected;
    } else {
      const trimmed = answerText.trim();
      if (!trimmed) {
        setActionError('Rédigez une réponse.');
        return;
      }
      if (answerText.length > MAX_QUIZ_TEXT_CHARS) {
        setActionError(`La réponse ne doit pas dépasser ${MAX_QUIZ_TEXT_CHARS} caractères.`);
        return;
      }
      answer = trimmed;
    }

    setAnswering(true);
    setActionError(null);
    setStale(false);
    try {
      const payload = { answer };
      if (!isChoice && semantic) payload.semanticCheck = true;
      const data = await api.answerReviewItem(current.id, payload);
      if (data.gamification) gamification.apply(data.gamification);
      if (data.plan) onPlanUpdate(data.plan);
      setResult(data);
      setStats((previous) => ({
        correct: previous.correct + (data.correct ? 1 : 0),
        wrong: previous.wrong + (data.correct ? 0 : 1),
        xp: previous.xp + (Number(data.xpEarned) || 0),
      }));
    } catch (error) {
      if (error?.code === 'REVIEW_NOT_DUE') {
        setStale(true);
        setActionError('Cette question n’est plus à réviser : le plan a été mis à jour ailleurs.');
      } else {
        setActionError(error?.message || 'La réponse n’a pas pu être envoyée.');
      }
    } finally {
      setAnswering(false);
    }
  };

  useCtrlEnter(
    () => {
      if (finished) return;
      if (result) goNext();
      else submitAnswer();
    },
    !finished,
  );

  if (finished) {
    return (
      <SessionSummary
        stats={stats}
        plan={plan}
        onContinue={onContinue}
        onExit={onExit}
      />
    );
  }

  if (!current) {
    return (
      <div className="space-y-3">
        <InlineError>Cette session ne contient aucune question exploitable.</InlineError>
        <button type="button" className="btn" onClick={onExit}>
          <ArrowLeft size={16} aria-hidden="true" />
          Retour au plan
        </button>
      </div>
    );
  }

  const questionNumber = total - remaining.length + 1;
  const revealed = Boolean(result);
  const isCorrect = result?.correct === true;
  const completedCount = total - remaining.length;
  const progress = total > 0 ? completedCount / total : 0;
  const isLast = remaining.length <= 1;
  const label = revealed ? (isCorrect ? 'Bonne réponse' : 'Réponse incorrecte') : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          className="btn btn-ghost btn-sm -ml-2"
          onClick={onExit}
          title="Quitter la session : les questions déjà validées restent enregistrées."
        >
          <ArrowLeft size={16} aria-hidden="true" />
          Quitter la session
        </button>
        <span className="text-xs text-muted tabular-nums">
          Question {questionNumber} sur {total}
          <span className="text-dim"> · </span>
          {stats.correct} juste{stats.correct > 1 ? 's' : ''}
          {stats.wrong > 0 ? ` · ${stats.wrong} erreur${stats.wrong > 1 ? 's' : ''}` : ''}
        </span>
      </div>

      <section aria-label="Question de révision" className="panel p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-1.5">
          <ReasonChip reason={current.reason} />
          <span className="chip">{quizKindLabel(current.type)}</span>
          <span className="chip">{difficultyLabel(current.difficulty)}</span>
          {overdueLabel(current.overdueDays) ? (
            <span className="chip chip-warn">
              <Clock size={16} aria-hidden="true" />
              {overdueLabel(current.overdueDays)}
            </span>
          ) : null}
        </div>
        <p className="mt-1.5 truncate text-xs text-dim">
          {current.subjectName} · {current.chapterTitle}
        </p>

        <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-line" aria-hidden="true">
          <div
            className="h-full origin-left rounded-full bg-accent transition-transform duration-500 ease-paper"
            style={{ transform: `scaleX(${progress})` }}
          />
        </div>

        <div className="mt-4 border-t border-line pt-4">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-medium text-dim">Question {questionNumber}</p>
            {revealed ? (
              <span className={isCorrect ? 'chip chip-ok' : 'chip chip-danger'}>
                {isCorrect ? (
                  <CheckCircle2 size={16} aria-hidden="true" />
                ) : (
                  <XCircle size={16} aria-hidden="true" />
                )}
                {isCorrect ? 'Correct' : 'Incorrect'}
              </span>
            ) : null}
          </div>

          <div className="mt-2 text-fg">
            <MarkdownView content={current.prompt} />
          </div>

          {isChoice ? (
            <div className="mt-4 space-y-1.5" role="group" aria-label="Options de réponse">
              {(current.options ?? []).map((option, index) => {
                const isCorrectOption = revealed && index === result.feedback?.correctIndex;
                const isWrongPick = revealed && !isCorrect && index === selected;
                const isPicked = !revealed && selected === index;
                const cls = isCorrectOption
                  ? 'border-ok/70 bg-ok/[0.1] text-fg'
                  : isWrongPick
                    ? 'border-danger/70 bg-danger/[0.1] text-fg'
                    : isPicked
                      ? 'border-accent bg-accent/[0.08] text-fg'
                      : 'border-line bg-canvas/40 text-muted hover:border-line-strong hover:text-fg';
                return (
                  <button
                    key={index}
                    type="button"
                    disabled={revealed || answering}
                    aria-pressed={isPicked}
                    onClick={() => {
                      if (revealed || answering) return;
                      setSelected(index);
                      setActionError(null);
                    }}
                    className={`flex min-h-12 w-full items-start gap-3 rounded-lg border px-4 py-3 text-left text-sm leading-relaxed transition-colors disabled:cursor-default ${cls}`}
                  >
                    <span
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border text-xs font-medium tabular-nums ${
                        isCorrectOption
                          ? 'border-ok text-ok'
                          : isWrongPick
                            ? 'border-danger text-danger'
                            : isPicked
                              ? 'border-accent text-accent'
                              : 'border-line-strong text-dim'
                      }`}
                      aria-hidden="true"
                    >
                      {answerMarker(current.type, index)}
                    </span>
                    <span className="min-w-0 flex-1 break-words">{option}</span>
                    {isCorrectOption ? (
                      <Check size={16} className="mt-0.5 shrink-0 text-ok" aria-hidden="true" />
                    ) : isWrongPick ? (
                      <X size={16} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : !revealed ? (
            <div className="mt-4">
              <label htmlFor={answerInputId} className="label">
                Votre réponse
              </label>
              <input
                id={answerInputId}
                type="text"
                className="field"
                value={answerText}
                onChange={(event) => {
                  setAnswerText(event.target.value);
                  if (actionError) setActionError(null);
                }}
                maxLength={MAX_QUIZ_TEXT_CHARS}
                disabled={answering}
                placeholder={
                  current.type === 'definition'
                    ? 'Le terme attendu…'
                    : 'Le mot ou l’expression manquante…'
                }
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                enterKeyHint="done"
                spellCheck="false"
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.nativeEvent?.isComposing) return;
                  event.preventDefault();
                  if (!answering && !result) submitAnswer();
                }}
              />
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs text-muted sm:min-h-0">
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-[var(--color-accent)] sm:h-4 sm:w-4"
                    checked={semantic}
                    onChange={(event) => setSemantic(event.target.checked)}
                    disabled={answering}
                  />
                  Accepter une réponse proche équivalente (vérification IA)
                </label>
                <span className="text-xs text-dim tabular-nums">
                  {answerText.length} / {MAX_QUIZ_TEXT_CHARS}
                </span>
              </div>
            </div>
          ) : null}

          {revealed ? (
            <div
              className="anim-rise mt-4 rounded-lg border border-line bg-surface/60 p-3.5"
              aria-live="polite"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className={`text-xs font-medium ${isCorrect ? 'text-ok' : 'text-danger'}`}>{label}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {result.xpEarned > 0 ? (
                    <span className="chip chip-ok">
                      <Zap size={16} aria-hidden="true" />+{result.xpEarned} XP
                    </span>
                  ) : null}
                  {result.schedule ? (
                    <span className="chip">{reviewStatusLabel(result.schedule.status)}</span>
                  ) : null}
                </div>
              </div>

              <dl className="mt-2 grid gap-2 text-dense sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-dim">Votre réponse</dt>
                  <dd className="mt-0.5 break-words text-fg">{result.feedback?.userAnswer ?? '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-dim">Réponse attendue</dt>
                  <dd className="mt-0.5 break-words text-fg">{result.feedback?.expected ?? '—'}</dd>
                </div>
              </dl>

              {Array.isArray(result.feedback?.acceptedAnswers) && result.feedback.acceptedAnswers.length > 1 ? (
                <p className="mt-1.5 text-xs leading-relaxed text-muted">
                  Autres réponses acceptées : {result.feedback.acceptedAnswers.slice(1).join(' · ')}
                </p>
              ) : null}

              {result.feedback?.semantic ? (
                <p className="mt-1.5 text-xs text-accent">
                  Réponse proche acceptée après vérification sémantique par l’IA.
                </p>
              ) : null}

              {result.feedback?.explanation ? (
                <div className="mt-3 border-t border-line pt-3">
                  <p className="text-xs font-medium text-accent">Explication</p>
                  <div className="mt-1.5">
                    <MarkdownView content={result.feedback.explanation} />
                  </div>
                </div>
              ) : null}

              {result.schedule ? (
                <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line pt-3 text-xs text-muted">
                  <CalendarClock size={16} className="shrink-0 text-accent" aria-hidden="true" />
                  <span>
                    Prochaine révision :{' '}
                    <span className="font-medium text-fg">{nextReviewLabel(result.schedule)}</span>
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}

          {actionError ? (
            <div className="mt-3 space-y-2">
              <InlineError>{actionError}</InlineError>
              {stale ? (
                <button type="button" className="btn btn-sm" onClick={onReload}>
                  <RefreshCw size={16} aria-hidden="true" />
                  Recharger le plan
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="sticky bottom-0 z-10 -mx-4 -mb-4 mt-4 flex flex-col gap-2 rounded-b-xl border-t border-line bg-canvas/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:mb-0 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2 sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
            {revealed ? (
              <button
                type="button"
                className="btn btn-primary w-full sm:w-auto"
                onClick={goNext}
                disabled={answering}
              >
                {isLast ? 'Voir le bilan' : 'Question suivante'}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary w-full sm:w-auto"
                onClick={submitAnswer}
                disabled={
                  answering ||
                  (isChoice ? selected === null : answerText.trim() === '')
                }
              >
                {answering ? (
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Check size={16} aria-hidden="true" />
                )}
                {answering ? 'Vérification…' : 'Valider'}
              </button>
            )}
            <span className="hidden text-xs text-dim sm:inline">
              Ctrl + Entrée pour {revealed ? 'continuer' : 'valider'}
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}

export function ReviewPage() {
  const [state, setState] = useState({ status: 'loading', data: null, error: null, refreshError: null });
  const [refreshing, setRefreshing] = useState(false);
  const [session, setSession] = useState(null);
  const requestId = useRef(0);
  const sessionSeq = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    requestId.current += 1;
    const id = requestId.current;
    if (silent) {
      setRefreshing(true);
    }
    setState((previous) =>
      previous.data
        ? { ...previous, refreshError: null }
        : { status: 'loading', data: null, error: null, refreshError: null },
    );
    try {
      const data = await api.getReviewToday();
      if (id !== requestId.current) return data;
      setState({ status: 'ready', data, error: null, refreshError: null });
      return data;
    } catch (error) {
      if (id !== requestId.current) return null;
      setState((previous) =>
        previous.data
          ? { ...previous, refreshError: error }
          : { status: 'error', data: null, error, refreshError: null },
      );
      return null;
    } finally {
      if (id === requestId.current) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const startSession = useCallback((items) => {
    if (!Array.isArray(items) || items.length === 0) return;
    sessionSeq.current += 1;
    setSession({ key: sessionSeq.current, items });
  }, []);

  const updatePlan = useCallback((plan) => {
    setState((previous) =>
      previous.data
        ? { status: 'ready', data: plan, error: null, refreshError: null }
        : previous,
    );
  }, []);

  const reloadPlan = useCallback(async () => {
    const data = await load({ silent: true });
    if (data) setSession(null);
  }, [load]);

  if (state.status === 'loading') {
    return (
      <PageContainer innerClassName="max-w-5xl">
        <LoadingState label="Chargement du plan de révision…" />
      </PageContainer>
    );
  }

  if (state.status === 'error' || !state.data) {
    return (
      <PageContainer innerClassName="max-w-5xl">
        <ErrorState
          title="Plan de révision indisponible"
          message={state.error?.message || 'Impossible de charger le plan du jour.'}
          onRetry={() => load()}
        />
      </PageContainer>
    );
  }

  return (
    <PageContainer innerClassName="max-w-5xl">
      {session ? (
        <ReviewSession
          key={session.key}
          initialItems={session.items}
          plan={state.data}
          onPlanUpdate={updatePlan}
          onExit={() => {
            setSession(null);
            load({ silent: true });
          }}
          onContinue={(items) => startSession(items)}
          onReload={reloadPlan}
        />
      ) : (
        <PlanOverview
          plan={state.data}
          onStart={() => startSession(state.data.items)}
          onRefresh={() => load({ silent: true })}
          refreshing={refreshing}
          refreshError={state.refreshError}
        />
      )}
    </PageContainer>
  );
}

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Eye,
  History,
  Loader2,
  Pilcrow,
  RefreshCw,
  RotateCcw,
  Trash2,
  Trophy,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { api } from '../../lib/api.js';
import {
  CHOICE_KINDS,
  DIFFICULTY_OPTIONS,
  FEEDBACK_MODE_OPTIONS,
  MAX_QUIZ_TEXT_CHARS,
  QUESTION_COUNTS,
  QUIZ_KIND_OPTIONS,
  difficultyLabel,
  quizKindLabel,
} from '../../lib/practice.js';
import { formatDateTime, pluralize } from '../../lib/format.js';
import { useGamification } from '../../context/GamificationContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useUi } from '../../context/UiContext.jsx';
import { useCtrlEnter } from '../../hooks/useCtrlEnter.js';
import { MarkdownView } from '../MarkdownView.jsx';
import { GenerationBadge } from '../GenerationBadge.jsx';
import { CoursePassage } from '../CoursePassage.jsx';
import { LoadingState } from '../States.jsx';
import { InlineError, ResourceChecklist, initialResourceSelection } from './Shared.jsx';

function firstUnansweredIndex(detail) {
  if (!detail || detail.status === 'completed') return 0;
  const index = detail.questions.findIndex((question) => !question.answered);
  return index >= 0 ? index : 0;
}

function answerMarker(type, index, option) {
  if (type === 'qcm') return String.fromCharCode(65 + index);
  if (type === 'true_false') return index === 0 ? 'V' : 'F';
  return String(option ?? '').slice(0, 1).toUpperCase();
}

function ReviewCard({ question }) {
  const isChoice = CHOICE_KINDS.includes(question.type);
  const status = !question.answered
    ? { label: 'Sans réponse', cls: 'chip' }
    : question.isCorrect
      ? { label: 'Correcte', cls: 'chip chip-ok' }
      : { label: 'Erreur', cls: 'chip chip-danger' };

  return (
    <li className="rounded-lg border border-line bg-canvas/40 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-dim tabular-nums">
          Question {question.position + 1} · {quizKindLabel(question.type)}
        </span>
        <span className={status.cls}>{status.label}</span>
      </div>
      <div className="mt-2 text-fg">
        <MarkdownView content={question.prompt} />
      </div>

      {isChoice && Array.isArray(question.options) ? (
        <ul className="mt-3 space-y-1">
          {question.options.map((option, index) => {
            const correct = index === question.feedback?.correctIndex;
            const picked = question.answered && index === question.userAnswer;
            const cls = correct
              ? 'border-ok/60 bg-ok/[0.08] text-fg'
              : picked
                ? 'border-danger/60 bg-danger/[0.08] text-fg'
                : 'border-line/70 text-muted';
            return (
              <li
                key={index}
                className={`flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-dense leading-relaxed ${cls}`}
              >
                <span className="mt-0.5 shrink-0 text-xs font-medium text-dim tabular-nums">
                  {answerMarker(question.type, index, option)}
                </span>
                <span className="min-w-0 flex-1 break-words">{option}</span>
                {correct ? (
                  <span className="shrink-0 text-xs font-medium text-ok">
                    Attendue
                  </span>
                ) : picked ? (
                  <span className="shrink-0 text-xs font-medium text-danger">
                    Votre choix
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <dl className="mt-3 grid gap-2 text-dense sm:grid-cols-2">
          <div>
            <dt className="text-xs text-dim">Votre réponse</dt>
            <dd className="mt-0.5 break-words text-fg">
              {question.answered ? (
                question.feedback?.userAnswer ?? question.userAnswerLabel ?? '—'
              ) : (
                <span className="text-dim">Aucune réponse</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-dim">Réponse attendue</dt>
            <dd className="mt-0.5 break-words text-fg">{question.feedback?.expected ?? '—'}</dd>
          </div>
          {Array.isArray(question.feedback?.acceptedAnswers) && question.feedback.acceptedAnswers.length > 1 ? (
            <div className="sm:col-span-2">
              <dt className="text-xs text-dim">
                Autres réponses acceptées
              </dt>
              <dd className="mt-0.5 break-words text-muted">
                {question.feedback.acceptedAnswers.slice(1).join(' · ')}
              </dd>
            </div>
          ) : null}
        </dl>
      )}

      {question.feedback?.semantic ? (
        <p className="mt-2 text-xs text-accent">
          Réponse proche acceptée après vérification sémantique par l’IA.
        </p>
      ) : null}

      {question.feedback?.explanation ? (
        <div className="mt-3 border-t border-line pt-2.5">
          <p className="text-xs font-medium text-accent">
            Explication
          </p>
          <div className="mt-1">
            <MarkdownView content={question.feedback.explanation} />
          </div>
        </div>
      ) : null}

      {question.answered && !question.isCorrect && question.feedback?.coursePassage ? (
        <CoursePassage passage={question.feedback.coursePassage} className="mt-3" />
      ) : null}
    </li>
  );
}

/**
 * Onglet quiz : QCM & Vrai/Faux (`allowedKinds` = CHOICE_KINDS) ou
 * textes à trous & définitions (`allowedKinds` = TEXT_KINDS).
 */
export function QuizTab({ chapterId, resources, presetResourceIds, allowedKinds, initialKind, active = true }) {
  const gamification = useGamification();
  const toast = useToast();
  const ui = useUi();
  const answerInputId = useId();

  const [kind, setKind] = useState(initialKind);
  const [difficulty, setDifficulty] = useState('medium');
  const [questionCount, setQuestionCount] = useState(5);
  const [feedbackMode, setFeedbackMode] = useState('immediate');
  const [selectedIds, setSelectedIds] = useState(() => initialResourceSelection(resources, presetResourceIds));

  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState(null);

  const [history, setHistory] = useState({ status: 'loading', items: [], error: null });
  const historyRequest = useRef(0);

  const [session, setSession] = useState(null);
  const [position, setPosition] = useState(0);
  const [selected, setSelected] = useState(null);
  const [answerText, setAnswerText] = useState('');
  const [semantic, setSemantic] = useState(true);
  const [answering, setAnswering] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [openingId, setOpeningId] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [lastXp, setLastXp] = useState(0);
  const [filter, setFilter] = useState('all');

  const loadHistory = useCallback(
    async ({ silent = false } = {}) => {
      historyRequest.current += 1;
      const requestId = historyRequest.current;
      if (!silent) {
        setHistory((previous) => ({
          ...previous,
          status: previous.items.length > 0 ? previous.status : 'loading',
          error: null,
        }));
      }
      try {
        const data = await api.listQuizSessions(chapterId);
        if (requestId !== historyRequest.current) return;
        setHistory({ status: 'ready', items: Array.isArray(data) ? data : [], error: null });
      } catch (error) {
        if (requestId !== historyRequest.current) return;
        setHistory((previous) => ({
          ...previous,
          status: previous.items.length > 0 ? 'ready' : 'error',
          error,
        }));
      }
    },
    [chapterId],
  );

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const visibleHistory = useMemo(
    () => history.items.filter((item) => allowedKinds.includes(item.kind)),
    [history.items, allowedKinds],
  );

  const resetInputs = () => {
    setSelected(null);
    setAnswerText('');
    setActionError(null);
    setLastXp(0);
  };

  const generate = async () => {
    if (creating) return;
    if (resources.length === 0) {
      setFormError('Ce chapitre ne contient aucune ressource : importez un cours pour générer des questions.');
      return;
    }
    const resourceIds = resources.filter((resource) => selectedIds.has(resource.id)).map((resource) => resource.id);
    if (resourceIds.length === 0) {
      setFormError('Cochez au moins une ressource source.');
      return;
    }
    setCreating(true);
    setFormError(null);
    try {
      const data = await api.createQuizSession(chapterId, {
        kind,
        resourceIds,
        questionCount,
        difficulty,
        feedbackMode,
      });
      setSession(data);
      setPosition(0);
      setFilter('all');
      resetInputs();
      loadHistory({ silent: true });
    } catch (error) {
      setFormError(error?.message || 'La génération de la série a échoué.');
    } finally {
      setCreating(false);
    }
  };

  const openSession = async (id) => {
    if (openingId !== null || answering || finishing) return;
    setOpeningId(id);
    setFormError(null);
    try {
      const detail = await api.getQuizSession(id);
      setSession({ ...detail, generation: null });
      setPosition(firstUnansweredIndex(detail));
      setFilter('all');
      resetInputs();
    } catch (error) {
      setFormError(error?.message || 'Impossible de charger cette série.');
    } finally {
      setOpeningId(null);
    }
  };

  const leaveSession = () => {
    setSession(null);
    setPosition(0);
    setFilter('all');
    resetInputs();
    setFormError(null);
    loadHistory({ silent: true });
  };

  const confirmDeleteQuizSession = useCallback(
    (target) => {
      if (!target) return;
      const isCurrent = session?.id === target.id;
      const questionCount = target.questionCount ?? target.questions?.length ?? 0;
      ui.openConfirm({
        title: 'Supprimer la série',
        message: `Supprimer définitivement cette série « ${quizKindLabel(target.kind)} · ${difficultyLabel(target.difficulty)} » ?`,
        details: `${pluralize(questionCount, 'question')} et les révisions associées seront supprimées. Action irréversible.`,
        confirmLabel: 'Supprimer la série',
        onConfirm: async () => {
          await api.deleteQuizSession(target.id);
          toast.success('Série supprimée', 'La série et ses questions ont été supprimées.');
          if (isCurrent) {
            setSession(null);
            setPosition(0);
            setFilter('all');
            resetInputs();
            setFormError(null);
          }
          loadHistory({ silent: true });
        },
      });
    },
    [session, ui, toast, loadHistory],
  );

  const questions = session?.questions ?? [];
  const safePosition = Math.min(Math.max(position, 0), Math.max(0, questions.length - 1));
  const current = session && session.status !== 'completed' ? questions[safePosition] ?? null : null;
  const isChoice = Boolean(current && CHOICE_KINDS.includes(current.type));

  const goNext = () => {
    if (!session) return;
    const next = session.questions.findIndex((question) => !question.answered);
    if (next >= 0) {
      setPosition(next);
      setSelected(null);
      setAnswerText('');
      setActionError(null);
      setLastXp(0);
      return;
    }
    if (session.status !== 'completed' && !finishing) {
      finishSession();
    }
  };

  const submitAnswer = async () => {
    if (!session || !current || answering || finishing || session.status === 'completed') return;
    if (current.answered) {
      if (current.revealed) goNext();
      return;
    }
    let answer;
    if (isChoice) {
      if (selected === null) {
        setActionError('Choisissez une réponse.');
        return;
      }
      answer = selected;
    } else {
      if (!answerText.trim()) {
        setActionError('Rédigez une réponse.');
        return;
      }
      if (answerText.length > MAX_QUIZ_TEXT_CHARS) {
        setActionError(`La réponse ne doit pas dépasser ${MAX_QUIZ_TEXT_CHARS} caractères.`);
        return;
      }
      answer = answerText;
    }

    setAnswering(true);
    setActionError(null);
    const answeredPosition = safePosition;
    try {
      const payload = { answer };
      if (!isChoice && semantic) payload.semanticCheck = true;
      const data = await api.answerQuizQuestion(session.id, answeredPosition, payload);
      if (data.gamification) gamification.apply(data.gamification);
      setLastXp(data.xpEarned || 0);

      if (data.completed) {
        try {
          const detail = await api.getQuizSession(session.id);
          setSession((previous) => ({ ...detail, generation: previous?.generation ?? null }));
        } catch {
          setSession((previous) =>
            previous
              ? {
                  ...previous,
                  ...(data.session ?? {}),
                  results: data.results ?? previous.results,
                  questions: previous.questions.map((question) =>
                    question.position === answeredPosition
                      ? {
                          ...question,
                          answered: true,
                          revealed: true,
                          isCorrect: data.feedback?.correct === true,
                          userAnswer: answer,
                          userAnswerLabel: data.feedback?.userAnswer ?? null,
                          feedback: data.feedback,
                        }
                      : question,
                  ),
                }
              : previous,
          );
        }
        setSelected(null);
        setAnswerText('');
        loadHistory({ silent: true });
        return;
      }

      const revealed = data.feedback?.revealed === true;
      setSession((previous) => {
        if (!previous) return previous;
        const nextQuestions = previous.questions.map((question) =>
          question.position === answeredPosition
            ? {
                ...question,
                answered: true,
                revealed,
                isCorrect: revealed ? data.feedback?.correct === true : null,
                userAnswer: answer,
                userAnswerLabel: data.feedback?.userAnswer ?? null,
                feedback: data.feedback,
              }
            : question,
        );
        return { ...previous, ...(data.session ?? {}), questions: nextQuestions };
      });
      setSelected(null);
      setAnswerText('');

      if (session.feedbackMode === 'end') {
        const next = questions.findIndex((question, index) => index !== answeredPosition && !question.answered);
        if (next >= 0) {
          setPosition(next);
          setLastXp(0);
        }
      }
    } catch (error) {
      setActionError(error?.message || 'La réponse n’a pas pu être envoyée.');
    } finally {
      setAnswering(false);
    }
  };

  const finishSession = async () => {
    if (!session || finishing || answering) return;
    setFinishing(true);
    setActionError(null);
    try {
      const data = await api.completeQuizSession(session.id);
      if (data.gamification) gamification.apply(data.gamification);
      setSession((previous) => ({ ...data, generation: previous?.generation ?? null }));
      setLastXp(data.xpEarned || 0);
      setSelected(null);
      setAnswerText('');
      loadHistory({ silent: true });
    } catch (error) {
      setActionError(error?.message || 'Impossible de terminer la série.');
    } finally {
      setFinishing(false);
    }
  };

  useCtrlEnter(
    () => {
      if (!session || session.status === 'completed' || openingId !== null) return;
      if (current?.answered) {
        if (current.revealed) goNext();
        return;
      }
      submitAnswer();
    },
    Boolean(active && session && session.status !== 'completed'),
  );

  // ── Formulaire de création ────────────────────────────────────────────
  if (!session) {
    return (
      <div className="h-full overflow-y-auto p-4 sm:p-5">
        <div className="space-y-4">
          <section className="panel p-4">
            <div className="flex items-center gap-2">
              <Pilcrow size={16} className="text-accent" aria-hidden="true" />
              <h3 className="font-display text-xl leading-snug font-medium text-fg">
                Nouvelle série
              </h3>
            </div>

            <div className="mt-4 space-y-4">
              <div>
                <span className="label">Type de questions</span>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {allowedKinds.map((value) => {
                    const option = QUIZ_KIND_OPTIONS.find((item) => item.value === value);
                    if (!option) return null;
                    const active = kind === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setKind(value)}
                        disabled={creating}
                        className={`min-h-12 rounded-lg border px-3.5 py-3 text-left transition-colors disabled:opacity-60 ${
                          active
                            ? 'border-accent bg-accent/[0.08]'
                            : 'border-line bg-canvas/40 hover:border-line-strong'
                        }`}
                      >
                        <span
                          className={`block text-dense font-medium ${active ? 'text-accent' : 'text-fg'}`}
                        >
                          {option.label}
                        </span>
                        <span className="mt-0.5 block text-xs leading-snug text-muted">
                          {option.hint}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <ResourceChecklist
                resources={resources}
                selected={selectedIds}
                onChange={setSelectedIds}
                disabled={creating}
                hint="Les questions sont rédigées uniquement à partir des extraits des ressources cochées."
              />

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <span className="label">Nombre de questions</span>
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Nombre de questions">
                    {QUESTION_COUNTS.map((count) => {
                      const active = questionCount === count;
                      return (
                        <button
                          key={count}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setQuestionCount(count)}
                          disabled={creating}
                          className={`h-11 min-w-11 rounded-lg border px-3 text-sm font-medium tabular-nums transition-colors sm:h-8 sm:text-xs ${
                            active
                              ? 'border-accent-solid bg-accent-solid text-on-accent'
                              : 'border-line bg-canvas/40 text-muted hover:border-line-strong hover:text-fg'
                          }`}
                        >
                          {count}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <span className="label">Difficulté</span>
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Difficulté">
                    {DIFFICULTY_OPTIONS.map((option) => {
                      const active = difficulty === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setDifficulty(option.value)}
                          disabled={creating}
                          className={`h-11 rounded-lg border px-3 text-sm font-medium transition-colors sm:h-8 sm:text-xs ${
                            active
                              ? 'border-accent bg-accent/[0.12] text-accent'
                              : 'border-line bg-canvas/40 text-muted hover:border-line-strong hover:text-fg'
                          }`}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div>
                <span className="label">Correction</span>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {FEEDBACK_MODE_OPTIONS.map((option) => {
                    const active = feedbackMode === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setFeedbackMode(option.value)}
                        disabled={creating}
                        className={`min-h-12 rounded-lg border px-3.5 py-3 text-left transition-colors disabled:opacity-60 ${
                          active
                            ? 'border-accent bg-accent/[0.08]'
                            : 'border-line bg-canvas/40 hover:border-line-strong'
                        }`}
                      >
                        <span
                          className={`flex items-center gap-1.5 text-dense font-medium ${
                            active ? 'text-accent' : 'text-fg'
                          }`}
                        >
                          <span
                            className={`inline-block h-1.5 w-1.5 shrink-0 ${active ? 'bg-accent' : 'bg-dim'}`}
                            aria-hidden="true"
                          />
                          {option.label}
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed text-muted">
                          {option.hint}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <InlineError>{formError}</InlineError>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className="btn btn-primary w-full sm:w-auto"
                  onClick={generate}
                  disabled={creating}
                  aria-busy={creating}
                >
                  {creating ? (
                    <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Pilcrow size={16} aria-hidden="true" />
                  )}
                  {creating ? 'Génération en cours…' : 'Générer la série'}
                </button>
                <span className="text-xs text-dim tabular-nums">
                  {questionCount} questions · {difficultyLabel(difficulty).toLowerCase()} ·{' '}
                  {feedbackMode === 'immediate' ? 'correction immédiate' : 'correction en fin de série'}
                </span>
              </div>
            </div>
          </section>

          <section className="panel p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History size={16} className="text-accent" aria-hidden="true" />
                <h3 className="font-display text-xl leading-snug font-medium text-fg">
                  Historique des séries
                </h3>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                onClick={() => loadHistory()}
                disabled={history.status === 'loading'}
                title="Rafraîchir l’historique"
                aria-label="Rafraîchir l’historique des séries"
              >
                <RefreshCw
                  size={16}
                  className={history.status === 'loading' ? 'animate-spin' : ''}
                  aria-hidden="true"
                />
              </button>
            </div>

            <div className="mt-3">
              {history.status === 'loading' ? (
                <LoadingState compact label="Chargement de l’historique…" />
              ) : null}

              {history.status === 'error' ? (
                <InlineError>
                  Impossible de charger l’historique : {history.error?.message || 'erreur inconnue.'}
                </InlineError>
              ) : null}

              {history.status === 'ready' && visibleHistory.length === 0 ? (
                <p className="text-dense leading-relaxed text-muted">
                  Aucune série enregistrée pour cet onglet. Générez votre première série ci-dessus : elle
                  restera disponible ici pour être reprise ou relue.
                </p>
              ) : null}

              {visibleHistory.length > 0 ? (
                <ul className="space-y-1.5">
                  {visibleHistory.map((item) => {
                    const completed = item.status === 'completed';
                    return (
                      <li key={item.id} className="flex items-stretch gap-1">
                        <button
                          type="button"
                          onClick={() => openSession(item.id)}
                          disabled={openingId !== null}
                          className="flex min-h-12 min-w-0 flex-1 items-center justify-between gap-3 rounded-lg border border-line bg-canvas/40 px-3 py-3 text-left transition-colors hover:border-accent/60 disabled:opacity-60"
                        >
                          <span className="min-w-0">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="text-dense font-medium text-fg">
                                {quizKindLabel(item.kind)}
                              </span>
                              <span className="chip">{difficultyLabel(item.difficulty)}</span>
                              {completed ? (
                                <span className="chip chip-ok">Terminée</span>
                              ) : (
                                <span className="chip chip-accent">En cours</span>
                              )}
                            </span>
                            <span className="mt-1 block text-xs text-dim tabular-nums">
                              {formatDateTime(item.createdAt)} · {item.questionCount} questions ·{' '}
                              {item.answeredCount} répondue{item.answeredCount > 1 ? 's' : ''}
                              {item.xpEarned > 0 ? ` · +${item.xpEarned} XP` : ''}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-2">
                            <span className="text-xs font-medium text-accent tabular-nums">
                              {item.correctCount}/{item.questionCount}
                            </span>
                            {openingId === item.id ? (
                              <Loader2 size={16} className="animate-spin text-accent" aria-hidden="true" />
                            ) : (
                              <ChevronRight size={16} className="text-dim" aria-hidden="true" />
                            )}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm shrink-0 self-center text-dim hover:text-danger"
                          onClick={() => confirmDeleteQuizSession(item)}
                          disabled={openingId !== null}
                          aria-label={`Supprimer la série de ${quizKindLabel(item.kind).toLowerCase()}`}
                          title="Supprimer la série"
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          </section>
        </div>
      </div>
    );
  }

  const completed = session.status === 'completed';
  const results = session.results;

  // ── Résultats et relecture ────────────────────────────────────────────
  if (completed && results) {
    const filteredQuestions =
      filter === 'wrong'
        ? session.questions.filter((question) => question.answered && !question.isCorrect)
        : session.questions;
    const scoreProgress = Math.min(1, Math.max(0, (Number(results.scorePercent) || 0) / 100));

    return (
      <div className="h-full overflow-y-auto p-4 sm:p-5">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              className="btn btn-ghost btn-sm -ml-2"
              onClick={leaveSession}
            >
              <ArrowLeft size={16} aria-hidden="true" />
              Retour aux séries
            </button>
            <div className="flex items-center gap-2">
              <GenerationBadge
                generation={session.generation}
                report={Boolean(session.generation)}
                className="max-w-[17rem]"
              />
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm text-muted hover:text-danger"
                onClick={() => confirmDeleteQuizSession(session)}
                aria-label="Supprimer la série"
                title="Supprimer la série"
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </div>
          </div>

          <section className="panel p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="kicker">
                  <Trophy size={16} aria-hidden="true" />
                  Série terminée
                </p>
                <h3 className="mt-1.5 font-display text-2xl leading-snug font-medium text-fg">
                  {quizKindLabel(session.kind)}{' '}
                  <span className="font-normal text-muted">· {difficultyLabel(session.difficulty)}</span>
                </h3>
                <p className="mt-1 text-xs text-dim tabular-nums">
                  {formatDateTime(session.completedAt ?? session.createdAt)} ·{' '}
                  {session.feedbackMode === 'immediate'
                    ? 'correction immédiate'
                    : 'correction en fin de série'}
                </p>
              </div>
              <div className="text-right">
                <p className="font-display text-4xl leading-none font-medium text-accent tabular-nums">
                  {results.scorePercent} %
                </p>
                <p className="mt-1 text-xs text-muted tabular-nums">
                  {results.correctCount} / {results.total} bonnes réponses
                </p>
              </div>
            </div>

            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-line" aria-hidden="true">
              <div
                className={`h-full origin-left rounded-full transition-transform duration-500 ease-paper ${
                  results.scorePercent >= 50 ? 'bg-accent' : 'bg-warn'
                }`}
                style={{ transform: `scaleX(${scoreProgress})` }}
              />
            </div>

            <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                ['Répondues', `${results.answered} / ${results.total}`],
                ['Justes', String(results.correctCount)],
                ['Erreurs', String(results.wrongCount)],
                ['Sans réponse', String(results.unansweredCount)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-line bg-canvas/40 px-3 py-2">
                  <dt className="text-xs text-dim">{label}</dt>
                  <dd className="mt-0.5 font-display text-xl leading-none font-medium text-fg tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>

            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
              <button type="button" className="btn btn-primary w-full sm:w-auto" onClick={leaveSession}>
                <RotateCcw size={16} aria-hidden="true" />
                Nouvelle série
              </button>
              {session.xpEarned > 0 ? (
                <span className="chip chip-ok">
                  <Zap size={16} aria-hidden="true" />+{session.xpEarned} XP sur cette série
                </span>
              ) : (
                <span className="text-xs text-dim">Aucun XP gagné sur cette série</span>
              )}
              {lastXp > 0 ? (
                <span className="text-xs text-dim">Dernière validation : +{lastXp} XP</span>
              ) : null}
            </div>
          </section>

          <section className="panel p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                className="inline-flex rounded-lg border border-line bg-canvas/60 p-0.5"
                role="group"
                aria-label="Filtrer les questions"
              >
                {[
                  ['all', `Toutes (${results.total})`],
                  ['wrong', `Mes erreurs (${results.wrongCount})`],
                ].map(([value, label]) => {
                  const active = filter === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setFilter(value)}
                      className={`h-11 rounded-md px-3 text-sm font-medium transition-colors sm:h-7 sm:px-2.5 sm:text-xs ${
                        active ? 'bg-accent-solid text-on-accent' : 'text-muted hover:text-fg'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <span className="text-xs text-dim">Relecture complète</span>
            </div>

            {filteredQuestions.length === 0 ? (
              <p className="mt-3 rounded-lg border border-line bg-canvas/40 px-3 py-4 text-dense text-muted">
                {filter === 'wrong'
                  ? 'Aucune erreur sur cette série. Toutes les réponses données étaient justes.'
                  : 'Aucune question dans cette série.'}
              </p>
            ) : (
              <ol className="mt-3 space-y-2.5">
                {filteredQuestions.map((question) => (
                  <ReviewCard key={question.position} question={question} />
                ))}
              </ol>
            )}
          </section>
        </div>
      </div>
    );
  }

  if (!current) {
    return (
      <div className="h-full overflow-y-auto p-4 sm:p-5">
        <InlineError>Cette série ne contient aucune question exploitable.</InlineError>
        <button type="button" className="btn mt-3" onClick={leaveSession}>
          <ArrowLeft size={16} aria-hidden="true" />
          Retour aux séries
        </button>
      </div>
    );
  }

  // ── Question en cours ─────────────────────────────────────────────────
  const answered = current.answered;
  const revealed = answered && current.revealed;
  const hasRemaining = session.questions.some((question) => !question.answered);
  const answeredLabel = revealed
    ? current.isCorrect
      ? 'Bonne réponse'
      : 'Réponse incorrecte'
    : null;

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-5">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            className="btn btn-ghost btn-sm -ml-2"
            onClick={leaveSession}
            title="La série reste disponible dans l’historique pour être reprise plus tard."
          >
            <ArrowLeft size={16} aria-hidden="true" />
            Retour aux séries
          </button>
          <div className="flex items-center gap-2">
            <GenerationBadge
              generation={session.generation}
              report={Boolean(session.generation)}
              className="max-w-[17rem]"
            />
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm text-muted hover:text-danger"
              onClick={() => confirmDeleteQuizSession(session)}
              disabled={answering || finishing}
              aria-label="Supprimer la série"
              title="Supprimer la série"
            >
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        <section className="panel p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="chip chip-accent">{quizKindLabel(session.kind)}</span>
              <span className="chip">{difficultyLabel(session.difficulty)}</span>
              <span className="chip">
                {session.feedbackMode === 'immediate' ? 'Correction immédiate' : 'Fin de série'}
              </span>
            </div>
            <span className="text-xs text-muted tabular-nums">
              Question {safePosition + 1} / {session.questions.length}
              <span className="text-dim"> · </span>
              {session.feedbackMode === 'immediate'
                ? `${session.correctCount} juste${session.correctCount > 1 ? 's' : ''}`
                : `${session.answeredCount} répondue${session.answeredCount > 1 ? 's' : ''}`}
            </span>
          </div>

          <div className="mt-3 flex gap-0.5" aria-hidden="true">
            {session.questions.map((question) => {
              const color = !question.answered
                ? question.position === safePosition
                  ? 'bg-accent/70'
                  : 'bg-line'
                : question.revealed
                  ? question.isCorrect
                    ? 'bg-ok'
                    : 'bg-danger'
                  : 'bg-accent/40';
              return <span key={question.position} className={`h-1 flex-1 ${color}`} />;
            })}
          </div>

          <div className="mt-4 border-t border-line pt-4">
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-medium text-dim">
                Question {safePosition + 1}
              </p>
              {revealed ? (
                <span className={current.isCorrect ? 'chip chip-ok' : 'chip chip-danger'}>
                  {current.isCorrect ? (
                    <CheckCircle2 size={16} aria-hidden="true" />
                  ) : (
                    <XCircle size={16} aria-hidden="true" />
                  )}
                  {current.isCorrect ? 'Correct' : 'Incorrect'}
                </span>
              ) : null}
            </div>

            <div className="mt-2 text-fg">
              <MarkdownView content={current.prompt} />
            </div>

            {isChoice ? (
              <div className="mt-4 space-y-1.5" role="group" aria-label="Options de réponse">
                {(current.options ?? []).map((option, index) => {
                  const isCorrectOption = revealed && index === current.feedback?.correctIndex;
                  const isWrongPick =
                    revealed && index === current.userAnswer && current.isCorrect !== true;
                  const isPicked = !answered && selected === index;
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
                      disabled={answered || answering || finishing}
                      aria-pressed={isPicked}
                      onClick={() => {
                        if (answered) return;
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
                        {answerMarker(current.type, index, option)}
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
            ) : !answered ? (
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
                  disabled={answering || finishing}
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
                    if (!answering && !finishing && !answered) submitAnswer();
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

            {revealed && current.feedback?.revealed ? (
              <div className="anim-rise mt-4 rounded-lg border border-line bg-surface/60 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p
                    className={`text-xs font-medium ${
                      current.isCorrect ? 'text-ok' : 'text-danger'
                    }`}
                  >
                    {answeredLabel}
                  </p>
                  {lastXp > 0 ? (
                    <span className="chip chip-ok">
                      <Zap size={16} aria-hidden="true" />+{lastXp} XP
                    </span>
                  ) : null}
                </div>

                <dl className="mt-2 grid gap-2 text-dense sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-dim">
                      Votre réponse
                    </dt>
                    <dd className="mt-0.5 break-words text-fg">
                      {current.feedback.userAnswer ?? '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-dim">
                      Réponse attendue
                    </dt>
                    <dd className="mt-0.5 break-words text-fg">{current.feedback.expected ?? '—'}</dd>
                  </div>
                </dl>

                {Array.isArray(current.feedback.acceptedAnswers) &&
                current.feedback.acceptedAnswers.length > 1 ? (
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">
                    Autres réponses acceptées : {current.feedback.acceptedAnswers.slice(1).join(' · ')}
                  </p>
                ) : null}

                {current.feedback.semantic ? (
                  <p className="mt-1.5 text-xs text-accent">
                    Réponse proche acceptée après vérification sémantique par l’IA.
                  </p>
                ) : null}

                <div className="mt-3 border-t border-line pt-3">
                  <p className="text-xs font-medium text-accent">
                    Explication
                  </p>
                  <div className="mt-1.5">
                    <MarkdownView content={current.feedback.explanation ?? ''} />
                  </div>
                </div>

                {!current.isCorrect && current.feedback.coursePassage ? (
                  <CoursePassage passage={current.feedback.coursePassage} className="mt-3" />
                ) : null}
              </div>
            ) : null}

            <InlineError className="mt-3">{actionError}</InlineError>

            <div className="sticky bottom-0 z-10 -mx-4 -mb-4 mt-4 flex flex-col gap-2 rounded-b-xl border-t border-line bg-canvas/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:mb-0 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2 sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
              {revealed ? (
                <button
                  type="button"
                  className="btn btn-primary w-full sm:w-auto"
                  onClick={goNext}
                  disabled={answering || finishing}
                >
                  {hasRemaining ? 'Question suivante' : 'Voir les résultats'}
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              ) : answered ? null : (
                <button
                  type="button"
                  className="btn btn-primary w-full sm:w-auto"
                  onClick={submitAnswer}
                  disabled={
                    answering ||
                    finishing ||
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
              <span className="hidden text-xs text-dim sm:inline">Ctrl + Entrée pour valider</span>
            </div>
          </div>
        </section>

        {session.feedbackMode === 'end' && !revealed ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-canvas/40 px-3.5 py-2.5">
            <p className="text-xs leading-relaxed text-muted">
              Les questions sans réponse comptent comme non réussies. La correction complète s’affiche
              à la fin de la série.
            </p>
            <button
              type="button"
              className="btn btn-sm w-full sm:w-auto"
              onClick={finishSession}
              disabled={finishing || answering}
            >
              {finishing ? (
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              ) : (
                <Eye size={16} aria-hidden="true" />
              )}
              Terminer et voir la correction
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

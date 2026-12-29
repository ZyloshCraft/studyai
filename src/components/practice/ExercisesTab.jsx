import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  History,
  Loader2,
  Pilcrow,
  RefreshCw,
  Repeat,
  Target,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { Link } from '../../lib/router.jsx';
import { api } from '../../lib/api.js';
import {
  DIFFICULTY_OPTIONS,
  IMAGE_ACCEPT,
  MAX_ANSWER_CHARS,
  MAX_FOCUS_ERRORS,
  canUseVision,
  difficultyLabel,
  errorsToFocusText,
  formatGrade,
  generationFromStored,
  parseFocusErrors,
  validateImageFile,
} from '../../lib/practice.js';
import { formatBytes, formatDateTime, pluralize } from '../../lib/format.js';
import { useGamification } from '../../context/GamificationContext.jsx';
import { useSettings } from '../../context/SettingsContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useUi } from '../../context/UiContext.jsx';
import { useCtrlEnter } from '../../hooks/useCtrlEnter.js';
import { GenerationBadge } from '../GenerationBadge.jsx';
import { MarkdownView } from '../MarkdownView.jsx';
import { CoursePassage } from '../CoursePassage.jsx';
import { LoadingState } from '../States.jsx';
import { InlineError, InlineNote, ResourceChecklist, initialResourceSelection } from './Shared.jsx';

function formatPoints(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return number.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
}

function originLabel(origin) {
  if (origin === 'similar') return 'Ciblé sur vos erreurs';
  if (origin === 'ai') return 'Inédit';
  return null;
}

/**
 * Onglet exercices d’application : génération d’un énoncé inédit à partir des
 * ressources cochées, dépôt d’une copie (texte avec aperçu LaTeX en direct,
 * photo de brouillon si un provider vision est prêt), correction IA barémée
 * sur 20 puis génération d’un exercice similaire ciblant les erreurs.
 */
export function ExercisesTab({ chapterId, resources, presetResourceIds, active = true }) {
  const gamification = useGamification();
  const { ai, status: aiStatus } = useSettings();
  const toast = useToast();
  const ui = useUi();
  const visionReady = canUseVision(ai);
  const answerId = useId();
  const focusId = useId();

  // ── Formulaire de génération ───────────────────────────────────────────
  const [difficulty, setDifficulty] = useState('medium');
  const [selectedIds, setSelectedIds] = useState(() => initialResourceSelection(resources, presetResourceIds));
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const [formError, setFormError] = useState(null);

  // ── Historique ─────────────────────────────────────────────────────────
  const [history, setHistory] = useState({ status: 'loading', items: [], error: null });
  const historyRequest = useRef(0);
  const [openingId, setOpeningId] = useState(null);

  // ── Exercice courant ───────────────────────────────────────────────────
  const [exercise, setExercise] = useState(null);
  const [liveExercise, setLiveExercise] = useState({ exerciseId: null, generation: null });
  const [liveCorrection, setLiveCorrection] = useState({ submissionId: null, generation: null });
  const [lastXp, setLastXp] = useState(0);
  const [actionError, setActionError] = useState(null);

  // ── Copie de l’élève ───────────────────────────────────────────────────
  const [answerText, setAnswerText] = useState('');
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState(null);
  const [imageError, setImageError] = useState(null);
  const [correcting, setCorrecting] = useState(false);
  const correctingRef = useRef(false);
  const fileInputRef = useRef(null);

  // ── Remédiation ciblée ─────────────────────────────────────────────────
  const [focusText, setFocusText] = useState('');
  const [focusError, setFocusError] = useState(null);
  const [similarError, setSimilarError] = useState(null);
  const [generatingSimilar, setGeneratingSimilar] = useState(false);
  const similarRef = useRef(false);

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
        const data = await api.listExercises(chapterId);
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

  // Aperçu local de la photo (URL révoquée au changement ou au démontage).
  useEffect(() => {
    if (!imageFile) {
      setImagePreview(null);
      return undefined;
    }
    const url = URL.createObjectURL(imageFile);
    setImagePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);

  const clearCopy = () => {
    setAnswerText('');
    setImageFile(null);
    setImageError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleImageChange = (event) => {
    const file = event.target.files?.[0] ?? null;
    if (!file) return;
    const invalid = validateImageFile(file);
    if (invalid) {
      setImageError(invalid);
      setImageFile(null);
      event.target.value = '';
      return;
    }
    setImageError(null);
    setImageFile(file);
  };

  const clearImage = () => {
    setImageFile(null);
    setImageError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const generate = async () => {
    if (creatingRef.current) return;
    if (resources.length === 0) {
      setFormError('Ce chapitre ne contient aucune ressource : importez un cours pour générer un exercice.');
      return;
    }
    const resourceIds = resources.filter((resource) => selectedIds.has(resource.id)).map((resource) => resource.id);
    if (resourceIds.length === 0) {
      setFormError('Cochez au moins une ressource source.');
      return;
    }
    creatingRef.current = true;
    setCreating(true);
    setFormError(null);
    try {
      const data = await api.createExercise(chapterId, { difficulty, resourceIds });
      setExercise(data);
      setLiveExercise({ exerciseId: data.id, generation: data.generation ?? null });
      setLiveCorrection({ submissionId: null, generation: null });
      setFocusText('');
      setFocusError(null);
      setSimilarError(null);
      setActionError(null);
      setLastXp(0);
      clearCopy();
      loadHistory({ silent: true });
    } catch (error) {
      setFormError(error?.message || 'La génération de l’exercice a échoué.');
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const openExercise = async (id) => {
    if (openingId !== null || creatingRef.current || correctingRef.current) return;
    setOpeningId(id);
    setFormError(null);
    try {
      const detail = await api.getExercise(id);
      setExercise(detail);
      setLiveExercise({ exerciseId: null, generation: null });
      setLiveCorrection({ submissionId: null, generation: null });
      setFocusText(errorsToFocusText(detail.submissions?.[0]?.grading));
      setFocusError(null);
      setSimilarError(null);
      setActionError(null);
      setLastXp(0);
      clearCopy();
    } catch (error) {
      setFormError(error?.message || 'Impossible de charger cet exercice.');
    } finally {
      setOpeningId(null);
    }
  };

  const leaveExercise = () => {
    if (correctingRef.current || similarRef.current) return;
    setExercise(null);
    setLiveExercise({ exerciseId: null, generation: null });
    setLiveCorrection({ submissionId: null, generation: null });
    setFocusText('');
    setFocusError(null);
    setSimilarError(null);
    setActionError(null);
    setLastXp(0);
    clearCopy();
    loadHistory({ silent: true });
  };

  const confirmDeleteExercise = useCallback(
    (target) => {
      if (!target || correctingRef.current || similarRef.current) return;
      const isCurrent = exercise?.id === target.id;
      ui.openConfirm({
        title: 'Supprimer l’exercice',
        message: `Supprimer définitivement « ${target.title} » ?`,
        details: `Les copies corrigées (${pluralize(target.submissionsCount ?? 0, 'copie')}) et les photos de brouillon seront supprimées. Action irréversible.`,
        confirmLabel: 'Supprimer l’exercice',
        onConfirm: async () => {
          await api.deleteExercise(target.id);
          toast.success('Exercice supprimé', `« ${target.title} » a été supprimé.`);
          if (isCurrent) {
            setExercise(null);
            setLiveExercise({ exerciseId: null, generation: null });
            setLiveCorrection({ submissionId: null, generation: null });
            setFocusText('');
            setFocusError(null);
            setSimilarError(null);
            setActionError(null);
            setLastXp(0);
            clearCopy();
          }
          loadHistory({ silent: true });
        },
      });
    },
    [exercise, ui, toast, loadHistory],
  );

  const submitAnswer = async () => {
    if (!exercise || correctingRef.current) return;
    const text = answerText.trim();
    if (!text && !imageFile) {
      setActionError('Rédigez une réponse ou joignez une photo de brouillon.');
      return;
    }
    if (text.length > MAX_ANSWER_CHARS) {
      setActionError(
        `La réponse ne doit pas dépasser ${MAX_ANSWER_CHARS.toLocaleString('fr-FR')} caractères.`,
      );
      return;
    }
    if (imageFile) {
      if (!visionReady) {
        setActionError(
          'Aucun provider IA prêt ne dispose d’un modèle vision. Retirez la photo ou configurez un modèle vision dans Paramètres.',
        );
        return;
      }
      const invalid = validateImageFile(imageFile);
      if (invalid) {
        setImageError(invalid);
        return;
      }
    }

    correctingRef.current = true;
    setCorrecting(true);
    setActionError(null);
    setFocusError(null);
    setSimilarError(null);
    try {
      let payload;
      if (imageFile) {
        payload = new FormData();
        payload.append('answerText', text);
        payload.append('image', imageFile, imageFile.name || 'brouillon.png');
      } else {
        payload = { answerText: text };
      }
      const data = await api.submitExercise(exercise.id, payload);
      if (data.gamification) gamification.apply(data.gamification);
      const submission = data.submission;
      setLiveCorrection({ submissionId: submission.id, generation: data.generation ?? null });
      setLastXp(data.xpEarned || 0);
      setExercise((previous) =>
        previous
          ? {
              ...previous,
              submissions: [submission, ...(previous.submissions ?? [])],
              submissionsCount: (previous.submissionsCount ?? 0) + 1,
              latestSubmission: {
                id: submission.id,
                grade: submission.grade,
                createdAt: submission.createdAt,
              },
            }
          : previous,
      );
      setFocusText(errorsToFocusText(submission.grading));
      setFocusError(null);
      clearCopy();
      loadHistory({ silent: true });
    } catch (error) {
      setActionError(error?.message || 'La correction de la copie a échoué.');
    } finally {
      correctingRef.current = false;
      setCorrecting(false);
    }
  };

  const generateSimilar = async () => {
    if (!exercise || similarRef.current) return;
    const { lines, error } = parseFocusErrors(focusText);
    if (error) {
      setFocusError(error);
      return;
    }
    similarRef.current = true;
    setGeneratingSimilar(true);
    setFocusError(null);
    setSimilarError(null);
    setActionError(null);
    try {
      const payload = lines.length > 0 ? { focusErrors: lines } : {};
      const data = await api.createSimilarExercise(exercise.id, payload);
      setExercise(data);
      setLiveExercise({ exerciseId: data.id, generation: data.generation ?? null });
      setLiveCorrection({ submissionId: null, generation: null });
      setFocusText('');
      setFocusError(null);
      setSimilarError(null);
      setActionError(null);
      setLastXp(0);
      clearCopy();
      loadHistory({ silent: true });
    } catch (err) {
      setSimilarError(err?.message || 'La génération de l’exercice ciblé a échoué.');
    } finally {
      similarRef.current = false;
      setGeneratingSimilar(false);
    }
  };

  useCtrlEnter(
    () => {
      if (!exercise || correctingRef.current || generatingSimilar || creatingRef.current) return;
      if (!answerText.trim() && !imageFile) return;
      submitAnswer();
    },
    Boolean(active && exercise),
  );

  const busy = correcting || generatingSimilar;
  const latest = exercise?.submissions?.[0] ?? null;
  const correction = latest?.grading ?? null;
  const passageByError = new Map(
    (Array.isArray(latest?.coursePassages) ? latest.coursePassages : [])
      .filter((entry) => entry && Number.isInteger(entry.errorIndex))
      .map((entry) => [entry.errorIndex, entry]),
  );
  const latestLiveGeneration = liveExercise.exerciseId === exercise?.id ? liveExercise.generation : null;
  const correctionLiveGeneration =
    liveCorrection.submissionId !== null && latest && liveCorrection.submissionId === latest.id
      ? liveCorrection.generation
      : null;

  // ── Liste et génération ────────────────────────────────────────────────
  if (!exercise) {
    return (
      <div className="h-full overflow-y-auto p-4 sm:p-5">
        <div className="space-y-4">
          <section className="panel p-4">
            <div className="flex items-center gap-2">
              <Pilcrow size={16} className="text-accent" aria-hidden="true" />
              <h3 className="font-display text-xl leading-snug font-medium text-fg">
                Nouvel exercice d’application
              </h3>
            </div>

            <div className="mt-4 space-y-4">
              <div>
                <span className="label">Difficulté</span>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Difficulté">
                  {DIFFICULTY_OPTIONS.map((option) => {
                    const isActive = difficulty === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => setDifficulty(option.value)}
                        disabled={creating}
                        className={`h-11 rounded-lg border px-3 text-sm font-medium transition-colors sm:h-8 sm:text-xs ${
                          isActive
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

              <ResourceChecklist
                resources={resources}
                selected={selectedIds}
                onChange={setSelectedIds}
                disabled={creating}
                hint="L’énoncé est rédigé à partir des extraits des ressources cochées. La correction de votre copie est notée sur 20, critère par critère."
              />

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
                  {creating ? 'Génération en cours…' : 'Générer un exercice'}
                </button>
                <span className="text-xs text-dim tabular-nums">
                  {difficultyLabel(difficulty).toLowerCase()} · énoncé inédit · +30 XP à la correction
                </span>
              </div>
            </div>
          </section>

          <section className="panel p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History size={16} className="text-accent" aria-hidden="true" />
                <h3 className="font-display text-xl leading-snug font-medium text-fg">
                  Historique des exercices
                </h3>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                onClick={() => loadHistory()}
                disabled={history.status === 'loading'}
                title="Rafraîchir l’historique"
                aria-label="Rafraîchir l’historique des exercices"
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

              {history.status === 'ready' && history.items.length === 0 ? (
                <p className="text-dense leading-relaxed text-muted">
                  Aucun exercice enregistré pour ce chapitre. Générez votre premier exercice ci-dessus : il restera
                  disponible ici avec ses copies corrigées.
                </p>
              ) : null}

              {history.items.length > 0 ? (
                <ul className="space-y-1.5">
                  {history.items.map((item) => (
                    <li key={item.id} className="flex items-stretch gap-1">
                      <button
                        type="button"
                        onClick={() => openExercise(item.id)}
                        disabled={openingId !== null}
                        className="flex min-h-12 min-w-0 flex-1 items-center justify-between gap-3 rounded-lg border border-line bg-canvas/40 px-3 py-3 text-left transition-colors hover:border-accent/60 disabled:opacity-60"
                      >
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="min-w-0 truncate text-dense font-medium text-fg">
                              {item.title}
                            </span>
                          </span>
                          <span className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className="chip">{difficultyLabel(item.difficulty)}</span>
                            {originLabel(item.origin) ? <span className="chip">{originLabel(item.origin)}</span> : null}
                            {item.latestSubmission && item.latestSubmission.grade !== null ? (
                              <span className="chip chip-ok">{formatGrade(item.latestSubmission.grade)}</span>
                            ) : (
                              <span className="chip chip-warn">Sans copie</span>
                            )}
                            <span className="text-xs text-dim tabular-nums">
                              {formatDateTime(item.createdAt)} · {pluralize(item.submissionsCount ?? 0, 'copie')}
                            </span>
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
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
                        onClick={() => confirmDeleteExercise(item)}
                        disabled={openingId !== null}
                        aria-label={`Supprimer l’exercice ${item.title}`}
                        title="Supprimer l’exercice"
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </section>
        </div>
      </div>
    );
  }

  // ── Exercice en cours ──────────────────────────────────────────────────
  const gradeValue = Number(latest?.grade);
  const progressWidth = Number.isFinite(gradeValue) ? Math.min(100, Math.max(0, (gradeValue / 20) * 100)) : 0;

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-5">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" className="btn btn-ghost btn-sm -ml-2" onClick={leaveExercise} disabled={busy}>
            <ArrowLeft size={16} aria-hidden="true" />
            Retour aux exercices
          </button>
          <div className="flex items-center gap-2">
            <GenerationBadge
              generation={latestLiveGeneration}
              report={Boolean(latestLiveGeneration)}
              className="max-w-[17rem]"
            />
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm text-muted hover:text-danger"
              onClick={() => confirmDeleteExercise(exercise)}
              disabled={busy}
              aria-label={`Supprimer l’exercice ${exercise.title}`}
              title="Supprimer l’exercice"
            >
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        <section className="panel p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="kicker">
                <Target size={16} aria-hidden="true" />
                Énoncé
              </p>
              <h3 className="mt-1.5 font-display text-2xl leading-snug font-medium break-words text-fg">
                {exercise.title}
              </h3>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="chip chip-accent">{difficultyLabel(exercise.difficulty)}</span>
            {originLabel(exercise.origin) ? <span className="chip">{originLabel(exercise.origin)}</span> : null}
            <span className="chip">{formatDateTime(exercise.createdAt)}</span>
          </div>
          <div className="mt-3 border-t border-line pt-3">
            <MarkdownView content={exercise.statement} />
          </div>
        </section>

        {correction ? (
          <>
            <section className="panel p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="kicker">
                    <CheckCircle2 size={16} aria-hidden="true" />
                    Correction
                  </p>
                  <p className="mt-1 text-xs text-dim tabular-nums">{formatDateTime(latest.createdAt)}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {lastXp > 0 ? (
                      <span className="chip chip-ok">
                        <Zap size={16} aria-hidden="true" />+{lastXp} XP
                      </span>
                    ) : null}
                    {exercise.submissions.length > 1 ? (
                      <span className="chip">{exercise.submissions.length} copies corrigées</span>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <GenerationBadge
                    generation={correctionLiveGeneration ?? generationFromStored(latest)}
                    report={Boolean(correctionLiveGeneration)}
                    className="max-w-[17rem]"
                  />
                  <span
                    className={`font-display text-4xl leading-none font-medium tabular-nums ${
                      gradeValue >= 15 ? 'text-ok' : gradeValue >= 10 ? 'text-accent' : 'text-warn'
                    }`}
                  >
                    {formatGrade(latest.grade)}
                  </span>
                </div>
              </div>

              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-line" aria-hidden="true">
                <div
                  className={`h-full origin-left rounded-full transition-transform duration-500 ease-paper ${
                    gradeValue >= 15 ? 'bg-ok' : gradeValue >= 10 ? 'bg-accent' : 'bg-warn'
                  }`}
                  style={{ transform: `scaleX(${progressWidth / 100})` }}
                />
              </div>

              <details className="mt-3 rounded-lg border border-line bg-canvas/40">
                <summary className="flex min-h-11 cursor-pointer items-center px-3 py-2 text-xs font-medium text-muted transition-colors hover:text-accent">
                  Votre copie envoyée
                </summary>
                <div className="border-t border-line p-3">
                  {latest.answerText ? (
                    <MarkdownView content={latest.answerText} />
                  ) : (
                    <p className="text-xs text-muted">Aucune réponse écrite : copie déposée en photo uniquement.</p>
                  )}
                  {latest.hasImage && latest.imageUrl ? (
                    <a
                      href={latest.imageUrl}
                      target="_blank"
                      rel="noreferrer"
                      title="Ouvrir la photo de brouillon dans un nouvel onglet"
                      className="mt-2 inline-block rounded-lg border border-line bg-canvas/40 p-1.5"
                    >
                      <img
                        src={latest.imageUrl}
                        alt="Photo de brouillon envoyée"
                        className="max-h-48 max-w-full object-contain"
                      />
                    </a>
                  ) : null}
                </div>
              </details>

              {Array.isArray(correction.bareme) && correction.bareme.length > 0 ? (
                <div className="mt-4">
                  <p className="text-sm font-medium text-accent">
                    Barème détaillé
                  </p>
                  <div className="mt-2 overflow-x-auto rounded-lg border border-line">
                    <table className="w-full border-collapse text-left text-dense">
                      <thead>
                        <tr className="border-b border-line bg-surface/70 text-xs text-muted">
                          <th className="px-3 py-2 font-medium">Critère</th>
                          <th className="px-3 py-2 text-right font-medium whitespace-nowrap">Points</th>
                          <th className="px-3 py-2 font-medium">Commentaire</th>
                        </tr>
                      </thead>
                      <tbody>
                        {correction.bareme.map((item, index) => {
                          const tone =
                            item.attribues >= item.points
                              ? 'text-ok'
                              : item.attribues > 0
                                ? 'text-warn'
                                : 'text-danger';
                          return (
                            <tr key={index} className="border-b border-line/70 align-top last:border-b-0">
                              <td className="px-3 py-2 break-words text-fg">{item.critere || '—'}</td>
                              <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                                <span className={tone}>{formatPoints(item.attribues)}</span>
                                <span className="text-dim"> / {formatPoints(item.points)}</span>
                              </td>
                              <td className="px-3 py-2 leading-relaxed break-words text-muted">
                                {item.commentaire || '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="border-t border-line bg-surface/60 text-xs">
                          <td className="px-3 py-2 text-muted">Total</td>
                          <td className="px-3 py-2 text-right font-medium whitespace-nowrap text-accent tabular-nums">
                            {formatGrade(latest.grade)}
                          </td>
                          <td className="px-3 py-2" />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              ) : null}

              {Array.isArray(correction.pointsJustes) && correction.pointsJustes.length > 0 ? (
                <div className="mt-4">
                  <p className="text-sm font-medium text-ok">
                    Points justes
                  </p>
                  <ul className="mt-1.5 space-y-1 text-dense leading-relaxed text-muted">
                    {correction.pointsJustes.map((item, index) => (
                      <li key={index} className="flex items-start gap-2">
                        <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-ok" aria-hidden="true" />
                        <span className="min-w-0 break-words">{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="mt-4">
                {Array.isArray(correction.erreurs) && correction.erreurs.length > 0 ? (
                  <>
                    <p className="text-sm font-medium text-danger">
                      Erreurs et oublis
                    </p>
                    <ul className="mt-1.5 space-y-2">
                      {correction.erreurs.map((item, index) => (
                        <li key={index} className="rounded-lg border border-danger/30 bg-danger/[0.05] px-3 py-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={item.type === 'oubli' ? 'chip chip-warn' : 'chip chip-danger'}>
                              {item.type === 'oubli' ? 'Oubli' : 'Erreur'}
                            </span>
                            <span className="min-w-0 text-dense leading-relaxed break-words text-fg">
                              {item.description}
                            </span>
                          </div>
                          {item.conseil ? (
                            <p className="mt-1 text-xs leading-relaxed text-muted">
                              <span className="text-xs font-medium text-dim">
                                Conseil :{' '}
                              </span>
                              {item.conseil}
                            </p>
                          ) : null}
                          {passageByError.has(index) ? (
                            <CoursePassage passage={passageByError.get(index)} className="mt-2.5" />
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="rounded-lg border border-ok/30 bg-ok/[0.06] px-3 py-2 text-dense text-ok">
                    Aucune erreur ni oubli relevé sur cette copie.
                  </p>
                )}
              </div>

              <div className="mt-4 border-t border-line pt-3.5">
                <p className="text-sm font-medium text-accent">
                  Méthode attendue
                </p>
                <div className="mt-1.5">
                  <MarkdownView content={correction.methodeAttendue} />
                </div>
              </div>

              <div className="mt-4 border-t border-line pt-3.5">
                <p className="text-sm font-medium text-accent">
                  Corrigé
                </p>
                <div className="mt-1.5">
                  <MarkdownView content={correction.corrige} />
                </div>
              </div>
            </section>

            <section className="panel p-4">
              <div className="flex items-center gap-2">
                <Target size={16} className="text-accent" aria-hidden="true" />
                <h3 className="font-display text-xl leading-snug font-medium text-fg">
                  Remédiation ciblée
                </h3>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">
                Générez un nouvel exercice inédit de même difficulté qui cible les erreurs et oublis ci-dessous (une
                erreur par ligne, {MAX_FOCUS_ERRORS} maximum). Vous pouvez ajuster la liste avant de lancer la
                génération.
              </p>
              <label htmlFor={focusId} className="label mt-3">
                Erreurs et oublis à cibler
              </label>
              <textarea
                id={focusId}
                className="field"
                rows={4}
                value={focusText}
                onChange={(event) => {
                  setFocusText(event.target.value);
                  if (focusError) setFocusError(null);
                  if (similarError) setSimilarError(null);
                }}
                disabled={generatingSimilar}
                placeholder="Une erreur ou un oubli par ligne…"
                spellCheck="false"
              />
              <InlineError className="mt-2">{focusError}</InlineError>
              <InlineError className="mt-2">{similarError}</InlineError>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="btn btn-primary w-full sm:w-auto"
                  onClick={generateSimilar}
                  disabled={generatingSimilar || correcting}
                  aria-busy={generatingSimilar}
                  title="Génère un exercice inédit de même difficulté ciblé sur les erreurs ci-dessus"
                >
                  {generatingSimilar ? (
                    <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Repeat size={16} aria-hidden="true" />
                  )}
                  {generatingSimilar ? 'Génération de l’exercice ciblé…' : 'Générer un exercice ciblé'}
                </button>
                {focusText.trim() === '' ? (
                  <span className="text-xs text-dim">
                    Liste vide : l’IA reprend les erreurs du dernier corrigé.
                  </span>
                ) : null}
              </div>
            </section>
          </>
        ) : null}

        <section className="panel p-4">
          <div className="flex items-center gap-2">
            <ClipboardList size={16} className="text-accent" aria-hidden="true" />
            <h3 className="font-display text-xl leading-snug font-medium text-fg">
              {latest ? 'Nouvelle copie' : 'Votre copie'}
            </h3>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            {latest
              ? 'Soumettez une nouvelle copie pour obtenir une correction actualisée de ce même exercice.'
              : 'Rédigez votre résolution étape par étape. La correction IA détaille le barème point par point sur 20.'}
          </p>

          <div className="mt-3">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={answerId} className="label !mb-0">
                Votre réponse
              </label>
              <span className="text-xs text-dim tabular-nums">
                {answerText.length.toLocaleString('fr-FR')} / {MAX_ANSWER_CHARS.toLocaleString('fr-FR')}
              </span>
            </div>
            <textarea
              id={answerId}
              className="field mt-1.5 min-h-[7.5rem]"
              rows={6}
              value={answerText}
              onChange={(event) => {
                setAnswerText(event.target.value);
                if (actionError) setActionError(null);
              }}
              maxLength={MAX_ANSWER_CHARS}
              disabled={correcting || generatingSimilar}
              placeholder="Rédigez votre résolution… LaTeX accepté : $...$ en ligne, $$...$$ centré."
              spellCheck="false"
            />
          </div>

          {answerText.trim() ? (
            <div className="mt-3 rounded-lg border border-line bg-canvas/40">
              <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5">
                <span className="text-xs font-medium text-accent">
                  Aperçu
                </span>
                <span className="text-xs text-dim">Markdown · LaTeX</span>
              </div>
              <div className="p-3">
                <MarkdownView content={answerText} />
              </div>
            </div>
          ) : null}

          <div className="mt-4 border-t border-line pt-3">
            <p className="label !mb-0.5">
              Photo de brouillon <span className="text-dim">(optionnelle)</span>
            </p>
            <p className="text-xs leading-relaxed text-muted">
              Joignez une photo de votre brouillon manuscrit (JPG, PNG ou WebP, 25 Mo maximum) pour une correction
              à partir de la photo.
            </p>

            {visionReady ? (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={IMAGE_ACCEPT}
                  className="hidden"
                  onChange={handleImageChange}
                  disabled={correcting || generatingSimilar}
                  tabIndex={-1}
                />
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={correcting || generatingSimilar}
                  >
                    <Camera size={16} aria-hidden="true" />
                    {imageFile ? 'Changer la photo' : 'Choisir une photo'}
                  </button>
                  {imageFile ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={clearImage}
                        disabled={correcting || generatingSimilar}
                      >
                        <X size={16} aria-hidden="true" />
                        Retirer
                      </button>
                      <span className="min-w-0 max-w-[12rem] truncate text-xs text-muted" title={imageFile.name}>
                        {imageFile.name}
                      </span>
                    </>
                  ) : null}
                </div>
              </>
            ) : (
              <InlineNote className="mt-2">
                Photo de brouillon indisponible : aucun provider IA prêt ne dispose d’un modèle vision.{' '}
                {aiStatus === 'loading' ? (
                  'Lecture de la configuration en cours…'
                ) : (
                  <>
                    Rédigez votre réponse en texte ou{' '}
                    <Link to="/settings" className="link-accent inline-flex min-h-11 items-center">
                      configurez un modèle vision dans Paramètres
                    </Link>
                    .
                  </>
                )}
              </InlineNote>
            )}

            {imageError ? <InlineError className="mt-2">{imageError}</InlineError> : null}

            {imageFile && imagePreview ? (
              <div className="mt-2 flex items-start gap-3 rounded-lg border border-line bg-canvas/40 p-2">
                <img
                  src={imagePreview}
                  alt="Aperçu de la photo de brouillon"
                  className="max-h-36 max-w-[10rem] rounded-md border border-line object-contain"
                />
                <div className="min-w-0 flex-1 text-xs leading-relaxed text-muted">
                  <p className="break-all text-fg">{imageFile.name}</p>
                  <p className="mt-0.5 text-xs text-dim tabular-nums">{formatBytes(imageFile.size)}</p>
                  <p className="mt-1">La photo sera envoyée avec votre réponse au moment de la correction.</p>
                </div>
              </div>
            ) : null}
          </div>

          <InlineError className="mt-3">{actionError}</InlineError>

          <div className="sticky bottom-0 z-10 -mx-4 -mb-4 mt-3 flex flex-col gap-2 rounded-b-xl border-t border-line bg-canvas/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:mb-0 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2 sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
            <button
              type="button"
              className="btn btn-primary w-full sm:w-auto"
              onClick={submitAnswer}
              disabled={busy || (!answerText.trim() && !imageFile)}
              aria-busy={correcting}
            >
              {correcting ? (
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              ) : (
                <Pilcrow size={16} aria-hidden="true" />
              )}
              {correcting ? 'Correction en cours…' : latest ? 'Corriger cette nouvelle copie' : 'Corriger ma copie'}
            </button>
            <span className="hidden text-xs text-dim sm:inline">Ctrl + Entrée pour valider</span>
          </div>
          {correcting ? (
            <p className="mt-2 text-xs text-muted" role="status">
              L’IA corrige votre copie point par point… Cela peut prendre quelques secondes.
            </p>
          ) : null}
        </section>
      </div>
    </div>
  );
}

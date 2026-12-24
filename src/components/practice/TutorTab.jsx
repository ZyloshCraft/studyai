import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronRight,
  History,
  Lightbulb,
  Loader2,
  MessageSquare,
  RefreshCw,
  Repeat,
  Send,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { api } from '../../lib/api.js';
import { MAX_CHAT_MESSAGE_CHARS, generationFromStored } from '../../lib/practice.js';
import { formatDateTime, pluralize } from '../../lib/format.js';
import { useCtrlEnter } from '../../hooks/useCtrlEnter.js';
import { GenerationBadge } from '../GenerationBadge.jsx';
import { MarkdownView } from '../MarkdownView.jsx';
import { LoadingState } from '../States.jsx';
import { InlineError, InlineNote } from './Shared.jsx';

function optionLetter(index) {
  return String.fromCharCode(65 + index);
}

/** Mini-QCM interactif créé à partir d’une réponse du tuteur. */
function MiniQuestion({ conversion, onSelect, onSubmit, onRetry, onClose }) {
  const { question, generation, selected, submitted } = conversion;
  const correct = submitted && selected === question.correctIndex;

  return (
    <div className="mt-3 border border-accent/35 bg-accent/[0.04] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-[10px] font-semibold tracking-[0.14em] text-accent uppercase">
          Question de quiz générée
        </p>
        <GenerationBadge generation={generation} report={Boolean(generation)} className="max-w-[15rem]" />
      </div>

      <div className="mt-2 text-[13px] text-fg">
        <MarkdownView content={question.prompt} />
      </div>

      <div className="mt-2.5 space-y-1.5" role="group" aria-label="Options de la question générée">
        {(question.options ?? []).map((option, index) => {
          const isCorrectOption = submitted && index === question.correctIndex;
          const isWrongPick = submitted && index === selected && !correct;
          const isPicked = !submitted && selected === index;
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
              disabled={submitted}
              aria-pressed={isPicked}
              onClick={() => onSelect(index)}
              className={`flex w-full items-start gap-2.5 border px-2.5 py-1.5 text-left text-[12.5px] leading-relaxed transition-colors disabled:cursor-default ${cls}`}
            >
              <span className="mt-0.5 flex h-[1.125rem] w-[1.125rem] shrink-0 items-center justify-center border border-line-strong font-mono text-[10px] font-semibold text-dim">
                {optionLetter(index)}
              </span>
              <span className="min-w-0 flex-1 break-words">{option}</span>
              {isCorrectOption ? (
                <Check size={13} className="mt-0.5 shrink-0 text-ok" aria-hidden="true" />
              ) : isWrongPick ? (
                <XCircle size={13} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
              ) : null}
            </button>
          );
        })}
      </div>

      {submitted ? (
        <div
          className={`mt-3 border px-3 py-2 text-[12px] leading-relaxed ${
            correct ? 'border-ok/40 bg-ok/[0.06]' : 'border-danger/40 bg-danger/[0.06]'
          }`}
        >
          <p
            className={`font-mono text-[10px] font-semibold tracking-[0.1em] uppercase ${
              correct ? 'text-ok' : 'text-danger'
            }`}
          >
            {correct
              ? `Bonne réponse (${optionLetter(selected)})`
              : selected !== null
                ? `Réponse ${optionLetter(selected)} incorrecte — bonne réponse : ${optionLetter(question.correctIndex)}`
                : `Réponse attendue : ${optionLetter(question.correctIndex)}`}
          </p>
          {question.explanation ? (
            <div className="mt-1.5">
              <MarkdownView content={question.explanation} />
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {!submitted ? (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onSubmit}
            disabled={selected === null}
          >
            <Check size={13} aria-hidden="true" />
            Valider
          </button>
        ) : (
          <button type="button" className="btn btn-sm" onClick={onRetry}>
            <Repeat size={12} aria-hidden="true" />
            Réessayer
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
          Masquer
        </button>
        <span className="font-mono text-[10px] text-dim">Enregistrée dans la banque du chapitre</span>
      </div>
    </div>
  );
}

/**
 * Onglet tuteur contextuel : discussions ancrées sur le chapitre entier ou une
 * ressource, interrupteur « Mode Indice / Socratique », badge du provider par
 * réponse et transformation d’une réponse en question de quiz jouable.
 */
export function TutorTab({ chapterId, resources, presetResourceId, active = true }) {
  const scopeId = useId();
  const messageId = useId();
  const scrollRef = useRef(null);

  const [scope, setScope] = useState(() => {
    if (presetResourceId !== null && presetResourceId !== undefined) {
      return resources.some((resource) => resource.id === presetResourceId) ? presetResourceId : null;
    }
    return null;
  });

  const [threads, setThreads] = useState({ status: 'loading', items: [], error: null });
  const threadsRequest = useRef(0);
  const [openingId, setOpeningId] = useState(null);

  const [thread, setThread] = useState(null);
  const [draftMode, setDraftMode] = useState('normal');
  const [modeUpdating, setModeUpdating] = useState(false);
  const modeUpdatingRef = useRef(false);

  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);

  const [actionError, setActionError] = useState(null);
  const [liveGeneration, setLiveGeneration] = useState(null);
  const [conversions, setConversions] = useState({});
  const convertingRef = useRef(new Set());

  // Si la ressource pré-sélectionnée disparaît (suppression), on revient au chapitre entier.
  useEffect(() => {
    if (scope !== null && !resources.some((resource) => resource.id === scope)) {
      setScope(null);
    }
  }, [resources, scope]);

  const loadThreads = useCallback(
    async ({ silent = false } = {}) => {
      threadsRequest.current += 1;
      const requestId = threadsRequest.current;
      if (!silent) {
        setThreads((previous) => ({
          ...previous,
          status: previous.items.length > 0 ? previous.status : 'loading',
          error: null,
        }));
      }
      try {
        const data = await api.listChatThreads(chapterId, scope ?? undefined);
        if (requestId !== threadsRequest.current) return;
        setThreads({ status: 'ready', items: Array.isArray(data) ? data : [], error: null });
      } catch (error) {
        if (requestId !== threadsRequest.current) return;
        setThreads((previous) => ({
          ...previous,
          status: previous.items.length > 0 ? 'ready' : 'error',
          error,
        }));
      }
    },
    [chapterId, scope],
  );

  useEffect(() => {
    loadThreads();
  }, [loadThreads]);

  const messageCount = thread?.messages?.length ?? 0;
  const openThreadId = thread?.id ?? null;

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
  }, [messageCount, openThreadId]);

  const resetConversions = () => {
    convertingRef.current = new Set();
    setConversions({});
  };

  const openThread = async (id) => {
    if (openingId !== null || sendingRef.current || modeUpdatingRef.current) return;
    setOpeningId(id);
    setActionError(null);
    try {
      const detail = await api.getChatThread(id);
      setThread(detail);
      setLiveGeneration(null);
      resetConversions();
      setText('');
      setDraftMode(detail.mode === 'socratic' ? 'socratic' : 'normal');
    } catch (error) {
      setActionError(error?.message || 'Impossible de charger cette discussion.');
    } finally {
      setOpeningId(null);
    }
  };

  const refreshThread = async () => {
    if (!thread || openingId !== null || sendingRef.current) return;
    setOpeningId(thread.id);
    setActionError(null);
    try {
      const detail = await api.getChatThread(thread.id);
      setThread((previous) => (previous && previous.id === detail.id ? detail : previous));
    } catch (error) {
      setActionError(error?.message || 'Impossible d’actualiser la discussion.');
    } finally {
      setOpeningId(null);
    }
  };

  const backToList = () => {
    if (sendingRef.current || modeUpdatingRef.current) return;
    setThread(null);
    setLiveGeneration(null);
    resetConversions();
    setText('');
    setDraftMode('normal');
    setActionError(null);
    loadThreads({ silent: true });
  };

  const toggleMode = async () => {
    if (sendingRef.current || modeUpdatingRef.current) return;
    setActionError(null);
    if (!thread) {
      setDraftMode((previous) => (previous === 'socratic' ? 'normal' : 'socratic'));
      return;
    }
    const next = thread.mode === 'socratic' ? 'normal' : 'socratic';
    modeUpdatingRef.current = true;
    setModeUpdating(true);
    try {
      const updated = await api.updateChatThread(thread.id, { mode: next });
      setThread((previous) => (previous && previous.id === updated.id ? updated : previous));
      loadThreads({ silent: true });
    } catch (error) {
      setActionError(error?.message || 'Le changement de mode a échoué.');
    } finally {
      modeUpdatingRef.current = false;
      setModeUpdating(false);
    }
  };

  const send = async () => {
    if (sendingRef.current || modeUpdatingRef.current) return;
    const message = text.trim();
    if (!message) {
      setActionError('Rédigez votre message.');
      return;
    }
    if (message.length > MAX_CHAT_MESSAGE_CHARS) {
      setActionError(
        `Le message ne doit pas dépasser ${MAX_CHAT_MESSAGE_CHARS.toLocaleString('fr-FR')} caractères.`,
      );
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setActionError(null);
    try {
      const payload = thread
        ? { threadId: thread.id, message }
        : { message, mode: draftMode, ...(scope !== null ? { resourceId: scope } : {}) };
      const data = await api.sendChatMessage(chapterId, payload);
      setThread(data.thread);
      setLiveGeneration({
        messageId: data.assistantMessage?.id ?? null,
        generation: data.generation ?? null,
      });
      setText('');
      loadThreads({ silent: true });
    } catch (error) {
      setActionError(error?.message || 'Le tuteur n’a pas pu répondre. Réessayez.');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const convert = async (message) => {
    if (convertingRef.current.has(message.id)) return;
    convertingRef.current.add(message.id);
    setActionError(null);
    setConversions((previous) => ({
      ...previous,
      [message.id]: { status: 'loading', question: null, generation: null, selected: null, submitted: false },
    }));
    try {
      const data = await api.convertChatMessageToQuestion(message.id);
      setConversions((previous) => ({
        ...previous,
        [message.id]: {
          status: 'ready',
          question: data.question,
          generation: data.generation ?? null,
          selected: null,
          submitted: false,
        },
      }));
    } catch (error) {
      convertingRef.current.delete(message.id);
      setConversions((previous) => ({
        ...previous,
        [message.id]: {
          status: 'error',
          question: null,
          generation: null,
          error: error?.message || 'La transformation en question de quiz a échoué.',
          selected: null,
          submitted: false,
        },
      }));
    }
  };

  const dismissConversion = (id) => {
    convertingRef.current.delete(id);
    setConversions((previous) => {
      if (!(id in previous)) return previous;
      const next = { ...previous };
      delete next[id];
      return next;
    });
  };

  const retryConvert = (message) => {
    convertingRef.current.delete(message.id);
    convert(message);
  };

  const selectOption = (id, index) => {
    setConversions((previous) => {
      const current = previous[id];
      if (!current || current.status !== 'ready' || current.submitted) return previous;
      return { ...previous, [id]: { ...current, selected: index } };
    });
  };

  const submitOption = (id) => {
    setConversions((previous) => {
      const current = previous[id];
      if (!current || current.status !== 'ready' || current.submitted || current.selected === null) return previous;
      return { ...previous, [id]: { ...current, submitted: true } };
    });
  };

  const replayOption = (id) => {
    setConversions((previous) => {
      const current = previous[id];
      if (!current || current.status !== 'ready') return previous;
      return { ...previous, [id]: { ...current, selected: null, submitted: false } };
    });
  };

  useCtrlEnter(
    () => {
      if (sendingRef.current || modeUpdatingRef.current) return;
      if (!text.trim()) return;
      send();
    },
    Boolean(active),
  );

  const currentMode = thread ? (thread.mode === 'socratic' ? 'socratic' : 'normal') : draftMode;
  const socratic = currentMode === 'socratic';
  const modeBusy = modeUpdating || sending;
  const canSend = !sending && !modeUpdating && text.trim().length > 0;

  const resourceLabel = (resourceId) =>
    resources.find((resource) => resource.id === resourceId)?.title ?? `Ressource #${resourceId}`;

  const renderConversion = (message) => {
    const conversion = conversions[message.id];
    if (!conversion) return null;
    if (conversion.status === 'loading') {
      return (
        <div className="mt-3 flex items-center gap-2 border border-line bg-canvas/40 px-3 py-2.5 font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
          <Loader2 size={12} className="animate-spin text-accent" aria-hidden="true" />
          <span role="status">Transformation de la réponse en question de quiz…</span>
        </div>
      );
    }
    if (conversion.status === 'error') {
      return (
        <div className="mt-3 border border-danger/35 bg-danger/[0.05] p-3">
          <InlineError>{conversion.error}</InlineError>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn btn-sm" onClick={() => retryConvert(message)}>
              <Repeat size={12} aria-hidden="true" />
              Réessayer
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => dismissConversion(message.id)}
            >
              Fermer
            </button>
          </div>
        </div>
      );
    }
    if (!conversion.question) return null;
    return (
      <MiniQuestion
        conversion={conversion}
        onSelect={(index) => selectOption(message.id, index)}
        onSubmit={() => submitOption(message.id)}
        onRetry={() => replayOption(message.id)}
        onClose={() => dismissConversion(message.id)}
      />
    );
  };

  const composer = (
    <div className="shrink-0 border-t border-line bg-panel px-4 py-3 sm:px-5">
      {actionError ? <InlineError className="mb-2.5">{actionError}</InlineError> : null}

      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <button
          type="button"
          role="switch"
          aria-checked={socratic}
          onClick={toggleMode}
          disabled={modeBusy}
          className={`inline-flex items-center gap-2 border px-2.5 py-1.5 text-left transition-colors disabled:opacity-55 ${
            socratic
              ? 'border-warn/50 bg-warn/[0.08] text-warn'
              : 'border-line bg-canvas/50 text-muted hover:border-line-strong hover:text-fg'
          }`}
        >
          <span
            className={`relative inline-flex h-4 w-7 shrink-0 items-center border transition-colors ${
              socratic ? 'border-warn/60 bg-warn/25' : 'border-line-strong bg-canvas'
            }`}
            aria-hidden="true"
          >
            <span
              className={`absolute top-[1px] h-[10px] w-[10px] transition-all ${
                socratic ? 'left-[15px] bg-warn' : 'left-[2px] bg-dim'
              }`}
            />
          </span>
          <Lightbulb size={12} aria-hidden="true" />
          <span className="font-mono text-[10px] font-semibold tracking-[0.08em] uppercase">
            Mode Indice / Socratique
          </span>
          {modeUpdating ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : null}
        </button>
        <span className="text-[11px] leading-snug text-muted">
          {socratic
            ? 'Le tuteur vous guide par des questions et des indices, sans donner la réponse finale.'
            : 'Le tuteur explique la notion et peut détailler la réponse.'}
        </span>
      </div>

      <label htmlFor={messageId} className="sr-only">
        Votre message au tuteur
      </label>
      <textarea
        id={messageId}
        className="field min-h-[4.5rem]"
        rows={3}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          if (actionError) setActionError(null);
        }}
        maxLength={MAX_CHAT_MESSAGE_CHARS}
        disabled={sending}
        placeholder={
          thread
            ? 'Approfondissez ou posez une autre question…'
            : scope !== null
              ? 'Posez une question sur la ressource sélectionnée…'
              : 'Posez une question sur ce chapitre…'
        }
        spellCheck="false"
      />

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-[10px] text-dim">
          {text.length.toLocaleString('fr-FR')} / {MAX_CHAT_MESSAGE_CHARS.toLocaleString('fr-FR')} · Ctrl + Entrée pour envoyer
        </span>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={send}
          disabled={!canSend}
          aria-busy={sending}
        >
          {sending ? (
            <Loader2 size={13} className="animate-spin" aria-hidden="true" />
          ) : (
            <Send size={13} aria-hidden="true" />
          )}
          {sending ? 'Le tuteur rédige…' : 'Envoyer'}
        </button>
      </div>
    </div>
  );

  // ── Fil de discussion ouvert ───────────────────────────────────────────
  if (thread) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="shrink-0 border-b border-line bg-canvas/40 px-4 py-2.5 sm:px-5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              className="btn btn-ghost btn-sm -ml-2"
              onClick={backToList}
              disabled={sending}
            >
              <ArrowLeft size={13} aria-hidden="true" />
              Discussions
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={refreshThread}
              disabled={openingId !== null || sending || modeUpdating}
              title="Recharger la discussion depuis le serveur"
            >
              <RefreshCw
                size={12}
                className={openingId === thread.id ? 'animate-spin' : ''}
                aria-hidden="true"
              />
              Actualiser
            </button>
          </div>
          <h3 className="mt-1 text-[14px] leading-snug font-semibold tracking-tight break-words text-fg">
            {thread.title}
          </h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {thread.resourceId ? (
              <span className="chip chip-accent max-w-full truncate" title={resourceLabel(thread.resourceId)}>
                {resourceLabel(thread.resourceId)}
              </span>
            ) : (
              <span className="chip">Tout le chapitre</span>
            )}
            <span className={thread.mode === 'socratic' ? 'chip chip-warn' : 'chip'}>
              {thread.mode === 'socratic' ? 'Indice / Socratique' : 'Explication'}
            </span>
            <span className="chip">{pluralize(messageCount, 'message')}</span>
          </div>
        </div>

        <div
          ref={scrollRef}
          className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5"
          aria-label="Messages de la discussion"
        >
          {messageCount === 0 ? (
            <p className="text-[12.5px] text-muted">Aucun message dans cette discussion.</p>
          ) : (
            <ol className="space-y-4">
              {thread.messages.map((message) => {
                const isUser = message.role === 'user';
                const isLive =
                  !isUser &&
                  liveGeneration !== null &&
                  liveGeneration.messageId === message.id &&
                  Boolean(liveGeneration.generation);
                const generation = isUser
                  ? null
                  : isLive
                    ? liveGeneration.generation
                    : generationFromStored(message);
                return (
                  <li key={message.id} className={`flex gap-2.5 ${isUser ? 'justify-end' : ''}`}>
                    {!isUser ? (
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center border border-accent/40 bg-accent/[0.08] text-accent">
                        <Bot size={14} aria-hidden="true" />
                      </span>
                    ) : null}
                    <div
                      className={`min-w-0 ${
                        isUser
                          ? 'max-w-[85%] border border-line-strong bg-surface px-3 py-2'
                          : 'flex-1'
                      }`}
                    >
                      {isUser ? (
                        <>
                          <p className="text-[13px] leading-relaxed break-words whitespace-pre-wrap text-fg">
                            {message.content}
                          </p>
                          <p className="mt-1 text-right font-mono text-[10px] text-dim">
                            {formatDateTime(message.createdAt)}
                          </p>
                        </>
                      ) : (
                        <>
                          <div className="text-fg">
                            <MarkdownView content={message.content} />
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <GenerationBadge
                              generation={generation}
                              report={Boolean(isLive)}
                              className="max-w-[15rem]"
                            />
                            <span className="font-mono text-[10px] text-dim">
                              {formatDateTime(message.createdAt)}
                            </span>
                            {!conversions[message.id] ? (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm ml-auto"
                                onClick={() => convert(message)}
                                title="Transformer cette réponse en question de quiz (QCM) enregistrée dans le chapitre"
                              >
                                <Sparkles size={12} aria-hidden="true" />
                                Transformer en question de quiz
                              </button>
                            ) : null}
                          </div>
                          {renderConversion(message)}
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}

          {sending ? (
            <p
              className="mt-4 flex items-center gap-2 font-mono text-[10px] tracking-[0.08em] text-muted uppercase"
              role="status"
            >
              <Loader2 size={12} className="animate-spin text-accent" aria-hidden="true" />
              Le tuteur rédige…
            </p>
          ) : null}
        </div>

        {composer}
      </div>
    );
  }

  // ── Choix de portée, discussions et nouvelle discussion ────────────────
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
        <div className="space-y-4">
          <section className="panel p-4">
            <div className="flex items-center gap-2">
              <MessageSquare size={14} className="text-accent" aria-hidden="true" />
              <h3 className="font-mono text-[10px] font-semibold tracking-[0.16em] text-accent uppercase">
                Portée de la discussion
              </h3>
            </div>
            <label htmlFor={scopeId} className="label mt-3">
              Le tuteur s’appuie sur
            </label>
            <select
              id={scopeId}
              className="field"
              value={scope === null ? 'all' : String(scope)}
              onChange={(event) => {
                const value = event.target.value;
                setScope(value === 'all' ? null : Number(value));
                setActionError(null);
              }}
              disabled={sending}
            >
              <option value="all">Tout le chapitre ({pluralize(resources.length, 'ressource')})</option>
              {resources.map((resource) => (
                <option key={resource.id} value={String(resource.id)}>
                  {resource.title}
                </option>
              ))}
            </select>
            <InlineNote className="mt-2.5">
              {resources.length === 0
                ? 'Ce chapitre ne contient encore aucune ressource : le tuteur répondra à partir de connaissances générales fiables, en le signalant dans sa réponse.'
                : scope === null
                  ? 'Les extraits de toutes les ressources du chapitre sont fournis au tuteur.'
                  : 'Seuls les extraits de la ressource sélectionnée sont fournis au tuteur.'}
            </InlineNote>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              La portée est fixée à la création de la discussion et ne peut plus changer ensuite. Vous pourrez
              basculer entre explication et mode Indice / Socratique à tout moment.
            </p>
          </section>

          <section className="panel p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History size={14} className="text-accent" aria-hidden="true" />
                <h3 className="font-mono text-[10px] font-semibold tracking-[0.16em] text-accent uppercase">
                  Discussions
                </h3>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                onClick={() => loadThreads()}
                disabled={threads.status === 'loading'}
                title="Rafraîchir les discussions"
                aria-label="Rafraîchir les discussions"
              >
                <RefreshCw
                  size={12}
                  className={threads.status === 'loading' ? 'animate-spin' : ''}
                  aria-hidden="true"
                />
              </button>
            </div>

            <div className="mt-3">
              {threads.status === 'loading' ? (
                <LoadingState compact label="Chargement des discussions…" />
              ) : null}

              {threads.status === 'error' ? (
                <div>
                  <InlineError>
                    Impossible de charger les discussions : {threads.error?.message || 'erreur inconnue.'}
                  </InlineError>
                  <button type="button" className="btn btn-sm mt-2" onClick={() => loadThreads()}>
                    <RefreshCw size={12} aria-hidden="true" />
                    Réessayer
                  </button>
                </div>
              ) : null}

              {threads.status === 'ready' && threads.items.length === 0 ? (
                <p className="text-[12.5px] leading-relaxed text-muted">
                  Aucune discussion pour cette portée. Écrivez votre premier message ci-dessous : le tuteur s’appuie
                  sur les extraits du cours et conserve l’historique de l’échange.
                </p>
              ) : null}

              {threads.items.length > 0 ? (
                <ul className="space-y-1.5">
                  {threads.items.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => openThread(item.id)}
                        disabled={openingId !== null}
                        className="flex w-full items-center justify-between gap-3 border border-line bg-canvas/40 px-3 py-2 text-left transition-colors hover:border-accent/60 disabled:opacity-60"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-[12.5px] font-medium text-fg">
                            {item.title}
                          </span>
                          <span className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className={item.mode === 'socratic' ? 'chip chip-warn' : 'chip'}>
                              {item.mode === 'socratic' ? 'Indice / Socratique' : 'Explication'}
                            </span>
                            <span className="font-mono text-[10px] text-dim">
                              {formatDateTime(item.updatedAt)} · {pluralize(item.messageCount ?? 0, 'message')}
                            </span>
                          </span>
                        </span>
                        <span className="shrink-0">
                          {openingId === item.id ? (
                            <Loader2 size={13} className="animate-spin text-accent" aria-hidden="true" />
                          ) : (
                            <ChevronRight size={14} className="text-dim" aria-hidden="true" />
                          )}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </section>
        </div>
      </div>

      {composer}
    </div>
  );
}

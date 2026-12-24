import { env } from '../../config.js';
import { HttpError } from '../../lib/http-error.js';
import { fitMessagesToBudget, messagesContainImage } from '../../lib/tokens.js';
import { getAiConfig } from './config.js';

const VALID_ROLES = new Set(['system', 'developer', 'user', 'assistant']);

/** Erreur du routeur IA (convertie en JSON par le gestionnaire d'erreurs). */
export class AiRouterError extends HttpError {
  constructor(status, code, message, attempts = []) {
    super(status, code, message, { attempts });
    this.name = 'AiRouterError';
    this.attempts = attempts;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Valide et normalise les messages au format OpenAI (texte ou multimodal). */
export function normalizeMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw HttpError.badRequest('Le champ « messages » doit être une liste non vide.');
  }
  return messages.map((message, index) => {
    if (!isPlainObject(message)) {
      throw HttpError.badRequest(`Message IA invalide à l'index ${index}.`);
    }
    if (!VALID_ROLES.has(message.role)) {
      throw HttpError.badRequest(`Rôle de message invalide à l'index ${index}.`);
    }
    const content = message.content;
    if (typeof content === 'string') {
      if (content.trim().length === 0) {
        throw HttpError.badRequest(`Le contenu du message ${index} est vide.`);
      }
      return { role: message.role, content };
    }
    if (Array.isArray(content) && content.length > 0) {
      const parts = content.map((part) => {
        if (!isPlainObject(part)) {
          throw HttpError.badRequest(`Partie de contenu invalide dans le message ${index}.`);
        }
        if (part.type === 'text') {
          if (typeof part.text !== 'string') {
            throw HttpError.badRequest(`Partie texte invalide dans le message ${index}.`);
          }
          return { type: 'text', text: part.text };
        }
        if (part.type === 'image_url') {
          const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
          if (typeof url !== 'string' || url.length === 0) {
            throw HttpError.badRequest(`Partie image invalide dans le message ${index}.`);
          }
          return { type: 'image_url', image_url: { url } };
        }
        throw HttpError.badRequest(`Type de contenu non supporté (${String(part.type)}) dans le message ${index}.`);
      });
      return { role: message.role, content: parts };
    }
    throw HttpError.badRequest(`Le contenu du message ${index} doit être un texte ou une liste de parties.`);
  });
}

function flattenText(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(flattenText).join('');
  if (isPlainObject(value)) {
    if (typeof value.text === 'string') return value.text;
    if (typeof value.summary === 'string') return value.summary;
  }
  return '';
}

/** Extrait le texte d'un message assistant, y compris les champs de raisonnement de certains modèles. */
function extractMessage(data) {
  const choices = Array.isArray(data?.choices) ? data.choices : null;
  const choice = choices && choices.length > 0 ? choices[0] : null;
  const message = choice?.message ?? null;
  const finishReason = choice?.finish_reason ?? null;
  if (!isPlainObject(message)) {
    return { found: false, content: '', refusal: '', reasoning: '', finishReason };
  }
  let content = '';
  if (typeof message.content === 'string') {
    content = message.content;
  } else if (Array.isArray(message.content)) {
    content = message.content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && part.type === 'text' && typeof part.text === 'string') return part.text;
        return '';
      })
      .join('');
  }
  const refusal = typeof message.refusal === 'string' ? message.refusal : '';
  // Certains modèles à raisonnement (OpenRouter, vLLM, etc.) exposent leur réflexion à part.
  const reasoning = [message.reasoning_content, message.reasoning, message.reasoning_details]
    .map(flattenText)
    .join('')
    .trim();
  return { found: true, content, refusal, reasoning, finishReason };
}

/** Extrait borné d'un corps de réponse pour diagnostiquer un retour inattendu sans noyer l'utilisateur. */
function snippet(text, max = 160) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function responseContentType(response) {
  const raw = response?.headers?.get?.('content-type') ?? '';
  return raw.split(';')[0].trim().toLowerCase();
}

/** Message explicite pour une réponse 200 sans texte exploitable. */
function describeEmptyResponse({ finishReason, reasoning, refusal, maxTokens }) {
  if (refusal) return `Réponse refusée par le modèle : ${snippet(refusal, 300)}`;
  const reason = finishReason ? `finish_reason=${finishReason}` : 'finish_reason absent';
  if (finishReason === 'length') {
    const budget = maxTokens !== undefined ? `, max_tokens=${maxTokens}` : '';
    const consumed = reasoning ? ', raisonnement consommant toute la limite' : '';
    return `Réponse vide : la limite de tokens de sortie est atteinte avant tout texte (${reason}${budget}${consumed}).`;
  }
  if (finishReason === 'content_filter') {
    return `Réponse bloquée par le filtre de contenu du provider (${reason}).`;
  }
  if (reasoning) {
    return `Le modèle a produit un raisonnement sans réponse finale (${reason}).`;
  }
  return `Le provider a renvoyé une réponse vide (${reason}).`;
}

/** Trace compacte d'une tentative échouée dans les logs du serveur (sans secret ni en-tête). */
function logFailedAttempt(attempt) {
  if (process.env.NODE_TEST_CONTEXT) return;
  const modelLabel = attempt.model ? ` (${attempt.model})` : '';
  const statusLabel = attempt.status ? ` HTTP ${attempt.status}` : '';
  const skippedLabel = attempt.skipped ? ' [ignoré]' : '';
  console.warn(
    `[IA] ${attempt.providerLabel}${modelLabel} : ${attempt.code}${statusLabel}${skippedLabel} — ${attempt.message}`,
  );
}

/**
 * Envoie une requête de complétion à un provider et renvoie la réponse brute,
 * ou l'erreur réseau/timeout correspondante. Le minuteur est toujours libéré.
 */
async function postCompletion(provider, payload, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const startedAt = Date.now();
  try {
    const response = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: buildHeaders(provider),
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const rawText = await response.text();
    return { response, rawText, timedOut: false, error: null, durationMs: Date.now() - startedAt };
  } catch (error) {
    return { response: null, rawText: '', timedOut, error, durationMs: Date.now() - startedAt };
  } finally {
    clearTimeout(timer);
  }
}

function extractErrorMessage(data, rawText, status) {
  const candidate = data?.error?.message ?? (typeof data?.error === 'string' ? data.error : null) ?? data?.message ?? data?.detail;
  let message = '';
  if (typeof candidate === 'string' && candidate.trim()) {
    message = candidate.trim();
  } else if (data?.error && typeof data.error === 'object') {
    try {
      message = JSON.stringify(data.error);
    } catch {
      // ignore
    }
  }
  if (message) {
    // OpenRouter (et d'autres agrégateurs) glissent le détail amont dans error.metadata.
    const meta = data?.error?.metadata;
    if (isPlainObject(meta)) {
      const parts = [];
      if (typeof meta.provider_name === 'string' && meta.provider_name.trim()) {
        parts.push(`fournisseur ${snippet(meta.provider_name, 60)}`);
      }
      const raw = meta.raw ?? meta.raw_error ?? meta.upstream_error ?? meta.details;
      if (typeof raw === 'string' && raw.trim()) parts.push(snippet(raw, 200));
      else if (isPlainObject(raw)) {
        try {
          parts.push(snippet(JSON.stringify(raw), 200));
        } catch {
          // ignore
        }
      }
      if (parts.length > 0) message = `${message} (${parts.join(' : ')})`;
    }
    return message.slice(0, 600);
  }
  const text = typeof rawText === 'string' ? rawText.trim() : '';
  return text ? text.slice(0, 500) : `Erreur HTTP ${status}.`;
}

/** Un 400/422 est en général une requête invalide de notre côté ; on ne bascule que si c'est lié au modèle, au contexte ou au format. */
export function shouldTryNextProvider(status, bodyText = '') {
  if (status === 400 || status === 422) {
    return /context|token|too long|maximum|response_format|json|schema|model|unsupported|not supported|payload|limit/i.test(bodyText);
  }
  return true;
}

function normalizeUsage(usage) {
  if (!isPlainObject(usage)) return null;
  const pick = (key) => (typeof usage[key] === 'number' && Number.isFinite(usage[key]) ? usage[key] : null);
  return {
    promptTokens: pick('prompt_tokens'),
    completionTokens: pick('completion_tokens'),
    totalTokens: pick('total_tokens'),
  };
}

function buildHeaders(provider) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
  if (provider.id === 'openrouter') {
    headers['HTTP-Referer'] = env('OPENROUTER_SITE_URL', 'http://localhost:5173');
    headers['X-Title'] = env('OPENROUTER_SITE_TITLE', 'StudyAI');
  } else if (provider.id === 'github') {
    headers.Accept = 'application/vnd.github+json';
  }
  return headers;
}

/** Chaîne de modèles d'un provider : modèle choisi puis modèles de secours (dédoublonnés). */
function buildModelChain(provider, useVisionModel) {
  if (useVisionModel) return provider.visionModel ? [provider.visionModel] : [];
  const chain = [provider.model, ...(Array.isArray(provider.fallbackModels) ? provider.fallbackModels : [])];
  const result = [];
  for (const item of chain) {
    const model = typeof item === 'string' ? item.trim() : '';
    if (model && !result.includes(model)) result.push(model);
  }
  return result;
}

function summarizeNoProviderReason(attempts) {
  if (attempts.length === 0) return "Aucun provider IA n'est activé. Activez-en un dans Paramètres.";
  const details = attempts.map((attempt) => `${attempt.providerLabel} : ${attempt.message}`).join(' ');
  if (attempts.every((attempt) => attempt.code === 'MISSING_API_KEY')) {
    return `Aucune clé API IA disponible : ${details} Renseignez les clés des providers intégrés dans .env (puis redémarrez le serveur) ou des providers ajoutés dans Paramètres IA.`;
  }
  const hints = {
    MISSING_API_KEY: '',
    NOT_CONFIGURED: `${attempts[attempts.length - 1].providerLabel} : configuration incomplète.`,
    VISION_UNSUPPORTED: `${attempts[attempts.length - 1].providerLabel} : aucun modèle vision configuré.`,
    CONTEXT_TOO_LARGE: `${attempts[attempts.length - 1].providerLabel} : contenu trop volumineux pour sa limite d'entrée.`,
  };
  const last = attempts[attempts.length - 1];
  const summary = hints[last.code] || details;
  return `Aucun provider IA disponible. ${summary} Vérifiez .env (clés API) et la page Paramètres.`;
}

/**
 * Envoie une conversation à l'API OpenAI-compatible du premier provider disponible.
 * Bascule automatiquement vers le suivant en cas de 429, 402, 5xx, timeout, erreur réseau,
 * clé absente, modèle vision manquant ou contexte trop grand.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{
 *   messages: Array<{role: string, content: string | Array<object>}>,
 *   temperature?: number,
 *   maxTokens?: number,
 *   requiresVision?: boolean,
 *   onlyProviders?: string[],
 *   ignoreEnabled?: boolean,
 *   responseFormat?: object
 * }} request
 * @param {{ config?: object }} [options]
 */
export async function chatCompletion(db, request = {}, options = {}) {
  if (!isPlainObject(request)) throw HttpError.badRequest('Requête IA invalide.');
  const config = options.config ?? getAiConfig(db);
  const messages = normalizeMessages(request.messages);

  let temperature = config.temperature;
  if (request.temperature !== undefined) {
    if (typeof request.temperature !== 'number' || !Number.isFinite(request.temperature) || request.temperature < 0 || request.temperature > 2) {
      throw HttpError.badRequest('La température doit être un nombre entre 0 et 2.');
    }
    temperature = request.temperature;
  }
  let maxTokens;
  if (request.maxTokens !== undefined) {
    if (!Number.isInteger(request.maxTokens) || request.maxTokens < 1 || request.maxTokens > 32768) {
      throw HttpError.badRequest('maxTokens doit être un entier entre 1 et 32768.');
    }
    maxTokens = request.maxTokens;
  }

  const requiresVision = request.requiresVision === true || (request.requiresVision === undefined && messagesContainImage(messages));
  if (request.responseFormat !== undefined && !isPlainObject(request.responseFormat)) {
    throw HttpError.badRequest('Le champ « responseFormat » doit être un objet.');
  }
  const onlyProviders = request.onlyProviders ?? null;
  if (onlyProviders !== null) {
    if (
      !Array.isArray(onlyProviders) ||
      onlyProviders.length === 0 ||
      onlyProviders.some((id) => typeof id !== 'string' || !Object.hasOwn(config.providers, id))
    ) {
      throw HttpError.badRequest('Liste de providers IA invalide.');
    }
  }

  const candidates = config.providerOrder
    .map((id) => config.providers[id])
    .filter((provider) => (onlyProviders === null ? true : onlyProviders.includes(provider.id)))
    .filter((provider) => (request.ignoreEnabled === true ? true : provider.enabled));

  if (candidates.length === 0) {
    if (onlyProviders !== null) {
      throw new AiRouterError(503, 'AI_NOT_CONFIGURED', "Ce provider IA n'est pas activé.", []);
    }
    throw new AiRouterError(503, 'AI_NOT_CONFIGURED', "Aucun provider IA n'est activé. Activez-en un dans Paramètres.", []);
  }

  const attempts = [];
  const startedAt = Date.now();
  const record = (attempt) => {
    attempts.push(attempt);
    if (!attempt.ok) logFailedAttempt(attempt);
  };

  for (const provider of candidates) {
    const attemptBase = { provider: provider.id, providerLabel: provider.label };

    const models = buildModelChain(provider, requiresVision);
    const primaryModel = models[0] ?? null;

    if (requiresVision && models.length === 0) {
      record({
        ...attemptBase,
        model: null,
        ok: false,
        skipped: true,
        code: 'VISION_UNSUPPORTED',
        message: "Aucun modèle vision n'est configuré pour ce provider.",
      });
      continue;
    }
    if (!provider.baseUrl || models.length === 0) {
      record({ ...attemptBase, model: primaryModel, ok: false, skipped: true, code: 'NOT_CONFIGURED', message: 'Configuration incomplète.' });
      continue;
    }
    if (provider.requiresKey && !provider.apiKey) {
      record({
        ...attemptBase,
        model: primaryModel,
        ok: false,
        skipped: true,
        code: 'MISSING_API_KEY',
        message: provider.custom
          ? 'Clé API absente : ajoutez-la dans Paramètres IA.'
          : `Clé API absente (${provider.keyEnv}).`,
      });
      continue;
    }

    const fitted = fitMessagesToBudget(messages, provider.maxInputTokens);
    if (!fitted) {
      record({
        ...attemptBase,
        model: primaryModel,
        ok: false,
        skipped: true,
        code: 'CONTEXT_TOO_LARGE',
        message: "Contenu trop volumineux pour la limite d'entrée de ce provider.",
      });
      continue;
    }

    // Budget total du provider : le modèle principal et ses modèles de secours se partagent le même délai.
    const deadline = Date.now() + config.timeoutMs;
    let winning = null;

    for (const model of models) {
      let attemptMaxTokens = maxTokens;
      let modelFailure = null;

      // Une seule relance du même modèle, avec un plafond de tokens de sortie doublé, si le modèle
      // a épuisé sa limite avant d'écrire le moindre texte (modèles à raisonnement).
      for (let pass = 0; pass < 3 && !modelFailure && !winning; pass += 1) {
        const remaining = deadline - Date.now();
        if (remaining < 100) {
          modelFailure = {
            ...attemptBase,
            model,
            ok: false,
            status: null,
            code: 'TIMEOUT',
            retryable: true,
            message: `Délai dépassé (${config.timeoutMs} ms).`,
            durationMs: 0,
          };
          break;
        }

        const payload = { model, messages: fitted, temperature, stream: false };
        if (attemptMaxTokens !== undefined) payload.max_tokens = attemptMaxTokens;
        if (request.responseFormat && provider.supportsJsonSchema) payload.response_format = request.responseFormat;

        const { response, rawText, timedOut, error, durationMs } = await postCompletion(provider, payload, remaining);

        if (!response) {
          if (timedOut) {
            modelFailure = {
              ...attemptBase,
              model,
              ok: false,
              status: null,
              code: 'TIMEOUT',
              retryable: true,
              message: `Délai dépassé (${config.timeoutMs} ms).`,
              durationMs,
            };
          } else {
            const cause = error?.cause?.code ? ` (${error.cause.code})` : '';
            modelFailure = {
              ...attemptBase,
              model,
              ok: false,
              status: null,
              code: 'NETWORK_ERROR',
              retryable: true,
              message: `Erreur réseau : ${error?.message ?? 'inconnue'}${cause}`.slice(0, 400),
              durationMs,
            };
          }
          break;
        }

        let data = null;
        try {
          data = rawText ? JSON.parse(rawText) : null;
        } catch {
          data = null;
        }
        const contentType = responseContentType(response);

        if (!response.ok) {
          const message = extractErrorMessage(data, rawText, response.status);
          const retryable = shouldTryNextProvider(response.status, rawText);
          const failed = {
            ...attemptBase,
            model,
            ok: false,
            status: response.status,
            code: `HTTP_${response.status}`,
            retryable,
            message,
            durationMs,
          };
          if (!retryable) {
            record(failed);
            throw new AiRouterError(502, 'AI_PROVIDER_ERROR', `${provider.label} a refusé la requête : ${message}`, attempts);
          }
          modelFailure = failed;
          break;
        }

        // Corps 200 vide ou non JSON (page HTML d'un proxy, réponse tronquée, flux inattendu…).
        if (!isPlainObject(data)) {
          const emptyBody = !rawText || rawText.trim() === '';
          const detail = emptyBody
            ? `corps vide${contentType ? `, content-type ${contentType}` : ''}`
            : `corps non JSON${contentType ? ` (${contentType})` : ''} : « ${snippet(rawText)} »`;
          modelFailure = {
            ...attemptBase,
            model,
            ok: false,
            status: response.status,
            code: 'INVALID_RESPONSE',
            retryable: true,
            message: `Réponse illisible du provider (HTTP ${response.status}, ${detail}).`,
            durationMs,
          };
          break;
        }

        // Certains agrégateurs (dont OpenRouter) renvoient parfois une erreur dans un corps 200.
        if (data.error) {
          modelFailure = {
            ...attemptBase,
            model,
            ok: false,
            status: response.status,
            code: 'PROVIDER_ERROR',
            retryable: true,
            message: extractErrorMessage(data, rawText, response.status),
            durationMs,
          };
          break;
        }

        const parsed = extractMessage(data);
        if (!parsed.found) {
          const keys = Object.keys(data).slice(0, 8).join(', ') || 'aucune';
          modelFailure = {
            ...attemptBase,
            model,
            ok: false,
            status: response.status,
            code: 'INVALID_RESPONSE',
            retryable: true,
            message: `Réponse du provider sans message assistant exploitable (HTTP ${response.status}, clés : ${keys}).`,
            durationMs,
          };
          break;
        }

        if (!parsed.content.trim()) {
          const canRetryWithMoreTokens =
            parsed.finishReason === 'length' && attemptMaxTokens !== undefined && attemptMaxTokens < 8192;
          if (canRetryWithMoreTokens) {
            attemptMaxTokens = Math.min(8192, attemptMaxTokens * 2);
            continue;
          }
          modelFailure = {
            ...attemptBase,
            model,
            ok: false,
            status: response.status,
            code: 'EMPTY_RESPONSE',
            retryable: true,
            finishReason: parsed.finishReason,
            hasReasoning: parsed.reasoning.length > 0,
            message: describeEmptyResponse({
              finishReason: parsed.finishReason,
              reasoning: parsed.reasoning,
              refusal: parsed.refusal,
              maxTokens: attemptMaxTokens,
            }),
            durationMs,
          };
          break;
        }

        winning = {
          ...attemptBase,
          model,
          status: response.status,
          durationMs,
          content: parsed.content,
          usage: normalizeUsage(data?.usage),
          finishReason: parsed.finishReason,
        };
      }

      if (winning) break;
      if (modelFailure) {
        record(modelFailure);
        // Timeout ou erreur réseau : inutile d'insister sur un autre modèle du même provider.
        if (modelFailure.code === 'TIMEOUT' || modelFailure.code === 'NETWORK_ERROR') break;
      }
    }

    if (winning) {
      const { content, usage, finishReason, ...attempt } = winning;
      record({ ...attempt, ok: true });
      return {
        content,
        provider: provider.id,
        providerLabel: provider.label,
        model: winning.model,
        usage,
        finishReason,
        attempts,
        usedFallback: attempts.slice(0, -1).some((item) => !item.ok),
        durationMs: Date.now() - startedAt,
      };
    }
  }

  const anyRequestSent = attempts.some((attempt) => !attempt.skipped);
  const last = attempts[attempts.length - 1];
  if (!anyRequestSent) {
    throw new AiRouterError(503, 'AI_NOT_CONFIGURED', summarizeNoProviderReason(attempts), attempts);
  }
  const trimDot = (text) => String(text ?? '').replace(/[.\s]+$/, '');
  const summary = attempts
    .filter((attempt) => !attempt.skipped)
    .map((attempt) => `${attempt.providerLabel}${attempt.model ? ` (${attempt.model})` : ''} : ${trimDot(snippet(attempt.message, 200))}`)
    .join(' ; ');
  throw new AiRouterError(
    502,
    'AI_PROVIDERS_FAILED',
    `Tous les providers IA ont échoué (${attempts.length} tentative(s)). Dernière erreur : ${trimDot(last?.message ?? 'inconnue')}.${
      summary ? ` Détail par provider : ${summary}.` : ''
    }`,
    attempts,
  );
}

/**
 * Teste un provider précis, même s'il est désactivé, sans bascule.
 * Renvoie toujours un résultat structuré (ok vrai/faux) pour l'affichage dans Paramètres.
 */
export async function testProviderConnection(db, providerId) {
  const config = getAiConfig(db);
  if (typeof providerId !== 'string' || !Object.hasOwn(config.providers, providerId)) {
    throw HttpError.badRequest(`Provider inconnu. Valeurs acceptées : ${config.providerOrder.join(', ')}.`);
  }
  const provider = config.providers[providerId];
  const startedAt = Date.now();

  try {
    const result = await chatCompletion(
      db,
      {
        messages: [
          { role: 'system', content: 'Tu es un test de connexion. Réponds uniquement par le mot OK.' },
          { role: 'user', content: 'Réponds uniquement par OK.' },
        ],
        maxTokens: 128,
        temperature: 0,
        onlyProviders: [providerId],
        ignoreEnabled: true,
      },
      { config },
    );
    return {
      ok: true,
      provider: providerId,
      providerLabel: provider.label,
      model: result.model,
      latencyMs: Date.now() - startedAt,
      reply: result.content.trim().slice(0, 120),
      attempts: result.attempts,
    };
  } catch (error) {
    return {
      ok: false,
      provider: providerId,
      providerLabel: provider.label,
      model: provider.model || null,
      latencyMs: Date.now() - startedAt,
      error: {
        code: error.code ?? 'AI_TEST_FAILED',
        message: error.message ?? 'Erreur inconnue.',
      },
      attempts: Array.isArray(error.attempts) ? error.attempts : [],
    };
  }
}

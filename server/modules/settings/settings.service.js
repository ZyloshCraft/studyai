import { HttpError } from '../../lib/http-error.js';
import {
  cleanLabel,
  rejectUnknownKeys,
  requireAtLeastOneField,
  requireObjectBody,
} from '../../lib/validators.js';
import {
  CUSTOM_PROVIDER_ID_RE,
  DEFAULT_MAX_INPUT_TOKENS,
  MAX_API_KEY_LENGTH,
  MAX_CUSTOM_PROVIDERS,
  MAX_FALLBACK_MODELS,
  MAX_MAX_INPUT_TOKENS,
  MIN_MAX_INPUT_TOKENS,
  generateCustomProviderId,
  getAiConfig,
  getEditableAiSettings,
  getPublicAiConfig,
  isLocalBaseUrl,
  normalizeBaseUrl,
  saveEditableAiSettings,
} from '../ai/config.js';
import { testProviderConnection } from '../ai/router.js';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cleanOptionalModel(raw, field) {
  if (typeof raw !== 'string') {
    throw HttpError.badRequest(`${field} doit être un texte.`);
  }
  const value = raw.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (value.length > 200) {
    throw HttpError.badRequest(`${field} ne doit pas dépasser 200 caractères.`);
  }
  return value;
}

function requireBoolean(raw, field) {
  if (typeof raw !== 'boolean') {
    throw HttpError.badRequest(`Le champ « ${field} » doit être un booléen.`);
  }
  return raw;
}

function parseFallbackModels(raw) {
  if (!Array.isArray(raw)) {
    throw HttpError.badRequest('Le champ « fallbackModels » doit être une liste de noms de modèles.');
  }
  if (raw.length > MAX_FALLBACK_MODELS) {
    throw HttpError.badRequest(`Le champ « fallbackModels » accepte au maximum ${MAX_FALLBACK_MODELS} modèles.`);
  }
  const result = [];
  for (const item of raw) {
    if (typeof item !== 'string') {
      throw HttpError.badRequest('Chaque modèle de secours doit être un texte.');
    }
    const model = cleanLabel(item, { field: 'Un modèle de secours', max: 200 });
    if (!result.includes(model)) result.push(model);
  }
  return result;
}

function parseMaxInputTokens(raw) {
  if (!Number.isInteger(raw) || raw < MIN_MAX_INPUT_TOKENS || raw > MAX_MAX_INPUT_TOKENS) {
    throw HttpError.badRequest(
      `Le contexte maximal doit être un entier entre ${MIN_MAX_INPUT_TOKENS.toLocaleString('fr-FR')} et ${MAX_MAX_INPUT_TOKENS.toLocaleString('fr-FR')} tokens.`,
    );
  }
  return raw;
}

/** Valide une clé API (texte visible ASCII sans espace) ; renvoie '' pour une chaîne vide. */
function parseApiKeyRaw(raw) {
  if (typeof raw !== 'string') {
    throw HttpError.badRequest('La clé API doit être un texte.');
  }
  const value = raw.trim();
  if (!value) return '';
  if (value.length > MAX_API_KEY_LENGTH) {
    throw HttpError.badRequest(`La clé API ne doit pas dépasser ${MAX_API_KEY_LENGTH} caractères.`);
  }
  if (!/^[\x21-\x7e]+$/.test(value)) {
    throw HttpError.badRequest('La clé API ne doit contenir que des caractères visibles, sans espace.');
  }
  return value;
}

function saveAndReturn(db, next) {
  saveEditableAiSettings(db, next);
  return getPublicAiConfig(db);
}

/** Configuration IA publique : ordre, température, modèles, état des clés (jamais les clés). */
export function getAiSettings(db) {
  return getPublicAiConfig(db);
}

/**
 * Met à jour partiellement la configuration IA (ordre, activation, modèles, température).
 * Les clés et URL de base des providers intégrés restent dans .env et ne sont pas modifiables ici.
 * Les providers personnalisés se gèrent via addCustomAiProvider / updateCustomAiProvider / removeCustomAiProvider.
 */
export function updateAiSettings(db, rawBody) {
  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['providerOrder', 'providers', 'temperature']);
  requireAtLeastOneField(body, ['providerOrder', 'providers', 'temperature']);

  const next = structuredClone(getEditableAiSettings(db));
  const currentIds = next.providerOrder;
  const knownIds = new Set(currentIds);

  if (body.providerOrder !== undefined) {
    if (!Array.isArray(body.providerOrder)) {
      throw HttpError.badRequest("Le champ « providerOrder » doit être une liste de providers.");
    }
    if (body.providerOrder.length !== currentIds.length) {
      throw HttpError.badRequest(
        `Le champ « providerOrder » doit contenir exactement les ${currentIds.length} providers : ${currentIds.join(', ')}.`,
      );
    }
    const seen = new Set();
    for (const id of body.providerOrder) {
      if (typeof id !== 'string' || !knownIds.has(id)) {
        throw HttpError.badRequest(`Provider inconnu dans « providerOrder » : « ${String(id)} ».`);
      }
      if (seen.has(id)) {
        throw HttpError.badRequest(`Le provider « ${id} » apparaît plusieurs fois dans « providerOrder ».`);
      }
      seen.add(id);
    }
    next.providerOrder = [...body.providerOrder];
  }

  if (body.providers !== undefined) {
    if (!isPlainObject(body.providers)) {
      throw HttpError.badRequest("Le champ « providers » doit être un objet.");
    }
    const entries = Object.entries(body.providers);
    if (entries.length === 0) {
      throw HttpError.badRequest("Le champ « providers » ne peut pas être vide.");
    }
    for (const [id, patch] of entries) {
      if (!knownIds.has(id)) {
        throw HttpError.badRequest(`Provider inconnu : « ${id} ».`);
      }
      if (!isPlainObject(patch)) {
        throw HttpError.badRequest(`La configuration de « ${id} » doit être un objet.`);
      }
      rejectUnknownKeys(patch, ['enabled', 'model', 'visionModel']);
      requireAtLeastOneField(patch, ['enabled', 'model', 'visionModel']);

      const target = next.providers[id];
      if (!target) {
        throw HttpError.badRequest(`Provider inconnu : « ${id} ».`);
      }
      const displayLabel = target.custom ? target.label : id;
      if (patch.enabled !== undefined) {
        target.enabled = requireBoolean(patch.enabled, 'enabled');
      }
      if (patch.model !== undefined) {
        target.model = cleanLabel(patch.model, { field: `Le modèle de ${displayLabel}`, max: 200 });
      }
      if (patch.visionModel !== undefined) {
        target.visionModel = cleanOptionalModel(patch.visionModel, `Le modèle vision de ${displayLabel}`);
      }
    }
  }

  if (body.temperature !== undefined) {
    if (typeof body.temperature !== 'number' || !Number.isFinite(body.temperature) || body.temperature < 0 || body.temperature > 2) {
      throw HttpError.badRequest('La température doit être un nombre entre 0 et 2.');
    }
    next.temperature = body.temperature;
  }

  saveEditableAiSettings(db, next);
  return getPublicAiConfig(db);
}

const CUSTOM_PROVIDER_FIELDS = [
  'label',
  'baseUrl',
  'model',
  'visionModel',
  'apiKey',
  'requiresKey',
  'fallbackModels',
  'maxInputTokens',
  'supportsJsonSchema',
  'enabled',
];

/**
 * Ajoute un provider personnalisé (API compatible OpenAI : Google Gemini, DeepSeek, Ollama, LM Studio…).
 * La clé API est conservée côté serveur dans SQLite et n'est jamais renvoyée par l'API.
 */
export function addCustomAiProvider(db, rawBody) {
  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, CUSTOM_PROVIDER_FIELDS);

  const next = structuredClone(getEditableAiSettings(db));
  const customCount = Object.values(next.providers).filter((provider) => provider?.custom === true).length;
  if (customCount >= MAX_CUSTOM_PROVIDERS) {
    throw HttpError.conflict(
      'PROVIDER_LIMIT',
      `Limite de ${MAX_CUSTOM_PROVIDERS} providers personnalisés atteinte. Supprimez-en un avant d'en ajouter un autre.`,
    );
  }

  const label = cleanLabel(body.label, { field: 'Le nom du provider', max: 60 });
  const baseUrl = normalizeBaseUrl(body.baseUrl);
  const model = cleanLabel(body.model, { field: 'Le modèle principal', max: 200 });
  const visionModel = body.visionModel === undefined ? '' : cleanOptionalModel(body.visionModel, 'Le modèle vision');
  const apiKey = body.apiKey === undefined ? '' : parseApiKeyRaw(body.apiKey);
  const requiresKey = body.requiresKey === undefined
    ? !isLocalBaseUrl(baseUrl)
    : requireBoolean(body.requiresKey, 'requiresKey');
  const fallbackModels = body.fallbackModels === undefined ? [] : parseFallbackModels(body.fallbackModels);
  const maxInputTokens = body.maxInputTokens === undefined
    ? DEFAULT_MAX_INPUT_TOKENS
    : parseMaxInputTokens(body.maxInputTokens);
  const supportsJsonSchema = body.supportsJsonSchema === undefined
    ? false
    : requireBoolean(body.supportsJsonSchema, 'supportsJsonSchema');
  const enabled = body.enabled === undefined ? true : requireBoolean(body.enabled, 'enabled');

  const id = generateCustomProviderId(label, next.providerOrder);
  next.providers[id] = {
    custom: true,
    label,
    baseUrl,
    apiKey,
    requiresKey,
    enabled,
    model,
    visionModel,
    fallbackModels,
    maxInputTokens,
    supportsJsonSchema,
  };
  next.providerOrder = [...next.providerOrder, id];
  return saveAndReturn(db, next);
}

/**
 * Modifie un provider personnalisé existant.
 * `apiKey` non vide remplace la clé ; `apiKey: ''` ou absent conserve la clé actuelle ;
 * `clearApiKey: true` efface la clé enregistrée.
 */
export function updateCustomAiProvider(db, rawId, rawBody) {
  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, [...CUSTOM_PROVIDER_FIELDS, 'clearApiKey']);
  requireAtLeastOneField(body, [...CUSTOM_PROVIDER_FIELDS, 'clearApiKey']);

  const next = structuredClone(getEditableAiSettings(db));
  const id = typeof rawId === 'string' ? rawId.trim().toLowerCase() : '';
  if (Object.hasOwn(getAiConfig(db).providers, id) && next.providers[id] && !next.providers[id].custom) {
    throw HttpError.badRequest(
      `Le provider intégré « ${id} » se règle via la mise à jour des paramètres IA (activation, modèle, modèle vision).`,
    );
  }
  const target = next.providers[id];
  if (!CUSTOM_PROVIDER_ID_RE.test(id) || !target || target.custom !== true) {
    throw HttpError.notFound('Provider personnalisé introuvable.');
  }

  if (body.label !== undefined) {
    target.label = cleanLabel(body.label, { field: 'Le nom du provider', max: 60 });
  }
  if (body.baseUrl !== undefined) {
    target.baseUrl = normalizeBaseUrl(body.baseUrl);
  }
  if (body.model !== undefined) {
    target.model = cleanLabel(body.model, { field: 'Le modèle principal', max: 200 });
  }
  if (body.visionModel !== undefined) {
    target.visionModel = cleanOptionalModel(body.visionModel, 'Le modèle vision');
  }
  if (body.requiresKey !== undefined) {
    target.requiresKey = requireBoolean(body.requiresKey, 'requiresKey');
  }
  if (body.fallbackModels !== undefined) {
    target.fallbackModels = parseFallbackModels(body.fallbackModels);
  }
  if (body.maxInputTokens !== undefined) {
    target.maxInputTokens = parseMaxInputTokens(body.maxInputTokens);
  }
  if (body.supportsJsonSchema !== undefined) {
    target.supportsJsonSchema = requireBoolean(body.supportsJsonSchema, 'supportsJsonSchema');
  }
  if (body.enabled !== undefined) {
    target.enabled = requireBoolean(body.enabled, 'enabled');
  }

  const newApiKey = body.apiKey === undefined ? '' : parseApiKeyRaw(body.apiKey);
  if (body.clearApiKey !== undefined) {
    const clear = requireBoolean(body.clearApiKey, 'clearApiKey');
    if (clear && newApiKey) {
      throw HttpError.badRequest("Impossible d'effacer et de remplacer la clé API en même temps.");
    }
    if (clear) target.apiKey = '';
    else if (newApiKey) target.apiKey = newApiKey;
  } else if (newApiKey) {
    target.apiKey = newApiKey;
  }

  return saveAndReturn(db, next);
}

/** Supprime un provider personnalisé et sa clé enregistrée. */
export function removeCustomAiProvider(db, rawId) {
  const next = structuredClone(getEditableAiSettings(db));
  const id = typeof rawId === 'string' ? rawId.trim().toLowerCase() : '';
  if (Object.hasOwn(getAiConfig(db).providers, id) && next.providers[id] && !next.providers[id].custom) {
    throw HttpError.badRequest(`Le provider intégré « ${id} » ne peut pas être supprimé.`);
  }
  if (!Object.hasOwn(next.providers, id) || next.providers[id]?.custom !== true) {
    throw HttpError.notFound('Provider personnalisé introuvable.');
  }
  delete next.providers[id];
  next.providerOrder = next.providerOrder.filter((item) => item !== id);
  return saveAndReturn(db, next);
}

/** Teste la connexion à un provider précis (intégré ou ajouté, même désactivé) et renvoie un résultat détaillé. */
export async function testAiProvider(db, rawBody) {
  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['providerId']);
  const config = getAiConfig(db);
  if (typeof body.providerId !== 'string' || !Object.hasOwn(config.providers, body.providerId)) {
    throw HttpError.badRequest(
      `Le champ « providerId » doit valoir un provider configuré : ${config.providerOrder.join(', ')}.`,
    );
  }
  return testProviderConnection(db, body.providerId);
}

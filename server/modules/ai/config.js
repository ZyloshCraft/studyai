import { env, envBool, envNumber } from '../../config.js';
import { HttpError } from '../../lib/http-error.js';

export const PROVIDER_IDS = ['openrouter', 'mistral', 'github', 'ollama'];

export const CUSTOM_PROVIDER_ID_RE = /^[a-z][a-z0-9-]{1,39}$/;
export const MAX_CUSTOM_PROVIDERS = 20;
export const MAX_FALLBACK_MODELS = 10;
export const MIN_MAX_INPUT_TOKENS = 1024;
export const MAX_MAX_INPUT_TOKENS = 2_000_000;
export const DEFAULT_MAX_INPUT_TOKENS = 28000;
export const MAX_API_KEY_LENGTH = 500;

const API_KEY_RE = /^[\x21-\x7e]+$/;

/**
 * Définition statique des providers intégrés.
 * Leurs clés API et URL de base viennent toujours de .env (jamais de la base).
 */
const PROVIDER_DEFS = {
  openrouter: {
    label: 'OpenRouter',
    envPrefix: 'OPENROUTER',
    keyEnv: 'OPENROUTER_API_KEY',
    requiresKey: true,
    defaultEnabled: true,
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemma-4-26b-a4b-it:free',
    // Modèles gratuits essayés dans l'ordre par OpenRouter quand un endpoint est saturé (429, 5xx, vide…).
    // Surchargeable via OPENROUTER_FALLBACK_MODELS (séparés par des virgules, « none » pour désactiver).
    defaultFallbackModels: [
      'z-ai/glm-5.3:free',
      'google/gemma-4-31b-it:free',
      'particle-ai/particle-1:free',
      'recursive/flint-v1.1:free',
      'prime-intellect/intellect-4:free',
      'liquid/lfm-3-1.7b:free',
      'nvidia/nemotron-3.5-lightning:free',
    ],
    defaultVisionModel: 'nvidia/nemotron-3.5-super-vl:free',
    defaultMaxInputTokens: 28000,
  },
  mistral: {
    label: 'Mistral',
    envPrefix: 'MISTRAL',
    keyEnv: 'MISTRAL_API_KEY',
    requiresKey: true,
    defaultEnabled: true,
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest',
    defaultVisionModel: 'pixtral-large-2411',
    defaultMaxInputTokens: 28000,
  },
  github: {
    label: 'GitHub Models',
    envPrefix: 'GITHUB',
    keyEnv: 'GITHUB_TOKEN',
    requiresKey: true,
    // GitHub Models a été retiré le 30 juillet 2026 : désactivé par défaut.
    defaultEnabled: false,
    defaultBaseUrl: 'https://models.github.ai/inference',
    defaultModel: 'gpt-4.1-mini',
    defaultVisionModel: 'gpt-4.1-mini',
    // Troncature prudente : GitHub Models limite le contexte d'entrée.
    defaultMaxInputTokens: 6500,
  },
  ollama: {
    label: 'Ollama (local)',
    envPrefix: 'OLLAMA',
    keyEnv: null,
    requiresKey: false,
    defaultEnabled: false,
    defaultBaseUrl: 'http://localhost:11434/v1',
    defaultModel: 'llama3.1:8b',
    defaultVisionModel: 'llava:7b',
    defaultMaxInputTokens: 28000,
    // Sortie structurée contrainte par le serveur Ollama (response_format json_schema).
    supportsJsonSchema: true,
  },
};

/** Définition statique d'un provider intégré (ou undefined pour un provider ajouté). */
export function getProviderDef(id) {
  return PROVIDER_DEFS[id];
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Liste de modèles séparés par des virgules ; « none » ou vide => aucun. */
export function parseModelList(raw, fallback = []) {
  if (typeof raw !== 'string') return [...fallback];
  const value = raw.trim();
  if (value === 'none') return [];
  if (value === '') return [];
  return [...new Set(value.split(',').map((item) => item.trim()).filter(Boolean))];
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cleanStoredText(value, max) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/**
 * Vrai si l'URL pointe vers la machine locale ou le réseau privé.
 * Sert uniquement d'indication (badge « local », valeur par défaut de requiresKey).
 */
export function isLocalBaseUrl(baseUrl) {
  try {
    const host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!host) return false;
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
    if (host === 'host.docker.internal' || host === '0.0.0.0' || host === '::1') return true;
    if (host === '127.0.0.1' || host.startsWith('127.')) return true;
    if (/^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
    if (/^(fc|fd)[0-9a-f]{2}:/.test(host) || host.startsWith('fe80:')) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * Valide et normalise l'URL de base d'une API compatible OpenAI :
 * http(s) uniquement, sans identifiants ni requête, sans slash final ni suffixe /chat/completions.
 */
export function normalizeBaseUrl(raw) {
  if (typeof raw !== 'string') {
    throw HttpError.badRequest("L'URL de base de l'API doit être un texte.");
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw HttpError.badRequest("L'URL de base de l'API est obligatoire.");
  }
  if (trimmed.length > 500) {
    throw HttpError.badRequest("L'URL de base de l'API ne doit pas dépasser 500 caractères.");
  }
  if (/[\u0000-\u001f\u007f\s]/.test(trimmed)) {
    throw HttpError.badRequest("L'URL de base de l'API ne doit contenir aucun espace ni caractère de contrôle.");
  }
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    throw HttpError.badRequest(
      "URL de base invalide : indiquez une adresse http:// ou https:// complète (ex. https://api.exemple.com/v1).",
    );
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw HttpError.badRequest("L'URL de base doit commencer par http:// ou https://.");
  }
  if (!url.hostname) {
    throw HttpError.badRequest("L'URL de base doit contenir un nom d'hôte.");
  }
  if (url.username || url.password) {
    throw HttpError.badRequest("L'URL de base ne doit pas contenir d'identifiants (utilisateur:mot de passe).");
  }
  if (url.search || url.hash) {
    throw HttpError.badRequest("L'URL de base ne doit contenir ni paramètre de requête (?) ni fragment (#).");
  }
  let pathname = url.pathname.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(pathname)) {
    pathname = pathname.replace(/\/chat\/completions$/i, '').replace(/\/+$/, '');
  }
  return `${url.origin}${pathname}`;
}

/** Nettoie une clé API (visible ASCII sans espace) ; renvoie '' si vide ou invalide. */
function sanitizeStoredApiKey(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_API_KEY_LENGTH || !API_KEY_RE.test(trimmed)) return '';
  return trimmed;
}

/**
 * Relit un provider personnalisé depuis SQLite de façon défensive.
 * Toute entrée corrompue est ignorée (jamais d'exception au démarrage).
 */
function normalizeStoredCustomProvider(id, raw) {
  if (!isPlainObject(raw) || raw.custom !== true) return null;
  if (!CUSTOM_PROVIDER_ID_RE.test(id) || Object.hasOwn(PROVIDER_DEFS, id)) return null;
  let baseUrl;
  try {
    baseUrl = normalizeBaseUrl(raw.baseUrl);
  } catch {
    return null;
  }
  const label = cleanStoredText(raw.label, 60);
  const model = cleanStoredText(raw.model, 200);
  if (!label || !model) return null;

  const visionModel = typeof raw.visionModel === 'string'
    ? raw.visionModel.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200)
    : '';
  const apiKey = sanitizeStoredApiKey(raw.apiKey);
  const requiresKey = typeof raw.requiresKey === 'boolean' ? raw.requiresKey : !isLocalBaseUrl(baseUrl);
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : true;
  const fallbackModels = Array.isArray(raw.fallbackModels)
    ? [...new Set(
        raw.fallbackModels
          .map((item) => cleanStoredText(item, 200))
          .filter((item) => item && item !== model),
      )].slice(0, MAX_FALLBACK_MODELS)
    : [];
  const maxInputTokens =
    Number.isInteger(raw.maxInputTokens) &&
    raw.maxInputTokens >= MIN_MAX_INPUT_TOKENS &&
    raw.maxInputTokens <= MAX_MAX_INPUT_TOKENS
      ? raw.maxInputTokens
      : DEFAULT_MAX_INPUT_TOKENS;
  const supportsJsonSchema = raw.supportsJsonSchema === true;

  return {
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
}

function normalizeProviderOrder(candidates, validIds = PROVIDER_IDS) {
  const valid = new Set(validIds);
  const requested = Array.isArray(candidates)
    ? candidates
        .map((id) => (typeof id === 'string' ? id.trim().toLowerCase() : ''))
        .filter((id) => valid.has(id))
    : [];
  const order = [...new Set(requested)];
  for (const id of validIds) {
    if (!order.includes(id)) order.push(id);
  }
  return order;
}

/** Identifiant lisible et unique dérivé du nom du provider (ex. « custom-google-gemini »). */
export function generateCustomProviderId(label, existingIds = []) {
  const existing = new Set(existingIds);
  const slug = String(label ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/g, '');
  const base = `custom-${slug || 'provider'}`;
  if (!existing.has(base)) return base;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${base}-${index}`;
    if (!existing.has(candidate)) return candidate;
  }
  throw HttpError.conflict('PROVIDER_ID_UNAVAILABLE', 'Impossible de générer un identifiant unique pour ce provider.');
}

/**
 * Réglages IA par défaut dérivés de .env (sans aucun secret).
 * Utilisé par le seed pour initialiser la table settings.
 */
export function buildDefaultAiSettings() {
  const requested = env('AI_PROVIDER_ORDER', PROVIDER_IDS.join(','))
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .filter((id) => PROVIDER_IDS.includes(id));
  const providerOrder = normalizeProviderOrder(requested);

  const providers = {};
  for (const id of PROVIDER_IDS) {
    const def = PROVIDER_DEFS[id];
    providers[id] = {
      enabled: envBool(`${def.envPrefix}_ENABLED`, def.defaultEnabled),
      model: env(`${def.envPrefix}_MODEL`, def.defaultModel),
      visionModel: env(`${def.envPrefix}_VISION_MODEL`, def.defaultVisionModel),
    };
  }

  return {
    providerOrder,
    providers,
    temperature: clamp(envNumber('AI_TEMPERATURE', 0.3), 0, 2),
  };
}

function readStoredSettings(db) {
  if (!db) return {};
  let row;
  try {
    row = db.prepare("SELECT value FROM settings WHERE key = 'ai'").get();
  } catch (error) {
    console.warn(`[IA] Lecture du réglage 'ai' impossible, valeurs .env utilisées : ${error.message}`);
    return {};
  }
  if (!row) return {};
  try {
    const parsed = JSON.parse(row.value);
    return isPlainObject(parsed) ? parsed : {};
  } catch (error) {
    console.warn(`[IA] Réglage 'ai' illisible, valeurs .env utilisées : ${error.message}`);
    return {};
  }
}

/**
 * Fusionne .env (secrets, URL, limites) et le réglage 'ai' de SQLite
 * (ordre, activation, modèles, température, providers personnalisés) en une configuration exécutable.
 */
export function getAiConfig(db) {
  const stored = readStoredSettings(db);
  const storedProviders = isPlainObject(stored.providers) ? stored.providers : {};

  const customProviders = {};
  for (const [id, raw] of Object.entries(storedProviders)) {
    if (!isPlainObject(raw) || raw.custom !== true) continue;
    const normalized = normalizeStoredCustomProvider(id, raw);
    if (normalized) customProviders[id] = normalized;
  }
  const customIds = Object.keys(customProviders);
  const allIds = [...PROVIDER_IDS, ...customIds];

  const envOrder = env('AI_PROVIDER_ORDER', PROVIDER_IDS.join(',')).split(',');
  const providerOrder = normalizeProviderOrder(
    Array.isArray(stored.providerOrder) ? stored.providerOrder : envOrder,
    allIds,
  );

  const providers = {};
  for (const id of PROVIDER_IDS) {
    const def = PROVIDER_DEFS[id];
    const saved = isPlainObject(storedProviders[id]) ? storedProviders[id] : {};
    const enabled = typeof saved.enabled === 'boolean' ? saved.enabled : envBool(`${def.envPrefix}_ENABLED`, def.defaultEnabled);
    const model =
      typeof saved.model === 'string' && saved.model.trim()
        ? saved.model.trim()
        : env(`${def.envPrefix}_MODEL`, def.defaultModel);
    const fallbackRaw = process.env[`${def.envPrefix}_FALLBACK_MODELS`];
    const fallbackModels =
      fallbackRaw === undefined
        ? [...(def.defaultFallbackModels ?? [])]
        : parseModelList(fallbackRaw).filter((item) => item !== model);
    const visionModel =
      typeof saved.visionModel === 'string'
        ? saved.visionModel.trim()
        : env(`${def.envPrefix}_VISION_MODEL`, def.defaultVisionModel);
    const baseUrl = env(`${def.envPrefix}_BASE_URL`, def.defaultBaseUrl).replace(/\/+$/, '');
    const apiKey = def.keyEnv ? env(def.keyEnv, '') : '';
    const hasKey = !def.requiresKey || apiKey.length > 0;
    const maxInputTokens = Math.max(1024, Math.floor(envNumber(`${def.envPrefix}_MAX_INPUT_TOKENS`, def.defaultMaxInputTokens)));
    const configured = Boolean(baseUrl && model && hasKey);

    providers[id] = {
      id,
      label: def.label,
      custom: false,
      local: isLocalBaseUrl(baseUrl),
      enabled,
      requiresKey: def.requiresKey,
      keyEnv: def.keyEnv,
      hasKey,
      keyStored: Boolean(apiKey),
      apiKey,
      baseUrl,
      model,
      fallbackModels,
      visionModel,
      maxInputTokens,
      supportsJsonSchema: def.supportsJsonSchema === true,
      configured,
      ready: enabled && configured,
    };
  }

  for (const id of customIds) {
    const saved = customProviders[id];
    const hasKey = !saved.requiresKey || saved.apiKey.length > 0;
    const configured = Boolean(saved.baseUrl && saved.model && hasKey);
    providers[id] = {
      id,
      label: saved.label,
      custom: true,
      local: isLocalBaseUrl(saved.baseUrl),
      enabled: saved.enabled,
      requiresKey: saved.requiresKey,
      keyEnv: null,
      hasKey,
      keyStored: saved.apiKey.length > 0,
      apiKey: saved.apiKey,
      baseUrl: saved.baseUrl,
      model: saved.model,
      fallbackModels: saved.fallbackModels,
      visionModel: saved.visionModel,
      maxInputTokens: saved.maxInputTokens,
      supportsJsonSchema: saved.supportsJsonSchema,
      configured,
      ready: saved.enabled && configured,
    };
  }

  const temperature =
    typeof stored.temperature === 'number' && Number.isFinite(stored.temperature) && stored.temperature >= 0 && stored.temperature <= 2
      ? stored.temperature
      : clamp(envNumber('AI_TEMPERATURE', 0.3), 0, 2);
  const timeoutMs = clamp(Math.floor(envNumber('AI_TIMEOUT_MS', 120000)), 100, 300000);
  const jsonRetries = clamp(Math.floor(envNumber('AI_JSON_RETRIES', 2)), 0, 5);

  return { providerOrder, providers, temperature, timeoutMs, jsonRetries };
}

/** Vrai si au moins un provider prêt (activé et configuré) dispose d'un modèle vision. */
export function hasVisionProvider(db) {
  try {
    const config = getAiConfig(db);
    return config.providerOrder
      .map((id) => config.providers[id])
      .some(
        (provider) =>
          provider &&
          provider.ready === true &&
          typeof provider.visionModel === 'string' &&
          provider.visionModel.trim().length > 0,
      );
  } catch {
    return false;
  }
}

/** Libellé lisible d'un provider (intégré ou ajouté), pour l'historique des générations. */
export function getProviderLabel(db, providerId) {
  if (typeof providerId !== 'string' || !providerId) return null;
  if (Object.hasOwn(PROVIDER_DEFS, providerId)) return PROVIDER_DEFS[providerId].label;
  try {
    const config = getAiConfig(db);
    return config.providers[providerId]?.label ?? providerId;
  } catch {
    return providerId;
  }
}

/**
 * Version éditable côté serveur (peut contenir les clés des providers ajoutés :
 * ne jamais renvoyer telle quelle ; `getPublicAiConfig` retire tous les secrets).
 */
export function getEditableAiSettings(db) {
  const config = getAiConfig(db);
  const providers = {};
  for (const id of config.providerOrder) {
    const provider = config.providers[id];
    if (!provider) continue;
    if (provider.custom) {
      providers[id] = {
        custom: true,
        label: provider.label,
        baseUrl: provider.baseUrl,
        apiKey: provider.apiKey,
        requiresKey: provider.requiresKey,
        enabled: provider.enabled,
        model: provider.model,
        visionModel: provider.visionModel,
        fallbackModels: [...provider.fallbackModels],
        maxInputTokens: provider.maxInputTokens,
        supportsJsonSchema: provider.supportsJsonSchema,
      };
    } else {
      providers[id] = {
        enabled: provider.enabled,
        model: provider.model,
        visionModel: provider.visionModel,
      };
    }
  }
  return {
    providerOrder: [...config.providerOrder],
    providers,
    temperature: config.temperature,
  };
}

/** Configuration publique complète (jamais de clé API), pour l'API Paramètres. */
export function getPublicAiConfig(db) {
  const config = getAiConfig(db);
  const providers = {};
  for (const id of config.providerOrder) {
    const provider = config.providers[id];
    providers[id] = {
      id: provider.id,
      label: provider.label,
      custom: provider.custom,
      local: provider.local,
      enabled: provider.enabled,
      configured: provider.configured,
      ready: provider.ready,
      requiresKey: provider.requiresKey,
      hasKey: provider.hasKey,
      keyStored: provider.keyStored,
      keyEnv: provider.keyEnv,
      baseUrl: provider.baseUrl,
      model: provider.model,
      fallbackModels: [...provider.fallbackModels],
      visionModel: provider.visionModel,
      maxInputTokens: provider.maxInputTokens,
      supportsJsonSchema: provider.supportsJsonSchema,
    };
  }
  return {
    providerOrder: [...config.providerOrder],
    temperature: config.temperature,
    timeoutMs: config.timeoutMs,
    jsonRetries: config.jsonRetries,
    providers,
  };
}

/** Enregistre le réglage 'ai'. Le trigger SQLite met à jour updated_at. */
export function saveEditableAiSettings(db, settings) {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES ('ai', ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
  ).run(JSON.stringify(settings));
}

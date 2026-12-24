import http from 'node:http';
import { once } from 'node:events';

/** Variables d'environnement pilotant les providers IA (sauvegardées/restaurées par les tests). */
export const MANAGED_ENV = [
  'OPENROUTER_BASE_URL',
  'MISTRAL_BASE_URL',
  'GITHUB_BASE_URL',
  'OLLAMA_BASE_URL',
  'OPENROUTER_API_KEY',
  'MISTRAL_API_KEY',
  'GITHUB_TOKEN',
  'OPENROUTER_MAX_INPUT_TOKENS',
  'OPENROUTER_FALLBACK_MODELS',
  'MISTRAL_MAX_INPUT_TOKENS',
  'GITHUB_MAX_INPUT_TOKENS',
  'OLLAMA_MAX_INPUT_TOKENS',
  'AI_TIMEOUT_MS',
  'AI_JSON_RETRIES',
  'AI_TEMPERATURE',
];

export function setEnv(values) {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = String(value);
  }
}

export function completionPayload(content, extra = {}) {
  return {
    id: 'chatcmpl-test',
    object: 'chat.completion',
    created: 1700000000,
    model: 'mock-model',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    ...extra,
  };
}

export function sendJson(res, status, payload) {
  if (res.writableEnded || res.destroyed) return;
  try {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  } catch {
    // Le client a coupé la connexion (timeout) : rien à envoyer.
  }
}

/** Texte de tous les messages d'un appel (utile pour inspecter les prompts envoyés). */
export function callText(call) {
  const messages = call?.body?.messages;
  if (!Array.isArray(messages)) return '';
  return messages
    .map((message) => {
      if (typeof message.content === 'string') return message.content;
      if (Array.isArray(message.content)) {
        return message.content
          .map((part) => (part?.type === 'text' ? part.text : part?.type === 'image_url' ? '[image]' : ''))
          .join('\n');
      }
      return '';
    })
    .join('\n');
}

/** Petit serveur OpenAI-compatible : un préfixe d'URL par provider (`/<provider>/chat/completions`). */
export async function createMockAi() {
  const handlers = new Map();
  const calls = [];

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString('utf8');
    let body = null;
    try {
      body = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      body = null;
    }
    const url = new URL(req.url, 'http://127.0.0.1');
    const segments = url.pathname.split('/').filter(Boolean);
    const provider = segments[0];
    const call = { provider, path: url.pathname, headers: req.headers, body, rawBody };
    calls.push(call);
    const handler = handlers.get(provider);
    if (!handler) {
      sendJson(res, 500, { error: { message: `Aucun handler pour ${provider}` } });
      return;
    }
    try {
      await handler(call, res);
    } catch (error) {
      sendJson(res, 500, { error: { message: `Handler en erreur : ${error.message}` } });
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  return {
    server,
    port,
    calls,
    on(provider, handler) {
      handlers.set(provider, handler);
    },
    /** Réponse texte simple du provider. */
    completion(provider, produce) {
      handlers.set(provider, (call, res) => {
        const content = typeof produce === 'function' ? produce(call) : produce;
        sendJson(res, 200, completionPayload(content));
      });
    },
    /** Réponse JSON (objet sérialisé dans le contenu du message assistant). */
    json(provider, produce) {
      handlers.set(provider, (call, res) => {
        const value = typeof produce === 'function' ? produce(call) : produce;
        sendJson(res, 200, completionPayload(typeof value === 'string' ? value : JSON.stringify(value)));
      });
    },
    /** Erreur HTTP simulée du provider. */
    error(provider, status, message = 'Erreur simulée') {
      handlers.set(provider, (call, res) => sendJson(res, status, { error: { message } }));
    },
    failAll(status = 500, message = 'Tous les providers sont en panne') {
      for (const provider of ['openrouter', 'mistral', 'github', 'ollama']) {
        handlers.set(provider, (call, res) => sendJson(res, status, { error: { message } }));
      }
    },
    base(provider) {
      return `http://127.0.0.1:${port}/${provider}`;
    },
    callsFor(provider) {
      return calls.filter((call) => call.provider === provider);
    },
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/**
 * Branche une base de test sur un faux fournisseur IA local (aucun appel sortant).
 * Configure les URL/clés/clés factices dans process.env et le réglage 'ai' dans SQLite.
 */
export async function setupMockAi(
  t,
  { ctx, order, enabled = {}, env = {}, temperature = 0.3, models = {} } = {},
) {
  if (!ctx?.db) throw new Error('setupMockAi nécessite le ctx de startTestServer().');
  const savedEnv = new Map(MANAGED_ENV.map((key) => [key, process.env[key]]));
  const mock = await createMockAi();

  setEnv({
    OPENROUTER_BASE_URL: mock.base('openrouter'),
    MISTRAL_BASE_URL: mock.base('mistral'),
    GITHUB_BASE_URL: mock.base('github'),
    OLLAMA_BASE_URL: mock.base('ollama'),
    OPENROUTER_API_KEY: 'test-openrouter-key',
    MISTRAL_API_KEY: 'test-mistral-key',
    GITHUB_TOKEN: 'test-github-token',
    OPENROUTER_MAX_INPUT_TOKENS: 28000,
    OPENROUTER_FALLBACK_MODELS: 'none',
    MISTRAL_MAX_INPUT_TOKENS: 28000,
    GITHUB_MAX_INPUT_TOKENS: 6500,
    OLLAMA_MAX_INPUT_TOKENS: 28000,
    AI_TIMEOUT_MS: 600,
    AI_JSON_RETRIES: 2,
    AI_TEMPERATURE: 0.3,
    ...env,
  });

  const isEnabled = { openrouter: true, mistral: true, github: true, ollama: false, ...enabled };
  ctx.db
    .prepare(
      `INSERT INTO settings (key, value) VALUES ('ai', ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    )
    .run(
      JSON.stringify({
        providerOrder: order ?? ['openrouter', 'mistral', 'github', 'ollama'],
        providers: {
          openrouter: {
            enabled: isEnabled.openrouter,
            model: models.openrouter ?? 'or-model',
            visionModel: models.openrouterVision ?? 'or-vision',
          },
          mistral: {
            enabled: isEnabled.mistral,
            model: models.mistral ?? 'mistral-model',
            visionModel: models.mistralVision ?? 'pixtral-vision',
          },
          github: {
            enabled: isEnabled.github,
            model: models.github ?? 'gh-model',
            visionModel: models.githubVision ?? '',
          },
          ollama: {
            enabled: isEnabled.ollama,
            model: models.ollama ?? 'ollama-model',
            visionModel: models.ollamaVision ?? 'llava',
          },
        },
        temperature,
      }),
    );

  t.after(async () => {
    await mock.close();
    for (const [key, value] of savedEnv.entries()) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  return mock;
}

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { openDatabase } from '../db/index.js';
import { getAiConfig } from '../modules/ai/config.js';
import { AiRouterError, chatCompletion, testProviderConnection } from '../modules/ai/router.js';
import { generateJson } from '../modules/ai/generate.js';
import { estimateMessageTokens } from '../lib/tokens.js';

const MANAGED_ENV = [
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

function setEnv(values) {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = String(value);
  }
}

function completion(content, extra = {}) {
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

function sendJson(res, status, payload) {
  if (res.writableEnded || res.destroyed) return;
  try {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  } catch {
    // Le client a coupé la connexion (timeout) : rien à envoyer.
  }
}

/** Petit serveur OpenAI-compatible : un préfixe d'URL par provider. */
async function createMockAi() {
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
    await handler(call, res, calls.filter((item) => item.provider === provider).length);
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
    base(provider) {
      return `http://127.0.0.1:${port}/${provider}`;
    },
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/**
 * Prépare une base en mémoire + un faux routeur OpenAI local.
 * Les clés et URL pointent vers le mock ; aucune requête ne sort vers Internet.
 */
async function setupAi(t, { order, enabled = {}, env = {}, temperature = 0.3, models = {} } = {}) {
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
    // Les tests historiques supposent un seul modèle par provider ; les tests de bascule
    // de modèles surchargent cette valeur.
    OPENROUTER_FALLBACK_MODELS: 'none',
    MISTRAL_MAX_INPUT_TOKENS: 28000,
    GITHUB_MAX_INPUT_TOKENS: 6500,
    OLLAMA_MAX_INPUT_TOKENS: 28000,
    AI_TIMEOUT_MS: 600,
    AI_JSON_RETRIES: 2,
    AI_TEMPERATURE: 0.3,
    ...env,
  });

  const db = openDatabase(':memory:');
  const isEnabled = { openrouter: true, mistral: true, github: true, ollama: false, ...enabled };
  db.prepare("INSERT INTO settings (key, value) VALUES ('ai', ?)").run(
    JSON.stringify({
      providerOrder: order ?? ['openrouter', 'mistral', 'github', 'ollama'],
      providers: {
        openrouter: { enabled: isEnabled.openrouter, model: models.openrouter ?? 'or-model', visionModel: models.openrouterVision ?? 'or-vision' },
        mistral: { enabled: isEnabled.mistral, model: models.mistral ?? 'mistral-model', visionModel: models.mistralVision ?? 'pixtral-vision' },
        github: { enabled: isEnabled.github, model: models.github ?? 'gh-model', visionModel: models.githubVision ?? '' },
        ollama: { enabled: isEnabled.ollama, model: models.ollama ?? 'ollama-model', visionModel: 'llava' },
      },
      temperature,
    }),
  );

  t.after(async () => {
    try {
      db.close();
    } catch {
      // ignore
    }
    await mock.close();
    for (const [key, value] of savedEnv.entries()) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  return { db, mock };
}

const USER_MESSAGE = [{ role: 'user', content: 'Explique-moi les suites géométriques.' }];

test('routeur : le premier provider répond, en-têtes et payload OpenAI corrects', async (t) => {
  const { db, mock } = await setupAi(t);
  mock.on('openrouter', (call, res) => sendJson(res, 200, completion('Une suite est géométrique si…')));

  const result = await chatCompletion(db, {
    messages: [{ role: 'system', content: 'Tu es un tuteur.' }, { role: 'user', content: 'Bonjour' }],
    maxTokens: 64,
  });

  assert.equal(result.provider, 'openrouter');
  assert.equal(result.providerLabel, 'OpenRouter');
  assert.equal(result.model, 'or-model');
  assert.equal(result.content, 'Une suite est géométrique si…');
  assert.equal(result.usedFallback, false);
  assert.equal(result.attempts.length, 1);
  assert.equal(result.attempts[0].ok, true);
  assert.deepEqual(result.usage, { promptTokens: 10, completionTokens: 5, totalTokens: 15 });

  assert.equal(mock.calls.length, 1);
  const call = mock.calls[0];
  assert.equal(call.path, '/openrouter/chat/completions');
  assert.equal(call.headers.authorization, 'Bearer test-openrouter-key');
  assert.equal(call.headers['x-title'], 'StudyAI');
  assert.equal(call.body.model, 'or-model');
  assert.equal(call.body.max_tokens, 64);
  assert.equal(call.body.temperature, 0.3);
  assert.equal(call.body.stream, false);
  assert.deepEqual(call.body.messages, [
    { role: 'system', content: 'Tu es un tuteur.' },
    { role: 'user', content: 'Bonjour' },
  ]);
});

test('routeur : 429 sur OpenRouter bascule sur Mistral et le signale', async (t) => {
  const { db, mock } = await setupAi(t);
  mock.on('openrouter', (call, res) => sendJson(res, 429, { error: { message: 'Rate limit exceeded' } }));
  mock.on('mistral', (call, res) => sendJson(res, 200, completion('Réponse Mistral')));
  mock.on('github', (call, res) => sendJson(res, 200, completion('Ne doit pas être appelé')));

  const result = await chatCompletion(db, { messages: USER_MESSAGE });

  assert.equal(result.provider, 'mistral');
  assert.equal(result.model, 'mistral-model');
  assert.equal(result.content, 'Réponse Mistral');
  assert.equal(result.usedFallback, true);
  assert.equal(result.attempts.length, 2);
  assert.equal(result.attempts[0].provider, 'openrouter');
  assert.equal(result.attempts[0].status, 429);
  assert.equal(result.attempts[0].code, 'HTTP_429');
  assert.equal(result.attempts[0].retryable, true);
  assert.equal(result.attempts[1].ok, true);
  assert.deepEqual(mock.calls.map((call) => call.provider), ['openrouter', 'mistral']);
  assert.equal(mock.calls[1].headers.authorization, 'Bearer test-mistral-key');
});

test('routeur : 429 sur le modèle OpenRouter principal => modèle de secours du même provider et détail amont', async (t) => {
  const { db, mock } = await setupAi(t, {
    env: { OPENROUTER_FALLBACK_MODELS: 'fallback-a:free,fallback-b:free' },
  });
  mock.on('openrouter', (call, res) => {
    if (call.body.model === 'or-model') {
      sendJson(res, 429, {
        error: {
          message: 'Provider returned error',
          code: 429,
          metadata: { provider_name: 'Google AI Studio', raw: 'quota gratuit dépassé' },
        },
      });
      return;
    }
    if (call.body.model === 'fallback-a:free') {
      sendJson(res, 200, completion('Réponse du modèle de secours'));
      return;
    }
    sendJson(res, 500, { error: { message: 'Ne doit pas être appelé' } });
  });

  const result = await chatCompletion(db, { messages: USER_MESSAGE });

  assert.equal(result.provider, 'openrouter');
  assert.equal(result.model, 'fallback-a:free');
  assert.equal(result.content, 'Réponse du modèle de secours');
  assert.equal(result.usedFallback, true);
  assert.deepEqual(mock.calls.map((call) => call.body.model), ['or-model', 'fallback-a:free']);
  assert.equal(result.attempts.length, 2);
  assert.equal(result.attempts[0].ok, false);
  assert.equal(result.attempts[0].model, 'or-model');
  assert.equal(result.attempts[0].status, 429);
  assert.match(result.attempts[0].message, /fournisseur Google AI Studio/);
  assert.match(result.attempts[0].message, /quota gratuit dépassé/);
  assert.equal(result.attempts[1].ok, true);
  assert.equal(result.attempts[1].model, 'fallback-a:free');
});

test('routeur : un 400 de requête invalide n’essaie pas les modèles de secours', async (t) => {
  const { db, mock } = await setupAi(t, {
    env: { OPENROUTER_FALLBACK_MODELS: 'fallback-a:free' },
  });
  mock.on('openrouter', (call, res) => sendJson(res, 400, { error: { message: 'invalid request' } }));
  mock.on('mistral', (call, res) => sendJson(res, 200, completion('Ne doit pas être appelé')));

  await assert.rejects(
    () => chatCompletion(db, { messages: USER_MESSAGE }),
    (error) => {
      assert.equal(error.code, 'AI_PROVIDER_ERROR');
      assert.equal(error.status, 502);
      return true;
    },
  );
  assert.deepEqual(mock.calls.map((call) => call.body.model), ['or-model']);
});

test('routeur : timeout du modèle principal = budget épuisé, pas de modèle de secours, bascule provider', async (t) => {
  const { db, mock } = await setupAi(t, {
    env: { AI_TIMEOUT_MS: 150, OPENROUTER_FALLBACK_MODELS: 'fallback-a:free,fallback-b:free' },
  });
  mock.on('openrouter', (call, res) => {
    setTimeout(() => sendJson(res, 200, completion('Trop tard')), 800).unref();
  });
  mock.on('mistral', (call, res) => sendJson(res, 200, completion('Réponse rapide')));

  const startedAt = Date.now();
  const result = await chatCompletion(db, { messages: USER_MESSAGE });
  const elapsed = Date.now() - startedAt;

  assert.equal(result.provider, 'mistral');
  assert.equal(result.attempts[0].provider, 'openrouter');
  assert.equal(result.attempts[0].code, 'TIMEOUT');
  assert.equal(mock.calls.filter((call) => call.provider === 'openrouter').length, 1);
  assert.ok(elapsed < 700, `budget provider respecté (${elapsed} ms)`);
});

test('routeur : tous les modèles de secours en échec => bascule sur le provider suivant', async (t) => {
  const { db, mock } = await setupAi(t, {
    env: { OPENROUTER_FALLBACK_MODELS: 'fallback-a:free,fallback-b:free' },
  });
  mock.on('openrouter', (call, res) => sendJson(res, 503, { error: { message: `indisponible ${call.body.model}` } }));
  mock.on('mistral', (call, res) => sendJson(res, 402, { error: { message: 'You need a subscription to access this API.' } }));
  mock.on('github', (call, res) => sendJson(res, 200, completion('GitHub prend le relais')));

  const result = await chatCompletion(db, { messages: USER_MESSAGE });

  assert.equal(result.provider, 'github');
  assert.equal(result.content, 'GitHub prend le relais');
  assert.deepEqual(result.attempts.map((attempt) => attempt.model), [
    'or-model',
    'fallback-a:free',
    'fallback-b:free',
    'mistral-model',
    'gh-model',
  ]);
  assert.equal(result.attempts[3].status, 402);
  assert.equal(result.attempts[4].ok, true);
});

test('config : modèles de secours OpenRouter par défaut, personnalisables ou désactivables', () => {
  const saved = process.env.OPENROUTER_FALLBACK_MODELS;
  try {
    delete process.env.OPENROUTER_FALLBACK_MODELS;
    const defaults = getAiConfig(null);
    const defaultModel = defaults.providers.openrouter.model;
    assert.ok(defaults.providers.openrouter.fallbackModels.length >= 2);
    assert.ok(!defaults.providers.openrouter.fallbackModels.includes(defaultModel));

    process.env.OPENROUTER_FALLBACK_MODELS = 'modele-a:free, modele-b:free , modele-a:free';
    assert.deepEqual(getAiConfig(null).providers.openrouter.fallbackModels, ['modele-a:free', 'modele-b:free']);

    process.env.OPENROUTER_FALLBACK_MODELS = 'none';
    assert.deepEqual(getAiConfig(null).providers.openrouter.fallbackModels, []);
  } finally {
    if (saved === undefined) delete process.env.OPENROUTER_FALLBACK_MODELS;
    else process.env.OPENROUTER_FALLBACK_MODELS = saved;
  }
});

test('routeur : 402 puis 500 puis GitHub Models, avec troncature prudente à ~6 500 tokens', async (t) => {
  const { db, mock } = await setupAi(t);
  mock.on('openrouter', (call, res) => sendJson(res, 402, { error: { message: 'Insufficient credits' } }));
  mock.on('mistral', (call, res) => sendJson(res, 500, { error: { message: 'Internal error' } }));
  mock.on('github', (call, res) => sendJson(res, 200, completion('Réponse GitHub')));

  const hugeContent = `Début du cours. ${'Données mathématiques. '.repeat(2500)} FIN DU COURS.`;
  assert.ok(hugeContent.length > 50000);
  const result = await chatCompletion(db, { messages: [{ role: 'user', content: hugeContent }] });

  assert.equal(result.provider, 'github');
  assert.equal(result.model, 'gh-model');
  assert.equal(result.content, 'Réponse GitHub');
  assert.equal(result.usedFallback, true);
  assert.deepEqual(result.attempts.map((attempt) => attempt.status), [402, 500, 200]);
  assert.deepEqual(mock.calls.map((call) => call.provider), ['openrouter', 'mistral', 'github']);

  const githubCall = mock.calls[2];
  assert.equal(githubCall.headers.authorization, 'Bearer test-github-token');
  assert.equal(githubCall.headers.accept, 'application/vnd.github+json');
  const sentMessage = githubCall.body.messages[0];
  assert.ok(estimateMessageTokens(sentMessage) <= 6500 - 96, 'le message envoyé à GitHub doit tenir dans le budget');
  assert.ok(sentMessage.content.startsWith('Début du cours.'));
  assert.ok(sentMessage.content.endsWith('FIN DU COURS.'));
  assert.match(sentMessage.content, /contenu tronqué/);
  assert.match(sentMessage.content, /limite du fournisseur/);
  // OpenRouter et Mistral ont un budget plus large : ils reçoivent le message complet.
  assert.equal(mock.calls[0].body.messages[0].content, hugeContent);
});

test('routeur : timeout sur OpenRouter bascule sur Mistral', async (t) => {
  const { db, mock } = await setupAi(t, { env: { AI_TIMEOUT_MS: 150 } });
  mock.on('openrouter', (call, res) => {
    setTimeout(() => sendJson(res, 200, completion('Trop tard')), 800).unref();
  });
  mock.on('mistral', (call, res) => sendJson(res, 200, completion('Réponse rapide')));

  const startedAt = Date.now();
  const result = await chatCompletion(db, { messages: USER_MESSAGE });
  const elapsed = Date.now() - startedAt;

  assert.equal(result.provider, 'mistral');
  assert.equal(result.content, 'Réponse rapide');
  assert.equal(result.attempts[0].code, 'TIMEOUT');
  assert.equal(result.attempts[0].status, null);
  assert.equal(result.attempts[0].retryable, true);
  assert.match(result.attempts[0].message, /150 ms/);
  assert.ok(elapsed < 800, `le timeout doit couper avant la réponse tardive (${elapsed} ms)`);
});

test('routeur : clé absente = provider ignoré sans appel réseau, bascule sur le suivant', async (t) => {
  const { db, mock } = await setupAi(t, { env: { OPENROUTER_API_KEY: '' } });
  mock.on('mistral', (call, res) => sendJson(res, 200, completion('Mistral prend le relais')));

  const result = await chatCompletion(db, { messages: USER_MESSAGE });

  assert.equal(result.provider, 'mistral');
  assert.equal(result.usedFallback, true);
  assert.equal(result.attempts[0].provider, 'openrouter');
  assert.equal(result.attempts[0].skipped, true);
  assert.equal(result.attempts[0].code, 'MISSING_API_KEY');
  assert.match(result.attempts[0].message, /OPENROUTER_API_KEY/);
  assert.deepEqual(mock.calls.map((call) => call.provider), ['mistral']);
});

test('routeur : tous les providers échouent => AiRouterError 502 avec détail des tentatives', async (t) => {
  const { db, mock } = await setupAi(t);
  mock.on('openrouter', (call, res) => sendJson(res, 429, { error: { message: 'rate limited' } }));
  mock.on('mistral', (call, res) => sendJson(res, 500, { error: { message: 'boom' } }));
  mock.on('github', (call, res) => sendJson(res, 503, { error: { message: 'unavailable' } }));

  await assert.rejects(
    () => chatCompletion(db, { messages: USER_MESSAGE }),
    (error) => {
      assert.ok(error instanceof AiRouterError);
      assert.equal(error.status, 502);
      assert.equal(error.code, 'AI_PROVIDERS_FAILED');
      assert.equal(error.attempts.length, 3);
      assert.deepEqual(error.attempts.map((attempt) => attempt.status), [429, 500, 503]);
      assert.match(error.message, /3 tentative\(s\)/);
      assert.match(error.message, /unavailable/);
      assert.equal(error.details.attempts.length, 3);
      return true;
    },
  );
  assert.equal(mock.calls.length, 3);
});

test('routeur : aucun provider activé ou aucune clé => 503 AI_NOT_CONFIGURED sans appel réseau', async (t) => {
  const { db, mock } = await setupAi(t, { enabled: { openrouter: false, mistral: false, github: false, ollama: false } });
  await assert.rejects(
    () => chatCompletion(db, { messages: USER_MESSAGE }),
    (error) => error instanceof AiRouterError && error.status === 503 && error.code === 'AI_NOT_CONFIGURED' && /activé/.test(error.message),
  );
  assert.equal(mock.calls.length, 0);

  // Providers activés mais aucune clé disponible.
  setEnv({ OPENROUTER_API_KEY: '', MISTRAL_API_KEY: '', GITHUB_TOKEN: '' });
  db.prepare("UPDATE settings SET value = ? WHERE key = 'ai'").run(
    JSON.stringify({
      providerOrder: ['openrouter', 'mistral', 'github', 'ollama'],
      providers: {
        openrouter: { enabled: true, model: 'or-model', visionModel: 'or-vision' },
        mistral: { enabled: true, model: 'mistral-model', visionModel: 'pixtral-vision' },
        github: { enabled: true, model: 'gh-model', visionModel: '' },
        ollama: { enabled: false, model: 'ollama-model', visionModel: 'llava' },
      },
      temperature: 0.3,
    }),
  );

  await assert.rejects(
    () => chatCompletion(db, { messages: USER_MESSAGE }),
    (error) => {
      assert.equal(error.status, 503);
      assert.equal(error.code, 'AI_NOT_CONFIGURED');
      assert.match(error.message, /OPENROUTER_API_KEY/);
      assert.match(error.message, /\.env/);
      assert.equal(error.attempts.length, 3);
      assert.ok(error.attempts.every((attempt) => attempt.code === 'MISSING_API_KEY' && attempt.skipped));
      return true;
    },
  );
  assert.equal(mock.calls.length, 0);
});

test('routeur : un 400 de requête invalide n’est pas basculé ; un 400 de contexte l’est', async (t) => {
  const { db, mock } = await setupAi(t);
  mock.on('openrouter', (call, res) => sendJson(res, 400, { error: { message: 'invalid request: missing field' } }));
  mock.on('mistral', (call, res) => sendJson(res, 200, completion('Mistral OK')));

  await assert.rejects(
    () => chatCompletion(db, { messages: USER_MESSAGE }),
    (error) => {
      assert.equal(error.code, 'AI_PROVIDER_ERROR');
      assert.equal(error.status, 502);
      assert.equal(error.attempts.length, 1);
      assert.equal(error.attempts[0].retryable, false);
      assert.match(error.message, /OpenRouter a refusé la requête/);
      return true;
    },
  );
  assert.deepEqual(mock.calls.map((call) => call.provider), ['openrouter']);

  mock.on('openrouter', (call, res) =>
    sendJson(res, 400, { error: { message: "This model's maximum context length is 8192 tokens." } }),
  );
  const result = await chatCompletion(db, { messages: USER_MESSAGE });
  assert.equal(result.provider, 'mistral');
  assert.equal(result.content, 'Mistral OK');
  assert.equal(result.attempts[0].status, 400);
  assert.equal(result.attempts[0].retryable, true);
});

test('routeur : erreur dans un corps 200 et réponse vide déclenchent la bascule', async (t) => {
  const { db, mock } = await setupAi(t);
  mock.on('openrouter', (call, res) => sendJson(res, 200, { error: { message: 'Provider returned error', code: 502 } }));
  mock.on('mistral', (call, res) => sendJson(res, 200, completion('   ')));
  mock.on('github', (call, res) => sendJson(res, 200, completion('Réponse GitHub valide')));

  const result = await chatCompletion(db, { messages: USER_MESSAGE });

  assert.equal(result.provider, 'github');
  assert.equal(result.usedFallback, true);
  assert.deepEqual(result.attempts.map((attempt) => attempt.code), ['PROVIDER_ERROR', 'EMPTY_RESPONSE', undefined]);
  assert.ok(result.attempts[2].ok);
  assert.equal(mock.calls.length, 3);
});

test('routeur : corps 200 non JSON, vide ou sans choices => INVALID_RESPONSE détaillé puis bascule', async (t) => {
  const { db, mock } = await setupAi(t);
  mock.on('openrouter', (call, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<html><body>Portail captif</body></html>');
  });
  mock.on('mistral', (call, res) => sendJson(res, 200, { id: 'x', object: 'chat.completion' }));
  mock.on('github', (call, res) => sendJson(res, 200, completion('OK GitHub')));

  const result = await chatCompletion(db, { messages: USER_MESSAGE });

  assert.equal(result.provider, 'github');
  assert.equal(result.content, 'OK GitHub');
  assert.equal(result.attempts[0].code, 'INVALID_RESPONSE');
  assert.match(result.attempts[0].message, /Réponse illisible/);
  assert.match(result.attempts[0].message, /text\/html/);
  assert.match(result.attempts[0].message, /Portail captif/);
  assert.equal(result.attempts[1].code, 'INVALID_RESPONSE');
  assert.match(result.attempts[1].message, /sans message assistant exploitable/);
  assert.match(result.attempts[1].message, /clés : id, object/);
});

test('routeur : échec global => causes distinctes et détail par provider dans le message', async (t) => {
  const { db, mock } = await setupAi(t);
  mock.on('openrouter', (call, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('');
  });
  mock.on('mistral', (call, res) => sendJson(res, 429, { error: { message: 'quota dépassé' } }));
  mock.on('github', (call, res) =>
    sendJson(res, 200, {
      choices: [{ index: 0, message: { role: 'assistant', content: '' }, finish_reason: 'content_filter' }],
    }),
  );

  await assert.rejects(
    () => chatCompletion(db, { messages: USER_MESSAGE }),
    (error) => {
      assert.equal(error.code, 'AI_PROVIDERS_FAILED');
      assert.equal(error.attempts[0].code, 'INVALID_RESPONSE');
      assert.match(error.attempts[0].message, /corps vide/);
      assert.match(error.attempts[0].message, /content-type application\/json/);
      assert.match(error.attempts[2].message, /filtre de contenu/);
      assert.match(error.message, /Dernière erreur : Réponse bloquée par le filtre de contenu/);
      assert.match(error.message, /Détail par provider : OpenRouter \(or-model\) : Réponse illisible/);
      assert.match(error.message, /Mistral \(mistral-model\) : quota dépassé/);
      assert.match(error.message, /GitHub Models \(gh-model\) : Réponse bloquée/);
      return true;
    },
  );
});

test('routeur : réponse vide avec finish_reason=length => relance unique avec max_tokens doublé', async (t) => {
  const { db, mock } = await setupAi(t);
  const seen = [];
  mock.on('openrouter', (call, res, count) => {
    seen.push(call.body.max_tokens);
    if (count === 1) {
      sendJson(res, 200, {
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: '', reasoning_content: 'Réflexion très longue…' },
            finish_reason: 'length',
          },
        ],
      });
    } else {
      sendJson(res, 200, completion('{"questions":[]}'));
    }
  });

  const result = await chatCompletion(db, { messages: USER_MESSAGE, maxTokens: 100 });

  assert.equal(result.provider, 'openrouter');
  assert.equal(result.content, '{"questions":[]}');
  assert.equal(result.usedFallback, false);
  assert.deepEqual(seen, [100, 200]);
  assert.equal(mock.calls.length, 2);
  assert.equal(result.attempts.length, 1);
  assert.equal(result.attempts[0].ok, true);
});

test('routeur : raisonnement long => jusqu’à deux doublements de max_tokens avant bascule (2200 → 4400 → 8192)', async (t) => {
  const { db, mock } = await setupAi(t);
  const seen = [];
  mock.on('openrouter', (call, res, count) => {
    seen.push(call.body.max_tokens);
    if (count < 3) {
      sendJson(res, 200, {
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: '', reasoning_content: 'Réflexion toujours en cours…' },
            finish_reason: 'length',
          },
        ],
      });
    } else {
      sendJson(res, 200, completion('{"questions":["ok"]}'));
    }
  });

  const result = await chatCompletion(db, { messages: USER_MESSAGE, maxTokens: 2200 });

  assert.equal(result.provider, 'openrouter');
  assert.equal(result.content, '{"questions":["ok"]}');
  assert.deepEqual(seen, [2200, 4400, 8192]);
  assert.equal(result.attempts.length, 1);
  assert.equal(result.attempts[0].ok, true);
});

test('routeur : raisonnement seul ou limite atteinte après relance => message explicite et bascule', async (t) => {
  const { db, mock } = await setupAi(t);
  mock.on('openrouter', (call, res) =>
    sendJson(res, 200, {
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: null, reasoning: 'Analyse interne sans conclusion.' },
          finish_reason: 'stop',
        },
      ],
    }),
  );
  mock.on('mistral', (call, res) =>
    sendJson(res, 200, {
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: '' },
          finish_reason: 'length',
        },
      ],
    }),
  );
  mock.on('github', (call, res) => sendJson(res, 429, { error: { message: 'limite de débit' } }));

  await assert.rejects(
    () => chatCompletion(db, { messages: USER_MESSAGE, maxTokens: 5000 }),
    (error) => {
      assert.equal(error.attempts[0].code, 'EMPTY_RESPONSE');
      assert.match(error.attempts[0].message, /raisonnement sans réponse finale/);
      assert.equal(error.attempts[0].hasReasoning, true);
      // 5000 -> 8192 (plafond) : deux appels au même provider avant de basculer.
      assert.equal(error.attempts[1].code, 'EMPTY_RESPONSE');
      assert.match(error.attempts[1].message, /limite de tokens de sortie.*max_tokens=8192/);
      assert.equal(mock.calls.filter((call) => call.provider === 'mistral').length, 2);
      assert.equal(mock.calls.filter((call) => call.provider === 'mistral')[1].body.max_tokens, 8192);
      return true;
    },
  );
});


test('routeur : vision = modèle vision du provider, provider sans vision ignoré', async (t) => {
  const { db, mock } = await setupAi(t, { order: ['github', 'openrouter', 'mistral'] });
  mock.on('openrouter', (call, res) => sendJson(res, 200, completion('Je vois un cercle.')));
  mock.on('github', (call, res) => sendJson(res, 200, completion('Ne doit pas être appelé')));

  const visionMessages = [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Décris ce schéma.' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
      ],
    },
  ];
  const result = await chatCompletion(db, { messages: visionMessages });

  assert.equal(result.provider, 'openrouter');
  assert.equal(result.model, 'or-vision');
  assert.equal(result.attempts[0].provider, 'github');
  assert.equal(result.attempts[0].skipped, true);
  assert.equal(result.attempts[0].code, 'VISION_UNSUPPORTED');
  assert.deepEqual(mock.calls.map((call) => call.provider), ['openrouter']);
  assert.equal(mock.calls[0].body.model, 'or-vision');
  assert.deepEqual(mock.calls[0].body.messages, visionMessages);
});

test('routeur : validation des messages et options', async (t) => {
  const { db } = await setupAi(t);
  await assert.rejects(() => chatCompletion(db, { messages: [] }), /liste non vide/);
  await assert.rejects(() => chatCompletion(db, { messages: [{ role: 'alien', content: 'x' }] }), /Rôle de message invalide/);
  await assert.rejects(() => chatCompletion(db, { messages: USER_MESSAGE, temperature: 3 }), /température/);
  await assert.rejects(() => chatCompletion(db, { messages: USER_MESSAGE, maxTokens: 0 }), /maxTokens/);
  await assert.rejects(() => chatCompletion(db, { messages: USER_MESSAGE, onlyProviders: ['gemini'] }), /Liste de providers/);
});

test('testProviderConnection : succès, échec HTTP, clé absente, provider désactivé, provider inconnu', async (t) => {
  const { db, mock } = await setupAi(t, { enabled: { github: false } });

  // Succès sur OpenRouter.
  mock.on('openrouter', (call, res) => sendJson(res, 200, completion('OK')));
  const okResult = await testProviderConnection(db, 'openrouter');
  assert.equal(okResult.ok, true);
  assert.equal(okResult.provider, 'openrouter');
  assert.equal(okResult.providerLabel, 'OpenRouter');
  assert.equal(okResult.reply, 'OK');
  assert.equal(okResult.model, 'or-model');
  assert.ok(okResult.latencyMs >= 0);
  assert.equal(okResult.attempts.length, 1);
  assert.equal(mock.calls[0].body.max_tokens, 128);
  assert.equal(mock.calls[0].body.temperature, 0);

  // Un provider désactivé reste testable manuellement.
  mock.on('github', (call, res) => sendJson(res, 200, completion('OK')));
  const disabledResult = await testProviderConnection(db, 'github');
  assert.equal(disabledResult.ok, true);
  assert.equal(disabledResult.provider, 'github');

  // Échec 429 sur Mistral (pas de bascule : on teste ce provider précisément).
  mock.on('mistral', (call, res) => sendJson(res, 429, { error: { message: 'rate limited sur mistral' } }));
  const failResult = await testProviderConnection(db, 'mistral');
  assert.equal(failResult.ok, false);
  assert.equal(failResult.error.code, 'AI_PROVIDERS_FAILED');
  assert.match(failResult.error.message, /rate limited sur mistral/);
  assert.equal(failResult.attempts.length, 1);
  assert.equal(failResult.attempts[0].status, 429);

  // Clé absente : aucun appel réseau.
  const callsBefore = mock.calls.length;
  setEnv({ MISTRAL_API_KEY: '' });
  const noKeyResult = await testProviderConnection(db, 'mistral');
  assert.equal(noKeyResult.ok, false);
  assert.equal(noKeyResult.error.code, 'AI_NOT_CONFIGURED');
  assert.match(noKeyResult.error.message, /MISTRAL_API_KEY/);
  assert.equal(mock.calls.length, callsBefore);

  await assert.rejects(() => testProviderConnection(db, 'gemini'), (error) => error.status === 400);
});

const QUIZ_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['answer', 'steps'],
  properties: {
    answer: { type: 'integer' },
    steps: { type: 'array', items: { type: 'string' }, minItems: 1 },
  },
};

test('generateJson : JSON encadré accepté, consigne système injectée, schéma validé', async (t) => {
  const { db, mock } = await setupAi(t);
  mock.on('openrouter', (call, res) =>
    sendJson(res, 200, completion('```json\n{"answer": 4, "steps": ["2 + 2 = 4"]}\n```')),
  );

  const result = await generateJson(db, {
    messages: [{ role: 'user', content: 'Combien font 2 + 2 ?' }],
    schema: QUIZ_SCHEMA,
    maxTokens: 200,
  });

  assert.deepEqual(result.data, { answer: 4, steps: ['2 + 2 = 4'] });
  assert.equal(result.jsonAttempts, 1);
  assert.equal(result.provider, 'openrouter');
  assert.equal(result.usedFallback, false);
  assert.deepEqual(result.failures, []);
  assert.equal(mock.calls.length, 1);

  const sent = mock.calls[0].body.messages;
  assert.equal(sent[0].role, 'system');
  assert.match(sent[0].content, /EXCLUSIVEMENT par un objet JSON valide/);
  assert.ok(sent[0].content.includes('"answer"'));
  assert.ok(sent[0].content.includes('additionalProperties'));
  // Provider sans sortie structurée contrainte : pas de response_format envoyé.
  assert.equal(mock.calls[0].body.response_format, undefined);
  assert.deepEqual(sent[1], { role: 'user', content: 'Combien font 2 + 2 ?' });
  assert.equal(mock.calls[0].body.max_tokens, 200);
});

test('generateJson : Ollama reçoit response_format json_schema (sortie contrainte sur le schéma)', async (t) => {
  const { db, mock } = await setupAi(t, {
    order: ['ollama', 'openrouter'],
    enabled: { openrouter: true, mistral: false, github: false, ollama: true },
  });
  mock.on('ollama', (call, res) => sendJson(res, 200, completion('{"answer": 4, "steps": ["2 + 2 = 4"]}')));

  const result = await generateJson(db, {
    messages: [{ role: 'user', content: 'Combien font 2 + 2 ?' }],
    schema: QUIZ_SCHEMA,
    maxTokens: 200,
  });

  assert.deepEqual(result.data, { answer: 4, steps: ['2 + 2 = 4'] });
  assert.equal(result.provider, 'ollama');
  assert.deepEqual(mock.calls[0].body.response_format, {
    type: 'json_schema',
    json_schema: { name: 'reponse_structuree', strict: true, schema: QUIZ_SCHEMA },
  });
});

test('generateJson : dédoublonne les tableaux uniqueItems avant validation', async (t) => {
  const { db, mock } = await setupAi(t);
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['answer', 'steps'],
    properties: {
      answer: { type: 'integer' },
      steps: { type: 'array', uniqueItems: true, minItems: 1, items: { type: 'string' } },
    },
  };
  mock.on('openrouter', (call, res) =>
    sendJson(res, 200, completion('{"answer": 4, "steps": ["a", "a", "b"]}')),
  );

  const result = await generateJson(db, {
    messages: [{ role: 'user', content: 'Combien font 2 + 2 ?' }],
    schema,
  });

  assert.deepEqual(result.data, { answer: 4, steps: ['a', 'b'] });
  assert.equal(result.jsonAttempts, 1);
  assert.equal(result.failures.length, 0);
  assert.equal(mock.calls.length, 1);
});

test('generateJson : JSON non conforme au schéma => relance avec retour d’erreur, puis succès', async (t) => {
  const { db, mock } = await setupAi(t);
  mock.on('openrouter', (call, res, callNumber) => {
    if (callNumber === 1) {
      sendJson(res, 200, completion('{"answer": "quatre", "steps": []}'));
    } else {
      sendJson(res, 200, completion('{"answer": 4, "steps": ["2 + 2 = 4"]}'));
    }
  });

  const result = await generateJson(db, {
    messages: [{ role: 'user', content: 'Combien font 2 + 2 ?' }],
    schema: QUIZ_SCHEMA,
  });

  assert.deepEqual(result.data, { answer: 4, steps: ['2 + 2 = 4'] });
  assert.equal(result.jsonAttempts, 2);
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].attempt, 1);
  assert.match(result.failures[0].message, /non conforme au schéma/);
  assert.match(result.failures[0].message, /answer/);

  assert.equal(mock.calls.length, 2);
  const secondAttemptMessages = mock.calls[1].body.messages;
  assert.equal(secondAttemptMessages.length, 4);
  assert.equal(secondAttemptMessages[2].role, 'assistant');
  assert.match(secondAttemptMessages[2].content, /"quatre"/);
  assert.equal(secondAttemptMessages[3].role, 'user');
  assert.match(secondAttemptMessages[3].content, /Ta réponse précédente est invalide/);
});

test('generateJson : sortie non JSON puis JSON réparé (virgule finale) => succès au 2e essai', async (t) => {
  const { db, mock } = await setupAi(t);
  mock.on('openrouter', (call, res, callNumber) => {
    if (callNumber === 1) {
      sendJson(res, 200, completion('Désolé, je ne peux pas produire de JSON ici.'));
    } else {
      sendJson(res, 200, completion('Voici :\n```json\n{"answer": 4, "steps": ["a",],}\n```\nBonne journée.'));
    }
  });

  const result = await generateJson(db, {
    messages: [{ role: 'user', content: 'Combien font 2 + 2 ?' }],
    schema: QUIZ_SCHEMA,
  });

  assert.deepEqual(result.data, { answer: 4, steps: ['a'] });
  assert.equal(result.jsonAttempts, 2);
  assert.match(result.failures[0].message, /pas un JSON valide/);
});

test('generateJson : échec après tous les essais => 502 AI_INVALID_JSON détaillé', async (t) => {
  const { db, mock } = await setupAi(t);
  mock.on('openrouter', (call, res) => sendJson(res, 200, completion('{"answer": "toujours faux"}')));
  mock.on('mistral', (call, res) => sendJson(res, 200, completion('{"answer": "toujours faux"}')));
  mock.on('github', (call, res) => sendJson(res, 200, completion('{"answer": "toujours faux"}')));

  await assert.rejects(
    () =>
      generateJson(db, {
        messages: [{ role: 'user', content: 'Combien font 2 + 2 ?' }],
        schema: QUIZ_SCHEMA,
      }),
    (error) => {
      assert.equal(error.status, 502);
      assert.equal(error.code, 'AI_INVALID_JSON');
      assert.match(error.message, /après 3 tentative\(s\)/);
      assert.equal(error.details.failures.length, 3);
      assert.equal(error.details.attempts.length, 1);
      return true;
    },
  );
  // AI_JSON_RETRIES=2 => 1 essai initial + 2 relances.
  assert.equal(mock.calls.length, 3);
});

test('generateJson : maxJsonAttempts=0 => un seul essai, puis erreur', async (t) => {
  const { db, mock } = await setupAi(t);
  mock.on('openrouter', (call, res) => sendJson(res, 200, completion('pas du json')));

  await assert.rejects(
    () =>
      generateJson(db, {
        messages: [{ role: 'user', content: 'Question' }],
        schema: QUIZ_SCHEMA,
        maxJsonAttempts: 0,
      }),
    (error) => error.code === 'AI_INVALID_JSON' && error.message.includes('après 1 tentative(s)'),
  );
  assert.equal(mock.calls.length, 1);
});

test('generateJson : le failover des providers fonctionne aussi pour une sortie structurée', async (t) => {
  const { db, mock } = await setupAi(t);
  mock.on('openrouter', (call, res) => sendJson(res, 429, { error: { message: 'quota dépassé' } }));
  mock.on('mistral', (call, res) => sendJson(res, 200, completion('{"answer": 4, "steps": ["2 + 2"]}')));

  const result = await generateJson(db, {
    messages: [{ role: 'user', content: 'Combien font 2 + 2 ?' }],
    schema: QUIZ_SCHEMA,
  });

  assert.deepEqual(result.data, { answer: 4, steps: ['2 + 2'] });
  assert.equal(result.provider, 'mistral');
  assert.equal(result.usedFallback, true);
  assert.equal(result.jsonAttempts, 1);
  assert.deepEqual(result.attempts.map((attempt) => attempt.status), [429, 200]);
  assert.deepEqual(mock.calls.map((call) => call.provider), ['openrouter', 'mistral']);
});

test('generateJson : entrées invalides refusées clairement', async (t) => {
  const { db, mock } = await setupAi(t);
  await assert.rejects(() => generateJson(db, { messages: [], schema: QUIZ_SCHEMA }), /liste non vide/);
  await assert.rejects(() => generateJson(db, { messages: USER_MESSAGE, schema: null }), /schéma JSON est obligatoire/);
  await assert.rejects(
    () => generateJson(db, { messages: USER_MESSAGE, schema: { type: 'objet-impossible' } }),
    /Schéma JSON invalide/,
  );
  assert.equal(mock.calls.length, 0);
});

test('config IA : fusion .env + settings, clés jamais exposées, limites GitHub par défaut', async (t) => {
  const { db } = await setupAi(t, {
    order: ['mistral', 'openrouter', 'github', 'ollama'],
    models: { openrouter: 'modele-perso' },
    temperature: 0.9,
  });
  const config = getAiConfig(db);
  assert.deepEqual(config.providerOrder, ['mistral', 'openrouter', 'github', 'ollama']);
  assert.equal(config.providers.openrouter.apiKey, 'test-openrouter-key');
  assert.equal(config.providers.openrouter.model, 'modele-perso');
  assert.equal(config.providers.github.maxInputTokens, 6500);
  assert.equal(config.providers.ollama.requiresKey, false);
  assert.equal(config.temperature, 0.9);
  assert.equal(config.timeoutMs, 600);
  assert.equal(config.jsonRetries, 2);
});

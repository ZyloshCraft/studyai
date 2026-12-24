import test from 'node:test';
import assert from 'node:assert/strict';
import { api, startTestServer } from './support/helpers.js';
import { completionPayload, sendJson, setupMockAi } from './support/ai-mock.js';
import { getProviderLabel } from '../modules/ai/config.js';
import { chatCompletion, testProviderConnection } from '../modules/ai/router.js';
import { generateJson } from '../modules/ai/generate.js';

async function setup(t) {
  const ctx = await startTestServer();
  t.after(() => ctx.stop());
  return ctx;
}

function storedAiSettings(ctx) {
  return JSON.parse(ctx.db.prepare("SELECT value FROM settings WHERE key = 'ai'").get().value);
}

async function addProvider(ctx, payload) {
  const res = await api(ctx, 'POST', '/api/settings/ai/providers', { json: payload });
  assert.equal(res.status, 201, res.text);
  const id = res.data.providerOrder[res.data.providerOrder.length - 1];
  return { id, config: res.data, res };
}

async function setOrder(ctx, order) {
  const res = await api(ctx, 'PUT', '/api/settings/ai', { json: { providerOrder: order } });
  assert.equal(res.status, 200, res.text);
  return res.data;
}

const QUIZ_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['answer', 'steps'],
  properties: {
    answer: { type: 'integer' },
    steps: { type: 'array', items: { type: 'string' }, minItems: 1 },
  },
};

test('providers personnalisés : ajout, secret jamais exposé, ordre, modification, suppression', async (t) => {
  const ctx = await setup(t);
  const SECRET = 'sk-test-deepseek-secret';
  const NEW_SECRET = 'sk-test-new-secret';
  const THIRD_SECRET = 'sk-test-third-secret';

  let res = await api(ctx, 'POST', '/api/settings/ai/providers', {
    json: {
      label: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1/chat/completions/',
      model: 'deepseek-chat',
      apiKey: SECRET,
      requiresKey: true,
      fallbackModels: ['deepseek-reasoner', 'deepseek-chat', 'deepseek-reasoner'],
      maxInputTokens: 32000,
    },
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.text.includes(SECRET), false, 'la clé ne doit jamais être renvoyée');
  let config = res.data;
  const id = config.providerOrder[config.providerOrder.length - 1];
  assert.equal(id, 'custom-deepseek');
  let provider = config.providers[id];
  assert.equal(provider.label, 'DeepSeek');
  assert.equal(provider.baseUrl, 'https://api.deepseek.com/v1', 'slash final et /chat/completions retirés');
  assert.equal(provider.custom, true);
  assert.equal(provider.local, false);
  assert.equal(provider.enabled, true);
  assert.equal(provider.requiresKey, true);
  assert.equal(provider.hasKey, true);
  assert.equal(provider.keyStored, true);
  assert.equal(provider.ready, true);
  assert.equal(provider.configured, true);
  assert.equal(provider.keyEnv, null);
  assert.equal(provider.model, 'deepseek-chat');
  assert.equal(provider.visionModel, '');
  assert.deepEqual(provider.fallbackModels, ['deepseek-reasoner'], 'doublons retirés et modèle principal exclu');
  assert.equal(provider.maxInputTokens, 32000);
  assert.equal(provider.supportsJsonSchema, false);
  assert.equal('apiKey' in provider, false, 'la clé API ne doit jamais être exposée');

  // La clé reste côté serveur (base locale), et GET ne l'expose pas davantage.
  assert.equal(storedAiSettings(ctx).providers[id].apiKey, SECRET);
  res = await api(ctx, 'GET', '/api/settings/ai');
  assert.equal(res.text.includes(SECRET), false);
  assert.equal('apiKey' in res.data.providers[id], false);

  // Réordonnancement : le provider personnalisé peut passer en premier.
  const builtinOrder = config.providerOrder.filter((item) => item !== id);
  config = await setOrder(ctx, [id, ...builtinOrder]);
  assert.equal(config.providerOrder[0], id);
  assert.equal(config.providerOrder.length, 5);

  // Modification via PUT : le modèle change sans perdre la clé enregistrée.
  res = await api(ctx, 'PUT', '/api/settings/ai', {
    json: { providers: { [id]: { model: 'deepseek-reasoner', visionModel: 'modele-vision' } } },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.data.providers[id].model, 'deepseek-reasoner');
  assert.equal(res.data.providers[id].visionModel, 'modele-vision');
  assert.equal(res.data.providers[id].hasKey, true);
  assert.equal(res.data.providers[id].ready, true);
  assert.equal(storedAiSettings(ctx).providers[id].apiKey, SECRET);
  assert.equal(res.text.includes(SECRET), false);

  // PATCH : renommer, remplacer la clé, conserver la clé sur apiKey vide, puis l'effacer.
  res = await api(ctx, 'PATCH', `/api/settings/ai/providers/${id}`, {
    json: {
      label: 'DeepSeek Perso',
      baseUrl: 'https://api.deepseek.com/v1/',
      model: 'deepseek-chat',
      apiKey: NEW_SECRET,
      visionModel: '',
      fallbackModels: ['deepseek-reasoner'],
      maxInputTokens: 28000,
      supportsJsonSchema: false,
      requiresKey: true,
    },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.data.providers[id].label, 'DeepSeek Perso');
  assert.equal(res.data.providers[id].baseUrl, 'https://api.deepseek.com/v1');
  assert.equal(res.data.providers[id].hasKey, true);
  assert.equal(res.text.includes(NEW_SECRET), false);
  assert.equal(res.text.includes(SECRET), false);
  assert.equal(storedAiSettings(ctx).providers[id].apiKey, NEW_SECRET);

  res = await api(ctx, 'PATCH', `/api/settings/ai/providers/${id}`, { json: { apiKey: '   ' } });
  assert.equal(res.status, 200);
  assert.equal(storedAiSettings(ctx).providers[id].apiKey, NEW_SECRET, 'apiKey vide ne modifie pas la clé');

  res = await api(ctx, 'PATCH', `/api/settings/ai/providers/${id}`, { json: { clearApiKey: true } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.data.providers[id].hasKey, false);
  assert.equal(res.data.providers[id].keyStored, false);
  assert.equal(res.data.providers[id].ready, false);
  assert.equal(storedAiSettings(ctx).providers[id].apiKey, '');

  // Effacer et remplacer en même temps : refusé, rien ne change.
  res = await api(ctx, 'PATCH', `/api/settings/ai/providers/${id}`, {
    json: { clearApiKey: true, apiKey: THIRD_SECRET },
  });
  assert.equal(res.status, 400);
  assert.equal(storedAiSettings(ctx).providers[id].apiKey, '');

  res = await api(ctx, 'PATCH', `/api/settings/ai/providers/${id}`, { json: { apiKey: THIRD_SECRET } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.data.providers[id].hasKey, true);
  assert.equal(res.data.providers[id].keyStored, true);
  assert.equal(storedAiSettings(ctx).providers[id].apiKey, THIRD_SECRET);

  // Un provider intégré ne se modifie ni ne se supprime par ces routes.
  res = await api(ctx, 'PATCH', '/api/settings/ai/providers/openrouter', { json: { label: 'Détourné' } });
  assert.equal(res.status, 400);
  res = await api(ctx, 'DELETE', '/api/settings/ai/providers/openrouter');
  assert.equal(res.status, 400);
  res = await api(ctx, 'PATCH', '/api/settings/ai/providers/custom-inexistant', { json: { label: 'Fantôme' } });
  assert.equal(res.status, 404);
  res = await api(ctx, 'DELETE', '/api/settings/ai/providers/custom-inexistant');
  assert.equal(res.status, 404);

  // Suppression : la clé disparaît aussi de la base.
  res = await api(ctx, 'GET', '/api/settings/ai');
  const publicBeforeDelete = res.data;
  res = await api(ctx, 'DELETE', `/api/settings/ai/providers/${id}`);
  assert.equal(res.status, 200, res.text);
  assert.equal(res.text.includes(THIRD_SECRET), false);
  assert.equal(res.data.providerOrder.includes(id), false);
  assert.equal(id in res.data.providers, false);
  assert.equal(res.data.providerOrder.length, 4);
  const rawAfterDelete = ctx.db.prepare("SELECT value FROM settings WHERE key = 'ai'").get().value;
  assert.equal(rawAfterDelete.includes(THIRD_SECRET), false, 'la clé supprimée ne reste pas en base');
  assert.equal('apiKey' in publicBeforeDelete.providers[id], false);
});

test('providers personnalisés : valeurs par défaut, slug unique et validations strictes', async (t) => {
  const ctx = await setup(t);

  // Serveur local sans clé : requiresKey déduit à false, prêt immédiatement.
  let res = await api(ctx, 'POST', '/api/settings/ai/providers', {
    json: { label: 'Ollama local', baseUrl: 'http://127.0.0.1:11434/v1', model: 'llama3.2:3b' },
  });
  assert.equal(res.status, 201, res.text);
  let config = res.data;
  const localId = config.providerOrder[config.providerOrder.length - 1];
  assert.equal(localId, 'custom-ollama-local');
  let provider = config.providers[localId];
  assert.equal(provider.custom, true);
  assert.equal(provider.local, true);
  assert.equal(provider.requiresKey, false);
  assert.equal(provider.hasKey, true);
  assert.equal(provider.keyStored, false);
  assert.equal(provider.ready, true);
  assert.equal(provider.configured, true);
  assert.deepEqual(provider.fallbackModels, []);
  assert.equal(provider.maxInputTokens, 28000);
  assert.equal(provider.supportsJsonSchema, false);

  // Même nom => identifiant unique suffixé ; accents translittérés.
  const second = await addProvider(ctx, {
    label: 'Ollama local',
    baseUrl: 'http://localhost:1234/v1',
    model: 'modele-local',
    requiresKey: true,
    apiKey: 'cle-locale',
  });
  assert.equal(second.id, 'custom-ollama-local-2');
  const accented = await addProvider(ctx, {
    label: 'Mistral Perso Élève',
    baseUrl: 'https://api.exemple.com/v1',
    model: 'modele-x',
  });
  assert.equal(accented.id, 'custom-mistral-perso-eleve');

  // Serveur distant sans clé déclarée : clé requise par défaut, donc non prêt.
  provider = accented.config.providers[accented.id];
  assert.equal(provider.requiresKey, true);
  assert.equal(provider.hasKey, false);
  assert.equal(provider.configured, false);
  assert.equal(provider.ready, false);
  assert.equal(provider.local, false);

  // Clé absente => provider non prêt mais modifiable sans erreur.
  res = await api(ctx, 'PATCH', `/api/settings/ai/providers/${accented.id}`, { json: { apiKey: 'sk-accent' } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.data.providers[accented.id].ready, true);
  assert.equal(res.text.includes('sk-accent'), false);

  // Désactivation puis réactivation via PUT sur un provider personnalisé.
  res = await api(ctx, 'PUT', '/api/settings/ai', {
    json: { providers: { [accented.id]: { enabled: false } } },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.data.providers[accented.id].enabled, false);
  assert.equal(res.data.providers[accented.id].ready, false);

  const beforeInvalid = (await api(ctx, 'GET', '/api/settings/ai')).data;
  const invalidCreates = [
    {},
    { label: '', baseUrl: 'https://api.exemple.com/v1', model: 'm' },
    { label: 'x'.repeat(61), baseUrl: 'https://api.exemple.com/v1', model: 'm' },
    { label: 'Test', baseUrl: '', model: 'm' },
    { label: 'Test', baseUrl: 'ftp://api.exemple.com/v1', model: 'm' },
    { label: 'Test', baseUrl: 'javascript:alert(1)', model: 'm' },
    { label: 'Test', baseUrl: 'pas une url', model: 'm' },
    { label: 'Test', baseUrl: 'https://user:pass@api.exemple.com/v1', model: 'm' },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1?api-version=1', model: 'm' },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1#fragment', model: 'm' },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: '' },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: 'x'.repeat(201) },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: 'm', apiKey: 123 },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: 'm', apiKey: 'sk avec espace' },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: 'm', apiKey: 'x'.repeat(501) },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: 'm', requiresKey: 'oui' },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: 'm', enabled: 1 },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: 'm', supportsJsonSchema: 'oui' },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: 'm', fallbackModels: 'a,b' },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: 'm', fallbackModels: [42] },
    {
      label: 'Test',
      baseUrl: 'https://api.exemple.com/v1',
      model: 'm',
      fallbackModels: Array.from({ length: 11 }, (_, index) => `modele-${index}`),
    },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: 'm', maxInputTokens: 512 },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: 'm', maxInputTokens: '5000' },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: 'm', maxInputTokens: 2_000_001 },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: 'm', visionModel: 42 },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: 'm', visionModel: 'v'.repeat(201) },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: 'm', inconnu: true },
    { label: 'Test', baseUrl: 'https://api.exemple.com/v1', model: 'm', clearApiKey: true },
  ];
  for (const body of invalidCreates) {
    res = await api(ctx, 'POST', '/api/settings/ai/providers', { json: body });
    assert.equal(res.status, 400, `création invalide acceptée : ${JSON.stringify(body)}`);
    assert.ok(res.data.error?.message, 'message d’erreur attendu');
  }

  const invalidPatches = [
    {},
    { inconnu: true },
    { label: '' },
    { baseUrl: 'ftp://api.exemple.com/v1' },
    { model: '' },
    { clearApiKey: 'oui' },
    { clearApiKey: true, apiKey: 'sk-conflit' },
    { maxInputTokens: 0 },
  ];
  for (const body of invalidPatches) {
    res = await api(ctx, 'PATCH', `/api/settings/ai/providers/${accented.id}`, { json: body });
    assert.equal(res.status, 400, `modification invalide acceptée : ${JSON.stringify(body)}`);
  }
  assert.deepEqual((await api(ctx, 'GET', '/api/settings/ai')).data, beforeInvalid, 'aucune modification après refus');
});

test('providers personnalisés : limite de 20 providers, suppression puis nouvel ajout', async (t) => {
  const ctx = await setup(t);
  const ids = [];
  for (let index = 0; index < 20; index += 1) {
    const { id } = await addProvider(ctx, {
      label: `Fournisseur ${index}`,
      baseUrl: 'http://127.0.0.1:9999/v1',
      model: 'modele-test',
    });
    ids.push(id);
  }
  let res = await api(ctx, 'POST', '/api/settings/ai/providers', {
    json: { label: 'Fournisseur en trop', baseUrl: 'http://127.0.0.1:9999/v1', model: 'modele-test' },
  });
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'PROVIDER_LIMIT');

  res = await api(ctx, 'DELETE', `/api/settings/ai/providers/${ids[0]}`);
  assert.equal(res.status, 200, res.text);
  res = await api(ctx, 'POST', '/api/settings/ai/providers', {
    json: { label: 'Fournisseur 20', baseUrl: 'http://127.0.0.1:9999/v1', model: 'modele-test' },
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.data.providerOrder.length, 4 + 20);
});

test('routeur : provider personnalisé compatible OpenAI (clé Bearer, vision, réponse_format, secours, test)', async (t) => {
  const ctx = await setup(t);
  const mock = await setupMockAi(t, { ctx });
  const GEMINI_KEY = 'test-gemini-key';

  const { id: geminiId, config, res: createRes } = await addProvider(ctx, {
    label: 'Google Gemini',
    baseUrl: mock.base('gemini'),
    model: 'gemini-2.5-flash',
    apiKey: GEMINI_KEY,
    requiresKey: true,
    visionModel: 'gemini-2.5-flash-vision',
    fallbackModels: ['gemini-2.5-flash-lite'],
    supportsJsonSchema: false,
    maxInputTokens: 28000,
  });
  assert.equal(geminiId, 'custom-google-gemini');
  assert.equal(createRes.text.includes(GEMINI_KEY), false);
  assert.equal(getProviderLabel(ctx.db, geminiId), 'Google Gemini');
  assert.equal(getProviderLabel(ctx.db, 'openrouter'), 'OpenRouter');

  // Le provider personnalisé passe en tête de l'ordre de bascule.
  const order = [geminiId, ...config.providerOrder.filter((item) => item !== geminiId)];
  await setOrder(ctx, order);

  // 1) generateJson : la requête part sur /chat/completions avec Bearer, sans response_format.
  mock.on('gemini', (call, res) => {
    sendJson(res, 200, completionPayload('{"answer": 4, "steps": ["2 + 2 = 4"]}'));
  });
  let result = await generateJson(ctx.db, {
    messages: [{ role: 'user', content: 'Combien font 2 + 2 ?' }],
    schema: QUIZ_SCHEMA,
  });
  assert.deepEqual(result.data, { answer: 4, steps: ['2 + 2 = 4'] });
  assert.equal(result.provider, geminiId);
  assert.equal(result.providerLabel, 'Google Gemini');
  assert.equal(result.model, 'gemini-2.5-flash');
  assert.equal(result.usedFallback, false);
  let call = mock.calls[mock.calls.length - 1];
  assert.equal(call.provider, 'gemini');
  assert.equal(call.path, '/gemini/chat/completions');
  assert.equal(call.headers.authorization, `Bearer ${GEMINI_KEY}`);
  assert.equal(call.body.model, 'gemini-2.5-flash');
  assert.equal(call.body.stream, false);
  assert.equal(call.body.response_format, undefined, 'response_format omis si supportsJsonSchema=false');

  // 2) Modèle vision : un appel avec image utilise le visionModel du provider personnalisé.
  let callsBefore = mock.calls.length;
  mock.on('gemini', (call, res) => sendJson(res, 200, completionPayload('Une photo de brouillon.')));
  result = await chatCompletion(ctx.db, {
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Décris cette copie.' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
        ],
      },
    ],
    requiresVision: true,
  });
  assert.equal(result.provider, geminiId);
  assert.equal(result.model, 'gemini-2.5-flash-vision');
  call = mock.calls[mock.calls.length - 1];
  assert.equal(mock.calls.length, callsBefore + 1);
  assert.equal(call.body.model, 'gemini-2.5-flash-vision');

  // 3) supportsJsonSchema=true transmis au serveur : response_format est alors envoyé.
  let res = await api(ctx, 'PATCH', `/api/settings/ai/providers/${geminiId}`, {
    json: { supportsJsonSchema: true },
  });
  assert.equal(res.status, 200, res.text);
  callsBefore = mock.calls.length;
  mock.on('gemini', (call, res) => sendJson(res, 200, completionPayload('{"ok": true}')));
  const responseFormat = { type: 'json_object' };
  result = await chatCompletion(ctx.db, {
    messages: [{ role: 'user', content: 'Réponds en JSON.' }],
    responseFormat,
  });
  call = mock.calls[mock.calls.length - 1];
  assert.equal(mock.calls.length, callsBefore + 1);
  assert.deepEqual(call.body.response_format, responseFormat);

  // 4) Modèle de secours du même provider personnalisé après un 429.
  callsBefore = mock.calls.length;
  mock.on('gemini', (call, res) => {
    if (call.body.model === 'gemini-2.5-flash') {
      sendJson(res, 429, { error: { message: 'quota modèle principal' } });
    } else {
      sendJson(res, 200, completionPayload('Réponse du modèle de secours'));
    }
  });
  result = await chatCompletion(ctx.db, { messages: [{ role: 'user', content: 'Bonjour' }] });
  assert.equal(result.model, 'gemini-2.5-flash-lite');
  assert.equal(result.usedFallback, true);
  assert.deepEqual(
    mock.calls.slice(callsBefore).map((item) => item.body.model),
    ['gemini-2.5-flash', 'gemini-2.5-flash-lite'],
  );

  // 5) Échec du provider personnalisé => bascule sur le provider intégré suivant (OpenRouter).
  callsBefore = mock.calls.length;
  mock.on('gemini', (call, res) => sendJson(res, 429, { error: { message: 'quota dépassé' } }));
  mock.on('openrouter', (call, res) => {
    sendJson(res, 200, completionPayload('{"answer": 4, "steps": ["2 + 2"]}'));
  });
  result = await generateJson(ctx.db, {
    messages: [{ role: 'user', content: 'Combien font 2 + 2 ?' }],
    schema: QUIZ_SCHEMA,
  });
  assert.equal(result.provider, 'openrouter');
  assert.equal(result.usedFallback, true);
  // Les deux modèles du provider personnalisé (principal + secours) échouent avant la bascule.
  assert.deepEqual(mock.calls.slice(callsBefore).map((item) => item.provider), ['gemini', 'gemini', 'openrouter']);

  // 6) Test de connexion : succès, réponse et absence de fuite de la clé.
  mock.on('gemini', (call, res) => sendJson(res, 200, completionPayload('OK')));
  const testResult = await testProviderConnection(ctx.db, geminiId);
  assert.equal(testResult.ok, true);
  assert.equal(testResult.provider, geminiId);
  assert.equal(testResult.providerLabel, 'Google Gemini');
  assert.equal(testResult.model, 'gemini-2.5-flash');
  assert.equal(testResult.reply, 'OK');
  assert.equal(JSON.stringify(testResult).includes(GEMINI_KEY), false);
  res = await api(ctx, 'POST', '/api/settings/ai/test', { json: { providerId: geminiId } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.data.ok, true);
  assert.equal(res.text.includes(GEMINI_KEY), false);

  // 7) Provider local sans clé : aucun en-tête Authorization, testable.
  const local = await addProvider(ctx, {
    label: 'Serveur local',
    baseUrl: mock.base('local'),
    model: 'modele-local',
  });
  assert.equal(local.config.providers[local.id].requiresKey, false);
  assert.equal(local.config.providers[local.id].local, true);
  assert.equal(local.config.providers[local.id].ready, true);
  callsBefore = mock.calls.length;
  mock.on('local', (call, res) => sendJson(res, 200, completionPayload('OK')));
  result = await chatCompletion(ctx.db, {
    messages: [{ role: 'user', content: 'Bonjour' }],
    onlyProviders: [local.id],
  });
  assert.equal(result.provider, local.id);
  call = mock.calls[mock.calls.length - 1];
  assert.equal(mock.calls.length, callsBefore + 1);
  assert.equal(call.path, '/local/chat/completions');
  assert.equal(call.headers.authorization, undefined);
  const localTest = await testProviderConnection(ctx.db, local.id);
  assert.equal(localTest.ok, true);
  assert.equal(localTest.providerLabel, 'Serveur local');

  // 8) Provider distant sans clé : ignoré sans aucun appel réseau, erreur explicite.
  const missing = await addProvider(ctx, {
    label: 'Sans clé',
    baseUrl: 'https://api.exemple.com/v1',
    model: 'modele-x',
  });
  assert.equal(missing.config.providers[missing.id].requiresKey, true);
  assert.equal(missing.config.providers[missing.id].hasKey, false);
  assert.equal(missing.config.providers[missing.id].ready, false);
  callsBefore = mock.calls.length;
  const missingTest = await testProviderConnection(ctx.db, missing.id);
  assert.equal(missingTest.ok, false);
  assert.equal(missingTest.providerLabel, 'Sans clé');
  assert.match(missingTest.error.message, /Paramètres IA/);
  assert.equal(missingTest.attempts[0].code, 'MISSING_API_KEY');
  assert.match(missingTest.attempts[0].message, /Paramètres IA/);
  assert.equal(mock.calls.length, callsBefore, 'aucune requête réseau pour une clé absente');
  res = await api(ctx, 'POST', '/api/settings/ai/test', { json: { providerId: missing.id } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.data.ok, false);
  assert.equal(mock.calls.length, callsBefore);

  // 9) onlyProviders et /ai/test restent stricts sur les identifiants inconnus.
  await assert.rejects(
    () => chatCompletion(ctx.db, { messages: [{ role: 'user', content: 'Bonjour' }], onlyProviders: ['gemini'] }),
    /Liste de providers/,
  );
  res = await api(ctx, 'POST', '/api/settings/ai/test', { json: { providerId: 'gemini' } });
  assert.equal(res.status, 400);
  await assert.rejects(() => testProviderConnection(ctx.db, 'gemini'), (error) => error.status === 400);
});

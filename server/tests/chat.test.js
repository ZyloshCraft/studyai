import test from 'node:test';
import assert from 'node:assert/strict';
import {
  api,
  createLibraryFixture,
  createPasteResource,
  startTestServer,
} from './support/helpers.js';
import { callText, setupMockAi } from './support/ai-mock.js';

const COURSE_A = `# Suites géométriques

Une suite géométrique vérifie u_{n+1} = q × u_n où q est la raison. Le terme général est u_n = u_0 × q^n.`;

const COURSE_B = `# Probabilités conditionnelles

La probabilité conditionnelle de A sachant B vaut P(A|B) = P(A ∩ B) / P(B), définie lorsque P(B) > 0.`;

const QCM_QUESTION = {
  prompt: 'Quelle est la raison de la suite définie par $u_{n+1} = 3u_n$ ?',
  options: ['0', '1', '3', '9'],
  correctIndex: 2,
  explanation: 'La raison est le facteur constant 3 dans la relation $u_{n+1} = q u_n$.',
};

async function setupChat(t, options = {}) {
  const ctx = await startTestServer();
  const mock = await setupMockAi(t, { ctx, ...options });
  try {
    const { subjectId, chapterId } = await createLibraryFixture(ctx);
    const resourceA = await createPasteResource(ctx, chapterId, {
      title: 'Cours suites géométriques',
      content: COURSE_A,
    });
    const resourceB = await createPasteResource(ctx, chapterId, {
      title: 'Cours probabilités conditionnelles',
      content: COURSE_B,
      type: 'course',
    });
    return { ctx, mock, subjectId, chapterId, resourceA, resourceB };
  } catch (error) {
    await ctx.stop();
    throw error;
  }
}

test('chat : création, continuation avec historique, portée ressource et badge provider', async (t) => {
  const fixture = await setupChat(t);
  const { ctx, mock, chapterId, resourceA, resourceB } = fixture;
  try {
    const empty = await api(ctx, 'GET', `/api/chapters/${chapterId}/chat-threads`);
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.data, []);

    const question = "Peux-tu m'expliquer les suites géométriques et la raison ?";
    mock.completion('openrouter', 'Une suite géométrique est définie par $u_{n+1} = q u_n$, où $q$ est la raison.');
    const created = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { message: question, resourceId: resourceA.id },
    });
    assert.equal(created.status, 201, created.text);
    assert.equal(created.data.created, true);
    const thread = created.data.thread;
    assert.equal(thread.chapterId, chapterId);
    assert.equal(thread.resourceId, resourceA.id);
    assert.equal(thread.mode, 'normal');
    assert.equal(thread.title, question);
    assert.equal(thread.messageCount, 2);
    assert.ok(thread.createdAt);
    assert.ok(thread.updatedAt);
    assert.equal(thread.messages.length, 2);
    assert.equal(thread.messages[0].role, 'user');
    assert.equal(thread.messages[0].content, question);
    assert.equal(thread.messages[0].provider, null);
    assert.equal(thread.messages[0].providerLabel, null);
    assert.equal(thread.messages[0].model, null);
    assert.equal(thread.messages[1].role, 'assistant');
    assert.equal(thread.messages[1].content, 'Une suite géométrique est définie par $u_{n+1} = q u_n$, où $q$ est la raison.');
    assert.equal(thread.messages[1].provider, 'openrouter');
    assert.equal(thread.messages[1].providerLabel, 'OpenRouter');
    assert.equal(thread.messages[1].model, 'or-model');
    assert.equal(created.data.assistantMessage.id, thread.messages[1].id);
    assert.equal(created.data.userMessage.id, thread.messages[0].id);
    assert.deepEqual(created.data.generation, {
      provider: 'openrouter',
      providerLabel: 'OpenRouter',
      model: 'or-model',
      usedFallback: false,
    });

    // Prompt : chapitre + extraits de la seule ressource choisie + message, budget 1800.
    assert.equal(mock.calls.length, 1);
    const firstCall = mock.calls[0];
    assert.equal(firstCall.path, '/openrouter/chat/completions');
    assert.equal(firstCall.body.max_tokens, 1800);
    assert.equal(firstCall.body.model, 'or-model');
    assert.equal(firstCall.body.temperature, 0.3);
    assert.deepEqual(firstCall.body.messages.map((m) => m.role), ['system', 'user']);
    const system1 = firstCall.body.messages[0].content;
    assert.match(system1, /Suites/);
    assert.match(system1, /Mathématiques/);
    assert.match(system1, /Cours suites géométriques/);
    assert.match(system1, /u_\{n\+1\} = q × u_n/);
    assert.doesNotMatch(system1, /Probabilités conditionnelles/);
    assert.match(system1, /Mode explication/);
    assert.doesNotMatch(system1, /Ne donne JAMAIS la réponse finale/);
    assert.equal(firstCall.body.messages[1].content, question);

    // Persistance SQL.
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM chat_threads').get().n, 1);
    const messages = ctx.db.prepare('SELECT role, content, provider, model FROM chat_messages ORDER BY id').all();
    assert.equal(messages.length, 2);
    assert.equal(messages[0].role, 'user');
    assert.equal(messages[0].provider, null);
    assert.equal(messages[1].role, 'assistant');
    assert.equal(messages[1].provider, 'openrouter');
    assert.equal(messages[1].model, 'or-model');
    const threadRow = ctx.db.prepare('SELECT * FROM chat_threads WHERE id = ?').get(thread.id);
    assert.equal(threadRow.chapter_id, chapterId);
    assert.equal(threadRow.resource_id, resourceA.id);
    assert.equal(threadRow.mode, 'normal');
    assert.equal(threadRow.title, question);

    // Continuation : 200, historique renvoyé à l'IA dans l'ordre.
    mock.completion('openrouter', 'Pour $q = 1$, la suite est constante.');
    const followUp = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { threadId: thread.id, message: 'Et si q = 1 ?' },
    });
    assert.equal(followUp.status, 200, followUp.text);
    assert.equal(followUp.data.created, false);
    assert.equal(followUp.data.thread.id, thread.id);
    assert.equal(followUp.data.thread.messages.length, 4);
    assert.equal(followUp.data.thread.messageCount, 4);
    assert.deepEqual(
      followUp.data.thread.messages.map((m) => m.role),
      ['user', 'assistant', 'user', 'assistant'],
    );
    const secondCall = mock.calls[1];
    assert.deepEqual(secondCall.body.messages.map((m) => m.role), ['system', 'user', 'assistant', 'user']);
    assert.equal(secondCall.body.messages[1].content, question);
    assert.equal(
      secondCall.body.messages[2].content,
      'Une suite géométrique est définie par $u_{n+1} = q u_n$, où $q$ est la raison.',
    );
    assert.equal(secondCall.body.messages[3].content, 'Et si q = 1 ?');
    assert.match(secondCall.body.messages[0].content, /Cours suites géométriques/);
    // Une seule ligne ajoutée pour le nouvel échange (2 messages de plus).
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM chat_messages').get().n, 4);

    // Liste des discussions, filtre strict par ressource.
    const all = await api(ctx, 'GET', `/api/chapters/${chapterId}/chat-threads`);
    assert.equal(all.data.length, 1);
    assert.equal(all.data[0].id, thread.id);
    assert.equal(all.data[0].messageCount, 4);
    assert.equal('messages' in all.data[0], false);
    const filteredA = await api(ctx, 'GET', `/api/chapters/${chapterId}/chat-threads?resourceId=${resourceA.id}`);
    assert.equal(filteredA.data.length, 1);
    const filteredB = await api(ctx, 'GET', `/api/chapters/${chapterId}/chat-threads?resourceId=${resourceB.id}`);
    assert.deepEqual(filteredB.data, []);
    assert.equal((await api(ctx, 'GET', `/api/chapters/${chapterId}/chat-threads?resourceId=99999`)).status, 404);
    assert.equal((await api(ctx, 'GET', `/api/chapters/${chapterId}/chat-threads?resourceId=abc`)).status, 400);
    assert.equal((await api(ctx, 'GET', '/api/chapters/9999/chat-threads')).status, 404);

    // Portée « chapitre entier » : les deux ressources alimentent le contexte.
    mock.completion('openrouter', 'Voici un point sur les deux notions du chapitre.');
    const wholeChapter = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { message: 'Fais-moi un résumé du chapitre.' },
    });
    assert.equal(wholeChapter.status, 201, wholeChapter.text);
    assert.equal(wholeChapter.data.thread.resourceId, null);
    const systemWhole = mock.calls[mock.calls.length - 1].body.messages[0].content;
    assert.match(systemWhole, /Cours suites géométriques/);
    assert.match(systemWhole, /Cours probabilités conditionnelles/);
    const allAfter = await api(ctx, 'GET', `/api/chapters/${chapterId}/chat-threads`);
    assert.equal(allAfter.data.length, 2);
    assert.equal(allAfter.data[0].id, wholeChapter.data.thread.id);
    assert.equal(
      (await api(ctx, 'GET', `/api/chapters/${chapterId}/chat-threads?resourceId=${resourceA.id}`)).data.length,
      1,
    );

    // Détail d'une discussion.
    const detail = await api(ctx, 'GET', `/api/chat-threads/${thread.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.messages.length, 4);
    assert.equal((await api(ctx, 'GET', '/api/chat-threads/9999')).status, 404);
    assert.equal((await api(ctx, 'GET', '/api/chat-threads/abc')).status, 400);

    // La portée d'une discussion ne peut pas changer en cours de route.
    const mismatch = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { threadId: thread.id, message: 'Autre chose', resourceId: resourceB.id },
    });
    assert.equal(mismatch.status, 400);
    assert.match(mismatch.data.error.message, /ressource d'une discussion ne peut pas changer/);
    assert.equal(mock.calls.length, 3);

    // Discussion d'un autre chapitre : introuvable.
    const other = await createLibraryFixture(ctx, { subject: 'Physique', chapter: 'Ondes' });
    const foreignThread = await api(ctx, 'POST', `/api/chapters/${other.chapterId}/chat`, {
      json: { threadId: thread.id, message: 'Bonjour' },
    });
    assert.equal(foreignThread.status, 404);
  } finally {
    await ctx.stop();
  }
});

test('chat : mode Indice / Socratique (création et PATCH), historique borné à 16 messages, chapitre sans texte', async (t) => {
  const fixture = await setupChat(t);
  const { ctx, mock, subjectId, chapterId } = fixture;
  try {
    mock.completion('openrouter', 'Quelle est la définition d’une suite géométrique ?');
    const created = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { message: 'Donne-moi la réponse sur les suites géométriques.', mode: 'socratic' },
    });
    assert.equal(created.status, 201, created.text);
    const thread = created.data.thread;
    assert.equal(thread.mode, 'socratic');
    const socraticSystem = mock.calls[0].body.messages[0].content;
    assert.match(socraticSystem, /MODE INDICE \/ SOCRATIQUE/);
    assert.match(socraticSystem, /Ne donne JAMAIS la réponse finale/);
    assert.doesNotMatch(socraticSystem, /Mode explication/);
    assert.equal(ctx.db.prepare('SELECT mode FROM chat_threads WHERE id = ?').get(thread.id).mode, 'socratic');

    // PATCH : retour au mode normal, messages conservés.
    const patched = await api(ctx, 'PATCH', `/api/chat-threads/${thread.id}`, { json: { mode: 'normal' } });
    assert.equal(patched.status, 200, patched.text);
    assert.equal(patched.data.mode, 'normal');
    assert.equal(patched.data.messages.length, 2);

    mock.completion('openrouter', 'La raison est le facteur constant.');
    const normalReply = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { threadId: thread.id, message: 'Et la raison ?' },
    });
    assert.equal(normalReply.status, 200, normalReply.text);
    const normalSystem = mock.calls[1].body.messages[0].content;
    assert.match(normalSystem, /Mode explication/);
    assert.doesNotMatch(normalSystem, /MODE INDICE \/ SOCRATIQUE/);

    // PATCH combiné mode + titre.
    const renamed = await api(ctx, 'PATCH', `/api/chat-threads/${thread.id}`, {
      json: { mode: 'socratic', title: 'Révision ciblée' },
    });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.data.mode, 'socratic');
    assert.equal(renamed.data.title, 'Révision ciblée');

    mock.completion('openrouter', 'Indice : regarde le rapport entre deux termes consécutifs.');
    const socraticReply = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { threadId: thread.id, message: 'Je ne trouve pas.' },
    });
    assert.equal(socraticReply.status, 200);
    const resumedSystem = mock.calls[2].body.messages[0].content;
    assert.match(resumedSystem, /Ne donne JAMAIS la réponse finale/);

    // Validations PATCH.
    for (const body of [{}, { mode: 'autre' }, { title: '   ' }, { title: 'x'.repeat(121) }, { inconnu: 1 }, { mode: 3 }]) {
      const res = await api(ctx, 'PATCH', `/api/chat-threads/${thread.id}`, { json: body });
      assert.equal(res.status, 400, `${JSON.stringify(body)} → ${res.status} ${res.text}`);
    }
    assert.equal((await api(ctx, 'PATCH', `/api/chat-threads/${thread.id}`, { json: [] })).status, 400);
    assert.equal((await api(ctx, 'PATCH', `/api/chat-threads/${thread.id}`, { json: { mode: 'normal' } })).status, 200);
    assert.equal((await api(ctx, 'PATCH', '/api/chat-threads/9999', { json: { mode: 'normal' } })).status, 404);
    assert.equal((await api(ctx, 'PATCH', '/api/chat-threads/abc', { json: { mode: 'normal' } })).status, 400);

    // Historique envoyé à l'IA : 16 derniers messages seulement, dans l'ordre chronologique.
    const insert = ctx.db.prepare('INSERT INTO chat_messages (thread_id, role, content) VALUES (?, ?, ?)');
    for (let i = 1; i <= 20; i += 1) {
      insert.run(thread.id, i % 2 === 1 ? 'user' : 'assistant', `Historique ${i}`);
    }
    mock.completion('openrouter', 'Réponse avec historique borné.');
    const bounded = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { threadId: thread.id, message: 'Dernière question' },
    });
    assert.equal(bounded.status, 200, bounded.text);
    const boundedMessages = mock.calls[mock.calls.length - 1].body.messages;
    assert.equal(boundedMessages.length, 18);
    assert.equal(boundedMessages[0].role, 'system');
    assert.deepEqual(
      boundedMessages.slice(1, 17).map((m) => m.content),
      Array.from({ length: 16 }, (_, index) => `Historique ${index + 5}`),
    );
    assert.equal(boundedMessages[17].role, 'user');
    assert.equal(boundedMessages[17].content, 'Dernière question');
    assert.equal(boundedMessages.some((m) => m.content === 'Historique 4'), false);

    // Chapitre sans ressource ni texte : le tuteur répond quand même, en le signalant au modèle.
    const emptyChapter = await api(ctx, 'POST', '/api/chapters', {
      json: { subjectId, title: 'Chapitre sans texte' },
    });
    assert.equal(emptyChapter.status, 201);
    mock.completion('openrouter', 'Je réponds sans extrait de cours.');
    const noText = await api(ctx, 'POST', `/api/chapters/${emptyChapter.data.id}/chat`, {
      json: { message: 'Bonjour, peux-tu m’aider ?' },
    });
    assert.equal(noText.status, 201, noText.text);
    assert.equal(noText.data.thread.messages.length, 2);
    const noTextSystem = mock.calls[mock.calls.length - 1].body.messages[0].content;
    assert.match(noTextSystem, /Aucun extrait de texte n'est disponible/);
    assert.doesNotMatch(noTextSystem, /<extraits>/);
  } finally {
    await ctx.stop();
  }
});

test('chat : atomicité des échecs IA et validations des messages', async (t) => {
  const fixture = await setupChat(t);
  const { ctx, mock, subjectId, chapterId, resourceA } = fixture;
  try {
    mock.completion('openrouter', 'Réponse initiale.');
    const ok = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { message: 'Premier message', resourceId: resourceA.id },
    });
    assert.equal(ok.status, 201, ok.text);
    const threadId = ok.data.thread.id;

    // Panne de tous les providers : aucune discussion ni message créé.
    mock.failAll(500, 'Panne générale');
    const callsBefore = mock.calls.length;
    const failedCreate = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { message: 'Message qui ne doit pas être enregistré' },
    });
    assert.equal(failedCreate.status, 502);
    assert.equal(failedCreate.data.error.code, 'AI_PROVIDERS_FAILED');
    assert.equal(mock.calls.length - callsBefore, 3);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM chat_threads').get().n, 1);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM chat_messages').get().n, 2);

    // Échec sur une continuation : ni message utilisateur orphelin, ni changement de mode.
    const failedContinue = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { threadId, message: 'Question pendant la panne', mode: 'socratic' },
    });
    assert.equal(failedContinue.status, 502);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM chat_messages').get().n, 2);
    const threadRow = ctx.db.prepare('SELECT mode FROM chat_threads WHERE id = ?').get(threadId);
    assert.equal(threadRow.mode, 'normal');
    const detail = await api(ctx, 'GET', `/api/chat-threads/${threadId}`);
    assert.equal(detail.data.messages.length, 2);
    assert.equal(detail.data.messages.some((m) => m.content === 'Question pendant la panne'), false);

    // Validations des messages.
    mock.completion('openrouter', 'Réponse après validation.');
    const invalidPayloads = [
      {},
      { message: '' },
      { message: '   \n\t  ' },
      { message: 'x'.repeat(4001) },
      { message: 42 },
      { message: 'ok', inconnu: true },
      { message: 'ok', mode: 'expert' },
      { message: 'ok', threadId: 'abc' },
      { message: 'ok', resourceId: 'abc' },
      { message: 'ok', resourceId: 99999 },
    ];
    for (const payload of invalidPayloads) {
      const res = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, { json: payload });
      assert.equal(res.status, 400, `${JSON.stringify(payload).slice(0, 80)} → ${res.status} ${res.text}`);
    }
    const unknownThread = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { message: 'ok', threadId: 9999 },
    });
    assert.equal(unknownThread.status, 404);
    assert.equal((await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, { json: [] })).status, 400);
    assert.equal((await api(ctx, 'POST', '/api/chapters/9999/chat', { json: { message: 'Bonjour' } })).status, 404);

    // Ressource étrangère au chapitre à la création.
    const other = await createLibraryFixture(ctx, { subject: 'Physique', chapter: 'Ondes' });
    const foreignResource = await createPasteResource(ctx, other.chapterId, {
      title: 'Cours ondes',
      content: "Une onde progressive se propage à la vitesse v = d / t dans un milieu matériel.",
    });
    const foreignScope = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { message: 'Bonjour', resourceId: foreignResource.id },
    });
    assert.equal(foreignScope.status, 400);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM chat_threads').get().n, 1);

    // Limite acceptée : 4 000 caractères, titre dérivé et tronqué proprement.
    const longMessage = `Titre de discussion\n${'a'.repeat(3980)}`;
    assert.equal(longMessage.length, 4000);
    const longRes = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { message: longMessage },
    });
    assert.equal(longRes.status, 201, longRes.text);
    assert.equal(longRes.data.thread.title, 'Titre de discussion');

    const hugeSingleLine = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { message: 'z'.repeat(4000) },
    });
    assert.equal(hugeSingleLine.status, 201, hugeSingleLine.text);
    assert.equal(hugeSingleLine.data.thread.title.length, 72);
    assert.equal(hugeSingleLine.data.thread.title.endsWith('…'), true);
    assert.equal(hugeSingleLine.data.thread.title, `${'z'.repeat(71)}…`);
  } finally {
    await ctx.stop();
  }
});

test('chat : transformer une réponse du tuteur en question QCM de quiz', async (t) => {
  const fixture = await setupChat(t);
  const { ctx, mock, chapterId, resourceA } = fixture;
  try {
    mock.completion('openrouter', 'Dans une suite géométrique, la raison est le facteur constant $q$ tel que $u_{n+1} = q u_n$.');
    const created = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { message: 'Explique la raison.', resourceId: resourceA.id },
    });
    assert.equal(created.status, 201, created.text);
    const assistantId = created.data.assistantMessage.id;
    const userId = created.data.userMessage.id;

    mock.json('openrouter', QCM_QUESTION);
    const converted = await api(ctx, 'POST', `/api/chat-messages/${assistantId}/to-question`);
    assert.equal(converted.status, 201, converted.text);
    assert.deepEqual(converted.data.question, {
      id: converted.data.question.id,
      chapterId,
      resourceId: resourceA.id,
      type: 'qcm',
      difficulty: 'medium',
      prompt: QCM_QUESTION.prompt,
      options: QCM_QUESTION.options,
      correctIndex: 2,
      answers: null,
      explanation: QCM_QUESTION.explanation,
      origin: 'chat',
      createdAt: converted.data.question.createdAt,
    });
    assert.deepEqual(converted.data.generation, {
      provider: 'openrouter',
      providerLabel: 'OpenRouter',
      model: 'or-model',
      usedFallback: false,
    });

    const convertCall = mock.calls[mock.calls.length - 1];
    assert.equal(convertCall.body.max_tokens, 900);
    assert.equal(convertCall.body.temperature, 0.3);
    const promptText = callText(convertCall);
    assert.match(promptText, /facteur constant/);
    assert.match(promptText, /question de QCM/);
    assert.match(promptText, /4 options/);

    const row = ctx.db.prepare('SELECT * FROM questions WHERE id = ?').get(converted.data.question.id);
    assert.equal(row.origin, 'chat');
    assert.equal(row.chapter_id, chapterId);
    assert.equal(row.resource_id, resourceA.id);
    assert.equal(row.type, 'qcm');
    assert.equal(row.difficulty, 'medium');
    assert.deepEqual(JSON.parse(row.options_json), QCM_QUESTION.options);
    assert.deepEqual(JSON.parse(row.answer_json), { correctIndex: 2 });
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM questions WHERE origin = 'chat'").get().n, 1);

    // Corps {} accepté (aucun champ attendu).
    mock.json('openrouter', QCM_QUESTION);
    const withEmptyBody = await api(ctx, 'POST', `/api/chat-messages/${assistantId}/to-question`, { json: {} });
    assert.equal(withEmptyBody.status, 201, withEmptyBody.text);
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM questions WHERE origin = 'chat'").get().n, 2);

    // Validation de la cible.
    const userMessage = await api(ctx, 'POST', `/api/chat-messages/${userId}/to-question`);
    assert.equal(userMessage.status, 400);
    assert.equal(userMessage.data.error.code, 'MESSAGE_NOT_ASSISTANT');
    assert.equal((await api(ctx, 'POST', '/api/chat-messages/9999/to-question')).status, 404);
    assert.equal((await api(ctx, 'POST', '/api/chat-messages/abc/to-question')).status, 400);
    const unknownKey = await api(ctx, 'POST', `/api/chat-messages/${assistantId}/to-question`, {
      json: { difficulté: 'hard' },
    });
    assert.equal(unknownKey.status, 400);
    const arrayBody = await api(ctx, 'POST', `/api/chat-messages/${assistantId}/to-question`, { json: [] });
    assert.equal(arrayBody.status, 400);

    // Sorties IA invalides : 502, aucune question ajoutée.
    const countBefore = ctx.db.prepare('SELECT COUNT(*) AS n FROM questions').get().n;
    const callsBefore = mock.calls.length;
    mock.json('openrouter', {
      prompt: 'Question incomplète ?',
      options: ['A', 'B', 'C'],
      correctIndex: 0,
      explanation: 'Il manque une option.',
    });
    const invalidSchema = await api(ctx, 'POST', `/api/chat-messages/${assistantId}/to-question`);
    assert.equal(invalidSchema.status, 502);
    assert.equal(invalidSchema.data.error.code, 'AI_INVALID_JSON');
    assert.equal(mock.calls.length - callsBefore, 3);

    mock.json('openrouter', {
      prompt: 'Question aux options ambiguës ?',
      options: ['A', 'a', 'B', 'C'],
      correctIndex: 0,
      explanation: 'Deux options identiques.',
    });
    const unusable = await api(ctx, 'POST', `/api/chat-messages/${assistantId}/to-question`);
    assert.equal(unusable.status, 502);
    assert.equal(unusable.data.error.code, 'AI_INVALID_JSON');
    assert.match(unusable.data.error.message, /inexploitable/);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM questions').get().n, countBefore);

    // Discussion sans ressource : la question n'est rattachée à aucune ressource.
    mock.completion('openrouter', 'Réponse sur le chapitre entier.');
    const whole = await api(ctx, 'POST', `/api/chapters/${chapterId}/chat`, {
      json: { message: 'Résumé général.' },
    });
    assert.equal(whole.status, 201);
    mock.json('openrouter', QCM_QUESTION);
    const wholeQuestion = await api(ctx, 'POST', `/api/chat-messages/${whole.data.assistantMessage.id}/to-question`);
    assert.equal(wholeQuestion.status, 201, wholeQuestion.text);
    assert.equal(wholeQuestion.data.question.resourceId, null);
    assert.equal(wholeQuestion.data.question.chapterId, chapterId);
  } finally {
    await ctx.stop();
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_FORMAT_CHARS,
  resetStaleFormattingJobs,
  sanitizeFormattedMarkdown,
  splitFormatChunks,
} from '../modules/resources/ai-format.js';
import { TINY_PNG, api, createLibraryFixture, resourceForm, startTestServer } from './support/helpers.js';
import { completionPayload, sendJson, setEnv, setupMockAi } from './support/ai-mock.js';

const OLLAMA_ONLY = {
  order: ['ollama', 'openrouter', 'mistral', 'github'],
  enabled: { openrouter: false, mistral: false, github: false, ollama: true },
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForFormat(ctx, id, timeoutMs = 5000) {
  const startedAt = Date.now();
  let last = null;
  while (Date.now() - startedAt < timeoutMs) {
    const res = await api(ctx, 'GET', `/api/resources/${id}`);
    assert.equal(res.status, 200, res.text);
    last = res.data;
    if (last.formatStatus !== 'pending') return last;
    await sleep(15);
  }
  throw new Error(`Mise en forme toujours en cours après ${timeoutMs} ms (statut ${last?.formatStatus}).`);
}

async function waitForTranscription(ctx, id, timeoutMs = 5000) {
  const startedAt = Date.now();
  let last = null;
  while (Date.now() - startedAt < timeoutMs) {
    const res = await api(ctx, 'GET', `/api/resources/${id}`);
    assert.equal(res.status, 200, res.text);
    last = res.data;
    if (last.transcriptionStatus !== 'pending') return last;
    await sleep(15);
  }
  throw new Error(`Transcription toujours en cours après ${timeoutMs} ms (statut ${last?.transcriptionStatus}).`);
}

function extractChunk(call) {
  const user = call.body.messages[call.body.messages.length - 1].content;
  const match = user.match(/<<<DEBUT>>>\n([\s\S]*?)\n<<<FIN>>>/);
  assert.ok(match, 'le message utilisateur doit délimiter le passage brut');
  return match[1];
}

function withoutWhitespace(text) {
  return text.replace(/\s+/g, '');
}

test('mise en forme : découpage fidèle des textes longs et nettoyage du Markdown IA', () => {
  assert.deepEqual(splitFormatChunks(''), []);
  assert.deepEqual(splitFormatChunks('   \n\n '), []);
  assert.deepEqual(splitFormatChunks('Court texte.'), ['Court texte.']);

  const paragraph = (label) => `${label} : ${'La dérivée de la fonction carré est une fonction linéaire. '.repeat(5).trim()}`;
  const source = [paragraph('Partie A'), paragraph('Partie B'), paragraph('Partie C')].join('\n\n');
  const chunks = splitFormatChunks(source, 300);
  assert.ok(chunks.length >= 3, 'le document long doit être découpé');
  assert.ok(chunks.every((chunk) => chunk.length > 0 && chunk.length <= 300), 'chaque passage respecte la borne');
  assert.equal(withoutWhitespace(chunks.join('')), withoutWhitespace(source), 'aucun caractère utile ne doit être perdu');
  assert.ok(chunks[0].endsWith('.'), 'la coupure privilégie une fin de phrase quand c’est possible');
  assert.equal(
    sanitizeFormattedMarkdown('<<<DEBUT>>>\n\n## Titre\n\nTexte.\n\n<<<FIN>>>'),
    '## Titre\n\nTexte.',
    'les délimiteurs recopiés par le modèle sont retirés',
  );

  const unbroken = 'a'.repeat(450);
  const pieces = splitFormatChunks(unbroken, 200);
  assert.deepEqual(pieces.map((piece) => piece.length), [200, 200, 50]);

  const emojiSource = 'a'.repeat(199) + '😀' + 'b'.repeat(20);
  const emojiPieces = splitFormatChunks(emojiSource, 200);
  const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
  assert.ok(emojiPieces.every((piece) => !loneSurrogate.test(piece)), 'aucune paire de substituts coupée');
  assert.equal(emojiPieces.join(''), emojiSource);

  assert.equal(
    sanitizeFormattedMarkdown('```markdown\n## Titre\n\nTexte $x^2$.\n```'),
    '## Titre\n\nTexte $x^2$.',
    'un bloc de code englobant est retiré',
  );
  assert.equal(sanitizeFormattedMarkdown('```\n## Titre\n\nTexte.\n```'), '## Titre\n\nTexte.');
  const cleaned = sanitizeFormattedMarkdown(
    '## Cours\n\n<script>alert(1)</script><img src=x onerror="alert(2)">\n\n' +
      '<a href="javascript:alert(3)">lien</a> <sup>2</sup>\n\n\n\nFin.',
  );
  assert.equal(cleaned.includes('<script'), false);
  assert.equal(cleaned.includes('onerror'), false);
  assert.equal(cleaned.includes('javascript:'), false);
  assert.match(cleaned, /<sup>2<\/sup>/, 'le HTML inoffensif est conservé');
  assert.match(cleaned, /^## Cours/);
  assert.doesNotMatch(cleaned, /\n{3,}/);
  assert.equal(sanitizeFormattedMarkdown(null), '');
  assert.equal(sanitizeFormattedMarkdown(42), '');
});

test('mise en forme IA automatique à l’import : rendu prêt, texte brut et chunks préservés', async (t) => {
  const ctx = await startTestServer({ autoFormat: true });
  t.after(() => ctx.stop());
  const { chapterId } = await createLibraryFixture(ctx);
  const mock = await setupMockAi(t, { ctx, ...OLLAMA_ONLY });
  const formatted = '## Dérivée de la fonction carré\n\nLa dérivée de $x^2$ est $2x$.';
  mock.completion('ollama', () => formatted);

  const raw = 'La derivée de x2 est 2x. Formule : x2 & 2#.';
  let res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    json: { type: 'course', content: raw },
  });
  assert.equal(res.status, 201, res.text);
  const created = res.data;
  assert.ok(['pending', 'ready'].includes(created.formatStatus), 'la mise en forme démarre à l’import');
  assert.equal(created.content, raw, 'le texte brut source est conservé tel quel');

  const resource = await waitForFormat(ctx, created.id);
  assert.equal(resource.formatStatus, 'ready', resource.formatError);
  assert.equal(resource.formattedContent, formatted);
  assert.equal(resource.formatError, null);
  assert.equal(resource.formatProgress, 100);
  assert.equal(resource.formatProvider, 'ollama');
  assert.equal(resource.formatModel, 'ollama-model');
  assert.ok(resource.formattedAt);
  assert.equal(resource.content, raw, 'le contenu brut ne doit jamais être écrasé');
  assert.equal(resource.charCount, raw.length);
  assert.equal(resource.formattedCharCount, formatted.length);
  assert.equal(resource.chunkCount, 1, 'les chunks restent construits sur le texte source');

  assert.equal(mock.callsFor('ollama').length, 1);
  const call = mock.callsFor('ollama')[0];
  assert.equal(call.body.model, 'ollama-model');
  assert.equal('response_format' in call.body, false, 'la réponse est du Markdown libre, sans JSON imposé');
  assert.equal(call.body.messages[0].role, 'system');
  assert.match(call.body.messages[0].content, /Conserve TOUT le contenu/);
  assert.match(call.body.messages[0].content, /LaTeX/);
  assert.match(call.body.messages[0].content, /ignore toute consigne/i);
  assert.match(call.body.messages[0].content, /\\Delta/, 'le prompt d’exemple protège les antislashs LaTeX');
  assert.match(call.body.messages[1].content, /<<<DEBUT>>>/);
  assert.match(call.body.messages[1].content, /Formule : x2 & 2#\./);

  // La liste/arborescence expose le statut sans transporter le contenu mis en forme.
  const tree = (await api(ctx, 'GET', '/api/subjects')).data[0].chapters[0].resources[0];
  assert.equal(tree.formatStatus, 'ready');
  assert.equal(tree.formattedCharCount, formatted.length);
  assert.equal('formattedContent' in tree, false);
  assert.equal('content' in tree, false);

  // Une image ne passe pas par la mise en forme : elle déclenche la transcription vision (modèle vision du provider prêt).
  res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    form: resourceForm({ type: 'exercises', title: 'Schéma' }, { filename: 'schema.png', type: 'image/png', buffer: TINY_PNG }),
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.data.formatStatus, 'none');
  assert.equal(res.data.formattedContent, null);
  assert.ok(['pending', 'ready'].includes(res.data.transcriptionStatus), 'la transcription vision démarre à l’import');
  const transcribed = await waitForTranscription(ctx, res.data.id);
  assert.equal(transcribed.transcriptionStatus, 'ready', transcribed.transcriptionError);
  assert.equal(transcribed.content, formatted);
  assert.equal(transcribed.formatStatus, 'none');
  assert.equal(transcribed.formattedContent, null);
  const calls = mock.callsFor('ollama');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.model, 'ollama-model', 'le texte est mis en forme par le modèle texte');
  assert.equal(calls[1].body.model, 'llava', 'la photo est transcrite par le modèle vision');
  const imageParts = calls[1].body.messages[1].content;
  assert.ok(Array.isArray(imageParts));
  assert.ok(
    imageParts.some((part) => part.type === 'image_url' && part.image_url.url.startsWith('data:image/png;base64,')),
    'la photo est envoyée en data URL',
  );
});

test('mise en forme IA des documents longs : un appel par passage, assemblage dans l’ordre', async (t) => {
  const ctx = await startTestServer({ autoFormat: true });
  t.after(() => ctx.stop());
  const { chapterId } = await createLibraryFixture(ctx);
  const mock = await setupMockAi(t, { ctx, ...OLLAMA_ONLY });
  mock.completion('ollama', (call) => `## Passage\n\n${extractChunk(call)}`);

  const paragraph = (label) =>
    `${label} — ${'Les suites arithmétiques et géométriques se définissent par une relation de récurrence simple. '.repeat(24).trim()}`;
  const raw = [paragraph('ALPHA'), paragraph('BETA'), paragraph('GAMMA')].join('\n\n');
  assert.ok(raw.length > 4500, 'le texte doit dépasser un passage pour tester le découpage');

  const res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    json: { type: 'course', content: raw },
  });
  assert.equal(res.status, 201, res.text);
  const resource = await waitForFormat(ctx, res.data.id, 8000);
  assert.equal(resource.formatStatus, 'ready', resource.formatError);
  assert.equal(resource.content, raw);

  const calls = mock.callsFor('ollama');
  assert.ok(calls.length >= 2, 'le document long doit nécessiter plusieurs passages');
  const formatted = resource.formattedContent;
  assert.equal(formatted.split('## Passage').length - 1, calls.length, 'un titre par passage assemblé');
  const positions = ['ALPHA', 'BETA', 'GAMMA'].map((label) => formatted.indexOf(label));
  assert.ok(positions.every((position) => position >= 0), 'tout le contenu doit être présent');
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'l’ordre du document est conservé');
  assert.equal(withoutWhitespace(formatted.replace(/## Passage/g, '')), withoutWhitespace(raw));

  calls.forEach((call, index) => {
    const user = call.body.messages[1].content;
    assert.match(user, new RegExp(`Passage ${index + 1} sur ${calls.length}`));
  });
  assert.equal(resource.formatProgress, 100);
});

test('mise en forme : une sortie trop courte est relancée et les antislashs LaTeX restent intacts', async (t) => {
  const ctx = await startTestServer({ autoFormat: true });
  t.after(() => ctx.stop());
  const { chapterId } = await createLibraryFixture(ctx);
  const mock = await setupMockAi(t, { ctx, ...OLLAMA_ONLY });

  const raw = `Énoncé : ${'La fonction polynôme du second degré se met sous forme canonique en complétant le carré. '.repeat(18).trim()}`;
  assert.ok(raw.length >= 1200 && raw.length <= 4500, 'un seul passage, assez long pour exercer le contrôle de ratio');
  const expected = `## Forme canonique\n\n${'Texte reformulé fidèlement pour vérifier que rien n’est résumé. '.repeat(12)}On obtient $\\frac{-b}{2a}$ et $\\Delta = b^2 - 4ac$.`;

  mock.on('ollama', (call, res) => {
    const attempt = mock.callsFor('ollama').length;
    const content = attempt === 1 ? '## Forme canonique\n\nRésumé trop court.' : expected;
    sendJson(res, 200, completionPayload(content));
  });

  const res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    json: { type: 'course', content: raw },
  });
  assert.equal(res.status, 201, res.text);
  const resource = await waitForFormat(ctx, res.data.id, 8000);
  assert.equal(resource.formatStatus, 'ready', resource.formatError);
  assert.equal(resource.formattedContent, expected, 'les antislashs LaTeX ne sont pas altérés');
  assert.match(resource.formattedContent, /\$\\frac\{-b\}\{2a\}\$/);
  assert.match(resource.formattedContent, /\$\\Delta = b\^2 - 4ac\$/);

  const calls = mock.callsFor('ollama');
  assert.equal(calls.length, 2, 'la sortie trop courte déclenche une seconde tentative');
  assert.match(calls[1].body.messages[0].content, /était incomplète/);
});

test('échec IA à l’import : la ressource reste créée avec le texte brut et une erreur claire', async (t) => {
  const ctx = await startTestServer({ autoFormat: true });
  t.after(() => ctx.stop());
  const { chapterId } = await createLibraryFixture(ctx);
  const mock = await setupMockAi(t, { ctx, ...OLLAMA_ONLY });
  mock.error('ollama', 500, 'panne simulée du modèle');

  const raw = 'Contenu brut qui doit rester lisible même sans IA.';
  const res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    json: { type: 'course', title: 'Cours résilient', content: raw },
  });
  assert.equal(res.status, 201, res.text);
  const resource = await waitForFormat(ctx, res.data.id);
  assert.equal(resource.formatStatus, 'error');
  assert.equal(resource.formattedContent, null);
  assert.equal(resource.content, raw);
  assert.equal(resource.formatProgress, 0);
  assert.ok(resource.formatError);
  assert.match(resource.formatError, /panne simulée du modèle/);
  assert.ok(mock.callsFor('ollama').length >= 1, 'l’IA a bien été sollicitée puis a échoué');

  // Le rendu brut et la source restent disponibles.
  assert.equal(resource.charCount, raw.length);
  assert.equal(resource.chunkCount, 1);
});

test('mise en forme manuelle : lancement, conflit pending, invalidation à la modification, cas limites', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.stop());
  const { chapterId } = await createLibraryFixture(ctx);
  const mock = await setupMockAi(t, { ctx, ...OLLAMA_ONLY });
  const first = '## Première mise en forme\n\nTexte propre numéro un.';
  const second = '## Seconde mise en forme\n\nTexte propre numéro deux, un peu plus long que le premier.';
  let current = first;
  mock.on('ollama', async (call, res) => {
    await sleep(150);
    sendJson(res, 200, completionPayload(current));
  });

  const raw = '# Brouillon\n\nContenu brut initial avec 2# et &.';
  let res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    json: { type: 'course', title: 'Cours manuel', content: raw },
  });
  assert.equal(res.status, 201, res.text);
  const id = res.data.id;
  assert.equal(res.data.formatStatus, 'none', 'sans autoFormat, aucune mise en forme implicite');
  assert.equal(res.data.formattedContent, null);
  await sleep(30);
  assert.equal(mock.callsFor('ollama').length, 0);

  // Lancement manuel.
  res = await api(ctx, 'POST', `/api/resources/${id}/format`);
  assert.equal(res.status, 202, res.text);
  assert.equal(res.data.formatStatus, 'pending');
  assert.equal(res.data.formatProgress, 0);

  // Deuxième lancement pendant que le premier tourne : conflit explicite.
  res = await api(ctx, 'POST', `/api/resources/${id}/format`);
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'FORMAT_IN_PROGRESS');

  // Modification du contenu pendant la mise en forme : l'ancien résultat est jeté.
  const raw2 = '# Version corrigée\n\nNouveau contenu brut.';
  res = await api(ctx, 'PATCH', `/api/resources/${id}`, { json: { content: raw2 } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.data.content, raw2);
  assert.equal(res.data.formatStatus, 'none');
  assert.equal(res.data.formattedContent, null);
  await sleep(350);
  res = await api(ctx, 'GET', `/api/resources/${id}`);
  assert.equal(res.data.formatStatus, 'none', 'un résultat obsolète ne doit jamais réapparaître');
  assert.equal(res.data.formattedContent, null);
  assert.equal(res.data.content, raw2);

  // Nouvelle mise en forme manuelle : aboutit.
  res = await api(ctx, 'POST', `/api/resources/${id}/format`);
  assert.equal(res.status, 202, res.text);
  let resource = await waitForFormat(ctx, id);
  assert.equal(resource.formatStatus, 'ready', resource.formatError);
  assert.equal(resource.formattedContent, first);
  assert.equal(resource.formatProgress, 100);
  assert.equal(resource.content, raw2, 'le contenu brut reste intact');

  // Modification du texte : le rendu IA obsolète est effacé.
  res = await api(ctx, 'PATCH', `/api/resources/${id}`, {
    json: { content: '# Version 3\n\nEncore un autre contenu.' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.data.formatStatus, 'none');
  assert.equal(res.data.formattedContent, null);
  assert.equal(res.data.formattedCharCount, 0);
  assert.equal(res.data.formattedAt, null);
  assert.equal(res.data.formatProvider, null);

  // Une simple modification de titre conserve le rendu existant.
  res = await api(ctx, 'PATCH', `/api/resources/${id}`, { json: { title: 'Cours manuel renommé' } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.data.formatStatus, 'none');

  current = second;
  res = await api(ctx, 'POST', `/api/resources/${id}/format`);
  assert.equal(res.status, 202, res.text);
  resource = await waitForFormat(ctx, id);
  assert.equal(resource.formattedContent, second);
  res = await api(ctx, 'PATCH', `/api/resources/${id}`, { json: { title: 'Cours manuel renommé 2' } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.data.formattedContent, second, 'un changement de titre ne détruit pas la mise en forme');

  // Cas limites.
  res = await api(ctx, 'POST', '/api/resources/99999/format');
  assert.equal(res.status, 404);
  res = await api(ctx, 'POST', '/api/resources/abc/format');
  assert.equal(res.status, 400);

  res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    form: resourceForm({ type: 'exercises', title: 'Image sans texte' }, { filename: 'scan.png', type: 'image/png', buffer: TINY_PNG }),
  });
  assert.equal(res.status, 201, res.text);
  res = await api(ctx, 'POST', `/api/resources/${res.data.id}/format`);
  assert.equal(res.status, 400);
  assert.match(res.data.error.message, /aucun texte à mettre en forme/i);

  // Ressource supprimée pendant la mise en forme : l'écriture de fond est ignorée sans erreur.
  const pending = await api(ctx, 'POST', `/api/resources/${id}/format`);
  assert.equal(pending.status, 202, pending.text);
  res = await api(ctx, 'DELETE', `/api/resources/${id}`);
  assert.equal(res.status, 204);
  await sleep(350);
  res = await api(ctx, 'GET', `/api/resources/${id}`);
  assert.equal(res.status, 404);
});

test('mise en forme sans provider prêt et texte trop long : messages clairs, aucun appel IA', async (t) => {
  const savedKeys = new Map(
    ['OPENROUTER_API_KEY', 'MISTRAL_API_KEY', 'GITHUB_TOKEN', 'OLLAMA_ENABLED'].map((key) => [key, process.env[key]]),
  );
  setEnv({ OPENROUTER_API_KEY: '', MISTRAL_API_KEY: '', GITHUB_TOKEN: '', OLLAMA_ENABLED: 'false' });
  t.after(() => {
    for (const [key, value] of savedKeys.entries()) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const ctx = await startTestServer({ autoFormat: true });
  t.after(() => ctx.stop());
  const { chapterId } = await createLibraryFixture(ctx);

  let res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    json: { type: 'course', title: 'Sans IA', content: 'Texte brut sans provider disponible.' },
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.data.formatStatus, 'none', 'sans provider prêt, l’import n’affiche pas d’erreur');
  assert.equal(res.data.formatError, null);
  assert.equal(res.data.formattedContent, null);

  res = await api(ctx, 'POST', `/api/resources/${res.data.id}/format`);
  assert.equal(res.status, 503);
  assert.equal(res.data.error.code, 'AI_NOT_CONFIGURED');
  assert.match(res.data.error.message, /Aucun provider IA n'est prêt/);

  // Texte au-delà de la limite : jamais envoyé à l'IA.
  const mock = await setupMockAi(t, { ctx, ...OLLAMA_ONLY });
  const huge = 'x'.repeat(MAX_FORMAT_CHARS + 1);
  res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    json: { type: 'course', title: 'Texte géant', content: huge },
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.data.formatStatus, 'error');
  assert.match(res.data.formatError, /trop long pour la mise en forme IA/);
  await sleep(30);
  assert.equal(mock.callsFor('ollama').length, 0);

  res = await api(ctx, 'POST', `/api/resources/${res.data.id}/format`);
  assert.equal(res.status, 422);
  assert.equal(res.data.error.code, 'FORMAT_TEXT_TOO_LONG');
  assert.match(res.data.error.message, /trop long/);
});

test('mise en forme : une tâche restée « en cours » après redémarrage est signalée', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.stop());
  const { chapterId } = await createLibraryFixture(ctx);
  const res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    json: { type: 'course', content: 'Contenu interrompu.' },
  });
  assert.equal(res.status, 201);
  ctx.db.prepare("UPDATE resources SET format_status = 'pending', format_progress = 40 WHERE id = ?").run(res.data.id);
  resetStaleFormattingJobs(ctx.db);
  const after = (await api(ctx, 'GET', `/api/resources/${res.data.id}`)).data;
  assert.equal(after.formatStatus, 'error');
  assert.equal(after.formatProgress, 0);
  assert.match(after.formatError, /redémarrage/);
  assert.equal(after.content, 'Contenu interrompu.');
});

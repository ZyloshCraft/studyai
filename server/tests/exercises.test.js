import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  TINY_PNG,
  api,
  createLibraryFixture,
  createPasteResource,
  resourceForm,
  startTestServer,
} from './support/helpers.js';
import { callText, setupMockAi } from './support/ai-mock.js';
import { normalizeFocusErrors, sanitizeGrading } from '../modules/exercises/exercises.service.js';
import { removeStoredFilesIfUnused } from '../modules/resources/stored-files.js';

const COURSE_TEXT = `# Suites géométriques

Une suite (u_n) est géométrique lorsqu'il existe un réel q non nul tel que u_{n+1} = q × u_n. Le réel q s'appelle la raison de la suite.

Le terme général est u_n = u_0 × q^n.`;

const EXERCISE_PAYLOAD = {
  title: 'Étude d’une suite géométrique',
  statement:
    'On considère la suite $(u_n)$ définie par $u_0 = 2$ et $u_{n+1} = 3u_n$ pour tout $n \\in \\mathbb{N}$.\n\n1. Calculer $u_1$ et $u_2$.\n2. Déterminer l’expression de $u_n$ en fonction de $n$.',
};

const SIMILAR_PAYLOAD = {
  title: 'Nouvel exercice ciblé',
  statement:
    'Soit la suite $(v_n)$ définie par $v_0 = 5$ et $v_{n+1} = -2v_n$ pour tout entier naturel $n$.\n\n1. Calculer $v_1$, $v_2$ et $v_3$.\n2. Justifier que $(v_n)$ est géométrique et préciser sa raison.',
};

function gradingPayload(overrides = {}) {
  return {
    grade: 15,
    bareme: [
      { critere: 'Calcul de u_1 et u_2', points: 6, attribues: 6, commentaire: 'Calculs exacts.' },
      { critere: 'Formule générale', points: 8, attribues: 5, commentaire: 'Raison correcte mais exposant erroné.' },
      { critere: 'Rédaction et justification', points: 6, attribues: 4, commentaire: 'Justification incomplète.' },
    ],
    pointsJustes: ['u_1 = 6', 'Reconnaissance du modèle géométrique'],
    erreurs: [
      { type: 'erreur', description: 'Confusion entre raison et différence', conseil: 'Relire la définition de la raison.' },
      { type: 'oubli', description: 'Oubli de préciser q ≠ 0', conseil: 'Écrire l’hypothèse sur la raison.' },
    ],
    methodeAttendue: '1. Identifier $u_0$ et $q$.\n2. Appliquer $u_n = u_0 q^n$.',
    corrige: 'On a $u_0 = 2$ et $q = 3$, donc $u_n = 2 \\times 3^n$.',
    ...overrides,
  };
}

function updateAiSettings(ctx, mutate) {
  const row = ctx.db.prepare("SELECT value FROM settings WHERE key = 'ai'").get();
  const settings = JSON.parse(row.value);
  mutate(settings);
  ctx.db.prepare("UPDATE settings SET value = ? WHERE key = 'ai'").run(JSON.stringify(settings));
}

function imageForm({ answerText, image } = {}) {
  const form = new FormData();
  if (answerText !== undefined) form.append('answerText', answerText);
  if (image) {
    form.append(
      image.field ?? 'image',
      new Blob([image.buffer], { type: image.type ?? 'image/png' }),
      image.filename ?? 'brouillon.png',
    );
  }
  return form;
}

function listUploadFiles(ctx) {
  return fs.readdirSync(ctx.uploadsDir).sort();
}

async function setupExercises(t, options = {}) {
  const ctx = await startTestServer();
  const mock = await setupMockAi(t, { ctx, ...options });
  try {
    const { subjectId, chapterId } = await createLibraryFixture(ctx);
    const resource = await createPasteResource(ctx, chapterId, {
      title: 'Cours suites géométriques',
      content: COURSE_TEXT,
    });
    return { ctx, mock, subjectId, chapterId, resource };
  } catch (error) {
    await ctx.stop();
    throw error;
  }
}

async function createExercise(fixture, payload = EXERCISE_PAYLOAD, body = { difficulty: 'medium', resourceIds: [fixture.resource.id] }) {
  fixture.mock.json('openrouter', payload);
  const res = await api(fixture.ctx, 'POST', `/api/chapters/${fixture.chapterId}/exercises`, { json: body });
  assert.equal(res.status, 201, res.text);
  return res.data;
}

test('exercices : génération inédite, lecture, liste et validations', async (t) => {
  const fixture = await setupExercises(t);
  const { ctx, mock, subjectId, chapterId, resource } = fixture;
  try {
    mock.json('openrouter', EXERCISE_PAYLOAD);
    const created = await api(ctx, 'POST', `/api/chapters/${chapterId}/exercises`, {
      json: { difficulty: 'medium', resourceIds: [resource.id] },
    });
    assert.equal(created.status, 201, created.text);
    const exercise = created.data;
    assert.equal(exercise.title, EXERCISE_PAYLOAD.title);
    assert.equal(exercise.statement, EXERCISE_PAYLOAD.statement);
    assert.equal(exercise.difficulty, 'medium');
    assert.equal(exercise.origin, 'ai');
    assert.equal(exercise.chapterId, chapterId);
    assert.equal(exercise.resourceId, resource.id);
    assert.equal(exercise.parentExerciseId, null);
    assert.equal(exercise.submissionsCount, 0);
    assert.equal(exercise.latestSubmission, null);
    assert.deepEqual(exercise.submissions, []);
    assert.deepEqual(exercise.generation, {
      provider: 'openrouter',
      providerLabel: 'OpenRouter',
      model: 'or-model',
      usedFallback: false,
    });

    assert.equal(mock.calls.length, 1);
    const call = mock.calls[0];
    assert.equal(call.body.temperature, 0.1);
    assert.equal(call.body.max_tokens, 4000);
    const promptText = callText(call);
    assert.match(promptText, /niveau moyen/);
    assert.match(promptText, /Cours suites géométriques/);
    assert.match(promptText, /relation de récurrence|u_\{n\+1\}/);
    assert.match(promptText, /exercice inédit/);

    const row = ctx.db.prepare('SELECT * FROM exercises WHERE id = ?').get(exercise.id);
    assert.equal(row.origin, 'ai');
    assert.equal(row.difficulty, 'medium');
    assert.equal(row.chapter_id, chapterId);
    assert.equal(row.resource_id, resource.id);

    const list = await api(ctx, 'GET', `/api/chapters/${chapterId}/exercises`);
    assert.equal(list.status, 200);
    assert.equal(list.data.length, 1);
    assert.equal(list.data[0].id, exercise.id);
    assert.equal(list.data[0].submissionsCount, 0);
    assert.equal(list.data[0].latestSubmission, null);
    assert.equal('submissions' in list.data[0], false);

    const detail = await api(ctx, 'GET', `/api/exercises/${exercise.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.statement, EXERCISE_PAYLOAD.statement);
    assert.deepEqual(detail.data.submissions, []);

    // Validation des entrées.
    const invalidBodies = [
      {},
      { difficulty: 'expert' },
      { difficulty: 'easy', resourceIds: [] },
      { difficulty: 'easy', resourceIds: 'tous' },
      { difficulty: 'easy', resourceIds: [99999] },
      { difficulty: 'easy', inconnu: 1 },
    ];
    for (const body of invalidBodies) {
      const res = await api(ctx, 'POST', `/api/chapters/${chapterId}/exercises`, { json: body });
      assert.equal(res.status, 400, `${JSON.stringify(body)} → ${res.status} ${res.text}`);
    }
    assert.equal((await api(ctx, 'POST', '/api/chapters/9999/exercises', { json: { difficulty: 'easy' } })).status, 404);
    assert.equal((await api(ctx, 'GET', '/api/chapters/9999/exercises')).status, 404);
    assert.equal((await api(ctx, 'GET', '/api/exercises/9999')).status, 404);
    assert.equal((await api(ctx, 'GET', '/api/exercises/abc')).status, 400);

    // Chapitre sans ressource → 422 NO_RESOURCES.
    const emptyChapterRes = await api(ctx, 'POST', '/api/chapters', {
      json: { subjectId, title: 'Chapitre vide' },
    });
    assert.equal(emptyChapterRes.status, 201);
    const emptyChapterId = emptyChapterRes.data.id;
    const noResources = await api(ctx, 'POST', `/api/chapters/${emptyChapterId}/exercises`, {
      json: { difficulty: 'easy' },
    });
    assert.equal(noResources.status, 422);
    assert.equal(noResources.data.error.code, 'NO_RESOURCES');

    // Ressource image sans texte → 422 NO_TEXT, sans appel IA.
    const imageResource = await api(ctx, 'POST', `/api/chapters/${emptyChapterId}/resources`, {
      form: resourceForm({ title: 'Schéma', type: 'course' }, { buffer: TINY_PNG, filename: 'schema.png', type: 'image/png' }),
    });
    assert.equal(imageResource.status, 201, imageResource.text);
    const callsBefore = mock.calls.length;
    const noText = await api(ctx, 'POST', `/api/chapters/${emptyChapterId}/exercises`, {
      json: { difficulty: 'easy', resourceIds: [imageResource.data.id] },
    });
    assert.equal(noText.status, 422);
    assert.equal(noText.data.error.code, 'NO_TEXT');
    assert.equal(mock.calls.length, callsBefore);

    // Sortie IA invalide : 502 et aucune persistance.
    const countBefore = ctx.db.prepare('SELECT COUNT(*) AS n FROM exercises').get().n;
    mock.completion('openrouter', 'Voici un exercice sans JSON.');
    const invalid = await api(ctx, 'POST', `/api/chapters/${chapterId}/exercises`, {
      json: { difficulty: 'easy' },
    });
    assert.equal(invalid.status, 502);
    assert.equal(invalid.data.error.code, 'AI_INVALID_JSON');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM exercises').get().n, countBefore);
  } finally {
    await ctx.stop();
  }
});

test('exercices : correction IA en texte, barème détaillé et XP unique par exercice', async (t) => {
  const fixture = await setupExercises(t);
  const { ctx, mock, chapterId } = fixture;
  try {
    const exercise = await createExercise(fixture);

    mock.json('openrouter', gradingPayload());
    const first = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, {
      json: { answerText: '  $u_1 = 6$, $u_2 = 18$ et $u_n = 2 \\times 3^n$ pour tout $n$.  ' },
    });
    assert.equal(first.status, 201, first.text);
    const { submission, xpEarned, gamification, generation } = first.data;
    assert.equal(submission.exerciseId, exercise.id);
    assert.equal(submission.answerText, '$u_1 = 6$, $u_2 = 18$ et $u_n = 2 \\times 3^n$ pour tout $n$.');
    assert.equal(submission.hasImage, false);
    assert.equal(submission.imageUrl, null);
    assert.equal(submission.grade, 15);
    assert.deepEqual(submission.grading, gradingPayload());
    assert.equal(submission.provider, 'openrouter');
    assert.equal(submission.providerLabel, 'OpenRouter');
    assert.equal(submission.model, 'or-model');
    assert.equal(xpEarned, 30);
    assert.equal(gamification.totalXp, 30);
    assert.equal(gamification.todayXp, 30);
    assert.deepEqual(generation, {
      provider: 'openrouter',
      providerLabel: 'OpenRouter',
      model: 'or-model',
      usedFallback: false,
    });

    const call = mock.calls[mock.calls.length - 1];
    assert.equal(call.body.temperature, 0.1);
    assert.equal(call.body.max_tokens, 4000);
    const promptText = callText(call);
    assert.match(promptText, /Étude d’une suite géométrique|u_0 = 2/);
    assert.match(promptText, /u_1 = 6/);
    assert.match(promptText, /barème/i);

    const dbRow = ctx.db.prepare('SELECT * FROM exercise_submissions WHERE id = ?').get(submission.id);
    assert.equal(dbRow.grade, 15);
    assert.equal(dbRow.provider, 'openrouter');
    assert.equal(dbRow.model, 'or-model');
    assert.equal(dbRow.answer_image, null);
    assert.deepEqual(JSON.parse(dbRow.grading_json), gradingPayload());
    const xpRows = ctx.db.prepare('SELECT action, xp, source_type, source_id FROM xp_events ORDER BY id').all();
    assert.equal(xpRows.length, 1);
    assert.equal(xpRows[0].action, 'exercise_corrected');
    assert.equal(xpRows[0].xp, 30);
    assert.equal(xpRows[0].source_type, 'exercise');
    assert.equal(xpRows[0].source_id, exercise.id);

    // Deuxième copie du même exercice : corrigée mais sans nouvel XP.
    mock.json(
      'openrouter',
      gradingPayload({
        grade: 20,
        bareme: [
          { critere: 'Calcul de u_1 et u_2', points: 6, attribues: 6, commentaire: 'Exact.' },
          { critere: 'Formule générale', points: 8, attribues: 8, commentaire: 'Exacte.' },
          { critere: 'Rédaction et justification', points: 6, attribues: 6, commentaire: 'Parfaite.' },
        ],
        erreurs: [],
      }),
    );
    const second = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, {
      json: { answerText: 'Copie refaite entièrement.' },
    });
    assert.equal(second.status, 201, second.text);
    assert.equal(second.data.submission.grade, 20);
    assert.equal(second.data.submission.grading.bareme[1].attribues, 8);
    assert.deepEqual(second.data.submission.grading.erreurs, []);
    assert.equal(second.data.xpEarned, 0);
    assert.equal(second.data.gamification.totalXp, 30);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM xp_events').get().n, 1);

    // Relecture : copies les plus récentes d'abord, dernier corrigé mis en avant.
    const detail = await api(ctx, 'GET', `/api/exercises/${exercise.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.submissions.length, 2);
    assert.equal(detail.data.submissions[0].id, second.data.submission.id);
    assert.equal(detail.data.submissions[0].grade, 20);
    assert.equal(detail.data.submissions[1].id, submission.id);
    assert.equal(detail.data.submissions[1].grade, 15);
    assert.equal(detail.data.submissionsCount, 2);
    assert.equal(detail.data.latestSubmission.id, second.data.submission.id);
    assert.equal(detail.data.latestSubmission.grade, 20);

    const list = await api(ctx, 'GET', `/api/chapters/${chapterId}/exercises`);
    assert.equal(list.data[0].submissionsCount, 2);
    assert.equal(list.data[0].latestSubmission.id, second.data.submission.id);
    assert.equal(list.data[0].latestSubmission.grade, 20);

    // Validations de la copie.
    const invalidSubmissions = [
      {},
      { answerText: '   ' },
      { answerText: 42 },
      { answerText: 'a'.repeat(12_001) },
      { answerText: 'ok', extra: true },
    ];
    for (const body of invalidSubmissions) {
      const res = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, { json: body });
      assert.equal(res.status, 400, `${JSON.stringify(body).slice(0, 60)} → ${res.status} ${res.text}`);
    }
    assert.equal(
      (await api(ctx, 'POST', '/api/exercises/9999/submissions', { json: { answerText: 'ok' } })).status,
      404,
    );
    assert.equal(
      (await api(ctx, 'POST', '/api/exercises/abc/submissions', { json: { answerText: 'ok' } })).status,
      400,
    );
    const noBody = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, { json: [] });
    assert.equal(noBody.status, 400);

    // JSON invalide, puis JSON hors schéma (note > 20) : 502 et aucune copie enregistrée.
    const submissionsBefore = ctx.db.prepare('SELECT COUNT(*) AS n FROM exercise_submissions').get().n;
    mock.completion('openrouter', 'Pas de JSON ici.');
    const invalidJson = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, {
      json: { answerText: 'Copie test invalide.' },
    });
    assert.equal(invalidJson.status, 502);
    assert.equal(invalidJson.data.error.code, 'AI_INVALID_JSON');
    mock.json('openrouter', gradingPayload({ grade: 25 }));
    const invalidGrade = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, {
      json: { answerText: 'Copie test note hors barème.' },
    });
    assert.equal(invalidGrade.status, 502);
    assert.equal(invalidGrade.data.error.code, 'AI_INVALID_JSON');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM exercise_submissions').get().n, submissionsBefore);

    // Nettoyage défensif du barème (fonction pure).
    const sanitized = sanitizeGrading({
      grade: '18',
      bareme: [{ critere: 'Critère unique', points: 10, attribues: 12, commentaire: '' }],
      pointsJustes: ['ok', '   '],
      erreurs: [{ type: 'inconnu', description: 'd', conseil: 'c' }],
      methodeAttendue: 'm',
      corrige: 'c',
    });
    assert.deepEqual(sanitized, {
      grade: 18,
      grading: {
        grade: 18,
        bareme: [{ critere: 'Critère unique', points: 10, attribues: 10, commentaire: '' }],
        pointsJustes: ['ok'],
        erreurs: [{ type: 'erreur', description: 'd', conseil: 'c' }],
        methodeAttendue: 'm',
        corrige: 'c',
      },
    });
    const fallbackGrade = sanitizeGrading({
      grade: 'abc',
      bareme: [
        { critere: 'A', points: 10, attribues: 4, commentaire: '' },
        { critere: 'B', points: 10, attribues: 7.256, commentaire: '' },
      ],
      pointsJustes: [],
      erreurs: [],
      methodeAttendue: 'm',
      corrige: 'c',
    });
    assert.equal(fallbackGrade.grade, 11.26);
    assert.equal(fallbackGrade.grading.bareme[1].attribues, 7.26);
    assert.throws(() => sanitizeGrading(null), /inexploitable/);
    assert.throws(() => sanitizeGrading({ bareme: [] }), /aucun critère/);
    assert.throws(
      () =>
        sanitizeGrading({
          grade: 10,
          bareme: [{ critere: 'A', points: 10, attribues: 5, commentaire: '' }],
          pointsJustes: [],
          erreurs: [],
          methodeAttendue: '',
          corrige: 'c',
        }),
      /incomplète/,
    );
  } finally {
    await ctx.stop();
  }
});

test('exercices : photo de brouillon (vision), image servie en ligne et nettoyage à la suppression du chapitre', async (t) => {
  const fixture = await setupExercises(t);
  const { ctx, mock, chapterId } = fixture;
  try {
    const exercise = await createExercise(fixture);
    mock.json('openrouter', gradingPayload());

    const form = imageForm({
      answerText: 'Voir la photo de mon brouillon.',
      image: { buffer: TINY_PNG, filename: 'brouillon.png', type: 'image/png' },
    });
    const res = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, { form });
    assert.equal(res.status, 201, res.text);
    const submission = res.data.submission;
    assert.equal(submission.hasImage, true);
    assert.equal(submission.imageUrl, `/api/exercise-submissions/${submission.id}/image`);
    assert.equal(submission.answerText, 'Voir la photo de mon brouillon.');
    assert.equal(submission.grade, 15);
    assert.equal(res.data.xpEarned, 30);

    // Appel vision : modèle vision, image en data URL dans le message utilisateur.
    const call = mock.calls[mock.calls.length - 1];
    assert.equal(call.body.model, 'or-vision');
    assert.equal(call.body.max_tokens, 4000);
    const userMessage = call.body.messages[1];
    assert.ok(Array.isArray(userMessage.content));
    const textPart = userMessage.content.find((part) => part.type === 'text');
    const imagePart = userMessage.content.find((part) => part.type === 'image_url');
    assert.ok(textPart && imagePart);
    assert.match(textPart.text, /photo de brouillon/i);
    assert.match(textPart.text, /Voir la photo de mon brouillon/);
    assert.equal(imagePart.image_url.url, `data:image/png;base64,${TINY_PNG.toString('base64')}`);

    const dbRow = ctx.db.prepare('SELECT answer_image FROM exercise_submissions WHERE id = ?').get(submission.id);
    assert.match(dbRow.answer_image, /^[0-9a-f-]{36}\.png$/);
    const storedPath = path.join(ctx.uploadsDir, dbRow.answer_image);
    assert.equal(fs.existsSync(storedPath), true);
    assert.deepEqual(fs.readFileSync(storedPath), TINY_PNG);

    // Image servie en ligne (octets identiques, type PNG, nosniff).
    const imageRes = await fetch(`${ctx.baseUrl}${submission.imageUrl}`);
    assert.equal(imageRes.status, 200);
    assert.equal(imageRes.headers.get('content-type'), 'image/png');
    assert.equal(imageRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(imageRes.headers.get('content-length'), String(TINY_PNG.length));
    const imageBytes = Buffer.from(await imageRes.arrayBuffer());
    assert.deepEqual(imageBytes, TINY_PNG);

    // Une copie texte n'a pas d'image associée.
    mock.json('openrouter', gradingPayload());
    const textOnly = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, {
      json: { answerText: 'Réponse sans photo.' },
    });
    assert.equal(textOnly.status, 201, textOnly.text);
    assert.equal(textOnly.data.submission.hasImage, false);
    assert.equal(textOnly.data.submission.imageUrl, null);
    assert.equal(textOnly.data.xpEarned, 0);
    assert.equal((await fetch(`${ctx.baseUrl}/api/exercise-submissions/${textOnly.data.submission.id}/image`)).status, 404);
    assert.equal((await api(ctx, 'GET', '/api/exercise-submissions/9999/image')).status, 404);
    assert.equal((await api(ctx, 'GET', '/api/exercise-submissions/abc/image')).status, 400);

    // Uploads invalides.
    const filesBefore = listUploadFiles(ctx);
    const callsBefore = mock.calls.length;

    const wrongField = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, {
      form: imageForm({
        answerText: 'Mauvais champ',
        image: { field: 'photo', buffer: TINY_PNG, filename: 'brouillon.png' },
      }),
    });
    assert.equal(wrongField.status, 400);
    assert.equal(wrongField.data.error.code, 'UPLOAD_FIELD_INVALID');
    assert.match(wrongField.data.error.message, /image/);

    const pdfFile = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, {
      form: imageForm({
        image: { buffer: Buffer.from('%PDF-1.4\n%test\n'), filename: 'copie.pdf', type: 'application/pdf' },
      }),
    });
    assert.equal(pdfFile.status, 415);
    assert.equal(pdfFile.data.error.code, 'UNSUPPORTED_IMAGE');

    const mismatch = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, {
      form: imageForm({
        image: { buffer: Buffer.from('pas un png'), filename: 'faux.png', type: 'image/png' },
      }),
    });
    assert.equal(mismatch.status, 422);
    assert.equal(mismatch.data.error.code, 'FILE_CONTENT_MISMATCH');

    const emptyFile = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, {
      form: imageForm({
        image: { buffer: Buffer.alloc(0), filename: 'vide.png', type: 'image/png' },
      }),
    });
    assert.equal(emptyFile.status, 400);
    assert.match(emptyFile.data.error.message, /vide/);

    // Aucun de ces refus n'a appelé l'IA ni écrit de fichier.
    assert.equal(mock.calls.length, callsBefore);
    assert.deepEqual(listUploadFiles(ctx), filesBefore);

    // Suppression du chapitre : tout part dans la corbeille (accès coupé, photo conservée).
    const deleted = await api(ctx, 'DELETE', `/api/chapters/${chapterId}`);
    assert.equal(deleted.status, 204);
    assert.equal((await api(ctx, 'GET', `/api/exercises/${exercise.id}`)).status, 404);
    assert.equal((await api(ctx, 'GET', submission.imageUrl)).status, 404);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM exercises').get().n, 1);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM exercise_submissions').get().n, 2);
    assert.equal(fs.existsSync(storedPath), true);
    assert.equal(listUploadFiles(ctx).includes(dbRow.answer_image), true);

    // Purge définitive du chapitre : cascade + photo supprimée du disque.
    const purged = await api(ctx, 'DELETE', `/api/trash/chapter/${chapterId}`);
    assert.equal(purged.status, 204);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM exercises').get().n, 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM exercise_submissions').get().n, 0);
    assert.equal(fs.existsSync(storedPath), false);
    assert.deepEqual(listUploadFiles(ctx), []);
  } finally {
    await ctx.stop();
  }
});

test('exercices : VISION_UNAVAILABLE, échec IA sans fichier orphelin et rollback transactionnel', async (t) => {
  const fixture = await setupExercises(t, {
    enabled: { mistral: false, github: false },
    models: { openrouterVision: '' },
  });
  const { ctx, mock } = fixture;
  try {
    const exercise = await createExercise(fixture);
    const filesBefore = listUploadFiles(ctx);

    // Sans modèle vision configuré : refus net avant tout appel IA.
    const callsBefore = mock.calls.length;
    const noVision = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, {
      form: imageForm({ image: { buffer: TINY_PNG, filename: 'brouillon.png' } }),
    });
    assert.equal(noVision.status, 503);
    assert.equal(noVision.data.error.code, 'VISION_UNAVAILABLE');
    assert.match(noVision.data.error.message, /modèle vision/);
    assert.equal(mock.calls.length, callsBefore);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM exercise_submissions').get().n, 0);
    assert.deepEqual(listUploadFiles(ctx), filesBefore);

    // Activation d'un modèle vision : l'échec IA ne doit laisser ni copie ni fichier.
    updateAiSettings(ctx, (settings) => {
      settings.providers.openrouter.visionModel = 'or-vision';
    });
    mock.completion('openrouter', 'Correction illisible sans JSON.');
    const aiFailure = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, {
      form: imageForm({
        answerText: 'Photo seule',
        image: { buffer: TINY_PNG, filename: 'brouillon.png' },
      }),
    });
    assert.equal(aiFailure.status, 502);
    assert.equal(aiFailure.data.error.code, 'AI_INVALID_JSON');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM exercise_submissions').get().n, 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM xp_events').get().n, 0);
    assert.deepEqual(listUploadFiles(ctx), filesBefore);

    // Échec de la transaction APRÈS écriture du fichier : le fichier doit être supprimé.
    mock.json('openrouter', gradingPayload());
    ctx.db.exec(`
      CREATE TRIGGER test_fail_submission
      BEFORE INSERT ON exercise_submissions
      WHEN NEW.answer_text = 'TRIGGER_FAIL'
      BEGIN
        SELECT RAISE(ABORT, 'echec simule');
      END;
    `);
    const rolledBack = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, {
      form: imageForm({
        answerText: 'TRIGGER_FAIL',
        image: { buffer: TINY_PNG, filename: 'brouillon.png' },
      }),
    });
    assert.equal(rolledBack.status, 500);
    assert.equal(rolledBack.data.error.code, 'INTERNAL_ERROR');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM exercise_submissions').get().n, 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM xp_events').get().n, 0);
    assert.deepEqual(listUploadFiles(ctx), filesBefore);
    ctx.db.exec('DROP TRIGGER test_fail_submission;');

    // Photo seule (sans texte) : acceptée, réponse vide conservée.
    const photoOnly = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, {
      form: imageForm({ image: { buffer: TINY_PNG, filename: 'brouillon.png' } }),
    });
    assert.equal(photoOnly.status, 201, photoOnly.text);
    assert.equal(photoOnly.data.submission.answerText, '');
    assert.equal(photoOnly.data.submission.hasImage, true);
    assert.equal(photoOnly.data.submission.grade, 15);
    assert.equal(photoOnly.data.xpEarned, 30);
    assert.equal(listUploadFiles(ctx).length, filesBefore.length + 1);
  } finally {
    await ctx.stop();
  }
});

test('exercices : exercice similaire ciblé sur les erreurs (fournies ou issues du dernier corrigé)', async (t) => {
  const fixture = await setupExercises(t);
  const { ctx, mock } = fixture;
  try {
    const parent = await createExercise(fixture, EXERCISE_PAYLOAD, {
      difficulty: 'easy',
      resourceIds: [fixture.resource.id],
    });

    // Correction avec deux erreurs, pour tester le fallback quand focusErrors est omis.
    mock.json(
      'openrouter',
      gradingPayload({
        erreurs: [
          { type: 'erreur', description: 'Confusion entre raison et différence', conseil: 'Relire la définition.' },
          { type: 'oubli', description: 'Oubli de préciser q ≠ 0', conseil: 'Écrire l’hypothèse.' },
        ],
      }),
    );
    const graded = await api(ctx, 'POST', `/api/exercises/${parent.id}/submissions`, {
      json: { answerText: 'Copie contenant les deux erreurs.' },
    });
    assert.equal(graded.status, 201, graded.text);

    // 1) focusErrors en texte multiligne.
    mock.json('openrouter', SIMILAR_PAYLOAD);
    const similarText = await api(ctx, 'POST', `/api/exercises/${parent.id}/similar`, {
      json: { focusErrors: 'Confusion entre raison et différence\nOubli du domaine de validité' },
    });
    assert.equal(similarText.status, 201, similarText.text);
    assert.equal(similarText.data.origin, 'similar');
    assert.equal(similarText.data.parentExerciseId, parent.id);
    assert.equal(similarText.data.difficulty, 'easy');
    assert.equal(similarText.data.resourceId, fixture.resource.id);
    assert.equal(similarText.data.title, SIMILAR_PAYLOAD.title);
    assert.equal(similarText.data.statement, SIMILAR_PAYLOAD.statement);
    assert.equal(similarText.data.submissionsCount, 0);
    assert.equal(similarText.data.generation.provider, 'openrouter');
    const callText1 = callText(mock.calls[mock.calls.length - 1]);
    assert.match(callText1, /Confusion entre raison et différence/);
    assert.match(callText1, /Oubli du domaine de validité/);
    assert.match(callText1, /u_0 = 2/);
    assert.match(callText1, /Cours suites géométriques/);
    assert.match(callText1, /niveau facile/);
    const row = ctx.db.prepare('SELECT * FROM exercises WHERE id = ?').get(similarText.data.id);
    assert.equal(row.origin, 'similar');
    assert.equal(row.parent_exercise_id, parent.id);
    assert.equal(row.difficulty, 'easy');
    const call1 = mock.calls[mock.calls.length - 1];
    assert.equal(call1.body.temperature, 0.1);
    assert.equal(call1.body.max_tokens, 4000);

    // 2) focusErrors en liste.
    mock.json('openrouter', SIMILAR_PAYLOAD);
    const similarList = await api(ctx, 'POST', `/api/exercises/${parent.id}/similar`, {
      json: { focusErrors: ['Erreur A sur les signes', 'Erreur B sur les unités'] },
    });
    assert.equal(similarList.status, 201, similarList.text);
    const callText2 = callText(mock.calls[mock.calls.length - 1]);
    assert.match(callText2, /1\. Erreur A sur les signes/);
    assert.match(callText2, /2\. Erreur B sur les unités/);

    // 3) focusErrors omis (ou vide) : reprise des erreurs du dernier corrigé.
    mock.json('openrouter', SIMILAR_PAYLOAD);
    const fallbackRes = await api(ctx, 'POST', `/api/exercises/${parent.id}/similar`);
    assert.equal(fallbackRes.status, 201, fallbackRes.text);
    const callText3 = callText(mock.calls[mock.calls.length - 1]);
    assert.match(callText3, /Erreur : Confusion entre raison et différence/);
    assert.match(callText3, /Conseil : Relire la définition\./);
    assert.match(callText3, /Oubli : Oubli de préciser q ≠ 0/);

    // Validations.
    const invalidBodies = [
      { focusErrors: 42 },
      { focusErrors: Array.from({ length: 11 }, (_, i) => `Erreur ${i}`) },
      { focusErrors: ['x'.repeat(501)] },
      { focusErrors: [123] },
      { focusErrors: 'ok', extra: true },
    ];
    for (const body of invalidBodies) {
      const res = await api(ctx, 'POST', `/api/exercises/${parent.id}/similar`, { json: body });
      assert.equal(res.status, 400, `${JSON.stringify(body).slice(0, 60)} → ${res.status} ${res.text}`);
    }
    assert.equal((await api(ctx, 'POST', `/api/exercises/${parent.id}/similar`, { json: [] })).status, 400);
    assert.equal((await api(ctx, 'POST', '/api/exercises/9999/similar', { json: {} })).status, 404);
    assert.equal((await api(ctx, 'POST', '/api/exercises/abc/similar', { json: {} })).status, 400);

    // Normalisation des erreurs ciblées (fonction pure).
    assert.deepEqual(normalizeFocusErrors(undefined), []);
    assert.deepEqual(normalizeFocusErrors('  a \r\n\n  b\t '), ['a', 'b']);
    assert.deepEqual(normalizeFocusErrors([' a ', '', 'b']), ['a', 'b']);
    assert.throws(() => normalizeFocusErrors(7), /liste de textes ou un texte/);
  } finally {
    await ctx.stop();
  }
});

test('exercices : suppression de la matière, nettoyage des photos et liste blanche des références', async (t) => {
  const fixture = await setupExercises(t);
  const { ctx, mock, subjectId } = fixture;
  try {
    const exercise = await createExercise(fixture);
    mock.json('openrouter', gradingPayload());
    const submitted = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, {
      form: imageForm({
        answerText: 'Photo avant suppression matière.',
        image: { buffer: TINY_PNG, filename: 'brouillon.png' },
      }),
    });
    assert.equal(submitted.status, 201, submitted.text);
    const storedName = ctx.db
      .prepare('SELECT answer_image FROM exercise_submissions WHERE id = ?')
      .get(submitted.data.submission.id).answer_image;
    const storedPath = path.join(ctx.uploadsDir, storedName);
    assert.equal(fs.existsSync(storedPath), true);

    const deleted = await api(ctx, 'DELETE', `/api/subjects/${subjectId}`);
    assert.equal(deleted.status, 204);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM subjects WHERE deleted_at IS NULL').get().n, 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM exercise_submissions').get().n, 1);
    assert.equal(fs.existsSync(storedPath), true);
    const purged = await api(ctx, 'DELETE', `/api/trash/subject/${subjectId}`);
    assert.equal(purged.status, 204);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM exercise_submissions').get().n, 0);
    assert.equal(fs.existsSync(storedPath), false);
    assert.deepEqual(listUploadFiles(ctx), []);

    // La liste blanche refuse toute table/colonne non prévue.
    assert.throws(
      () => removeStoredFilesIfUnused(ctx.db, ctx.uploadsDir, ['x.png'], { table: 'resources; DROP TABLE subjects', column: 'x' }),
      /non autorisée/,
    );
    assert.throws(
      () => removeStoredFilesIfUnused(ctx.db, ctx.uploadsDir, ['x.png'], { table: 'resources', column: 'content' }),
      /non autorisée/,
    );
  } finally {
    await ctx.stop();
  }
});

test('exercices : suppression d’un exercice, copies et photo nettoyées, erreurs 404/400', async (t) => {
  const fixture = await setupExercises(t);
  const { ctx, mock } = fixture;
  try {
    const doomed = await createExercise(fixture);
    const kept = await createExercise(fixture, SIMILAR_PAYLOAD);
    mock.json('openrouter', gradingPayload());
    const submitted = await api(ctx, 'POST', `/api/exercises/${doomed.id}/submissions`, {
      form: imageForm({
        answerText: 'Photo avant suppression de l’exercice.',
        image: { buffer: TINY_PNG, filename: 'brouillon.png' },
      }),
    });
    assert.equal(submitted.status, 201, submitted.text);
    const storedName = ctx.db
      .prepare('SELECT answer_image FROM exercise_submissions WHERE id = ?')
      .get(submitted.data.submission.id).answer_image;
    const storedPath = path.join(ctx.uploadsDir, storedName);
    assert.equal(fs.existsSync(storedPath), true);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM exercise_submissions').get().n, 1);

    const deleted = await api(ctx, 'DELETE', `/api/exercises/${doomed.id}`);
    assert.equal(deleted.status, 204);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM exercises WHERE id = ?').get(doomed.id).n, 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM exercise_submissions').get().n, 0);
    assert.equal(fs.existsSync(storedPath), false);
    assert.deepEqual(listUploadFiles(ctx), []);
    assert.equal((await api(ctx, 'GET', `/api/exercises/${doomed.id}`)).status, 404);

    // L’autre exercice et la ressource du chapitre restent intacts.
    const keptDetail = await api(ctx, 'GET', `/api/exercises/${kept.id}`);
    assert.equal(keptDetail.status, 200);
    assert.equal(keptDetail.data.title, SIMILAR_PAYLOAD.title);
    const list = await api(ctx, 'GET', `/api/chapters/${fixture.chapterId}/exercises`);
    assert.equal(list.status, 200);
    assert.deepEqual(
      list.data.map((item) => item.id),
      [kept.id],
    );

    assert.equal((await api(ctx, 'DELETE', `/api/exercises/${doomed.id}`)).status, 404);
    assert.equal((await api(ctx, 'DELETE', '/api/exercises/abc')).status, 400);
  } finally {
    await ctx.stop();
  }
});

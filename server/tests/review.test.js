import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TINY_PNG,
  api,
  createLibraryFixture,
  createPasteResource,
  resourceForm,
  startTestServer,
} from './support/helpers.js';
import { setupMockAi } from './support/ai-mock.js';
import { localDay, shiftDay } from '../modules/gamification/gamification.service.js';
import { answerReviewItem } from '../modules/review/review.service.js';

const COURSE_TEXT = `# Suites géométriques

Une suite (u_n) est dite géométrique lorsqu'il existe un réel q non nul tel que, pour tout entier naturel n, u_{n+1} = q × u_n. Le réel q s'appelle la raison de la suite.`;

function qcmQuestion(i) {
  return {
    prompt: `Question QCM numéro ${i} sur les suites géométriques ?`,
    options: [`Distracteur A${i}`, `Bonne réponse ${i}`, `Distracteur C${i}`, `Distracteur D${i}`],
    correctIndex: 1,
    explanation: `L'explication ${i} rappelle que u_{n+1} = q × u_n.`,
  };
}

function qcmPayload(count = 5) {
  return { questions: Array.from({ length: count }, (_, index) => qcmQuestion(index + 1)) };
}

function fillBlankPayload(count = 5) {
  return {
    questions: Array.from({ length: count }, (_, index) => ({
      prompt: `Dans une suite géométrique, on passe d'un terme au suivant en multipliant par la ___ (question ${index + 1}).`,
      answers: ['raison'],
      explanation: `Explication texte à trous ${index + 1} : le facteur constant est la raison.`,
    })),
  };
}

async function setupReview(t, { withMock = true } = {}) {
  const ctx = await startTestServer();
  const mock = withMock ? await setupMockAi(t, { ctx }) : null;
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

async function createQcmSession(fixture) {
  fixture.mock.json('openrouter', qcmPayload(5));
  const res = await api(fixture.ctx, 'POST', `/api/chapters/${fixture.chapterId}/quiz-sessions`, {
    json: {
      kind: 'qcm',
      resourceIds: [fixture.resource.id],
      questionCount: 5,
      difficulty: 'medium',
    },
  });
  assert.equal(res.status, 201, res.text);
  return res.data;
}

test('révision guidée : erreur de quiz dans le plan, planification 1/3/7 jours puis facilité, XP', async (t) => {
  const fixture = await setupReview(t);
  const { ctx, mock, subjectId, chapterId, resource } = fixture;
  try {
    const session = await createQcmSession(fixture);

    // Question 0 juste, question 1 fausse : seule l'erreur entre dans le plan.
    const ok = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/0/answer`, { json: { answer: 1 } });
    assert.equal(ok.status, 200, ok.text);
    const ko = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/1/answer`, { json: { answer: 0 } });
    assert.equal(ko.status, 200, ko.text);
    assert.equal(ko.data.feedback.correct, false);

    // Chapitre jamais pratiqué avec du texte, et chapitre ne contenant qu'une image.
    const neglectedChapter = await api(ctx, 'POST', '/api/chapters', {
      json: { subjectId, title: 'Chapitre délaissé' },
    });
    assert.equal(neglectedChapter.status, 201, neglectedChapter.text);
    const neglectedChapterId = neglectedChapter.data.id;
    await createPasteResource(ctx, neglectedChapterId, { title: 'Cours délaissé', content: 'Un cours à réviser.' });
    const imageChapter = await api(ctx, 'POST', '/api/chapters', {
      json: { subjectId, title: 'Chapitre sans texte' },
    });
    assert.equal(imageChapter.status, 201, imageChapter.text);
    const imageResource = await api(ctx, 'POST', `/api/chapters/${imageChapter.data.id}/resources`, {
      form: resourceForm({ title: 'Schéma muet', type: 'course' }, {
        buffer: TINY_PNG,
        filename: 'schema.png',
        type: 'image/png',
      }),
    });
    assert.equal(imageResource.status, 201, imageResource.text);

    const questions = ctx.db.prepare('SELECT id FROM questions ORDER BY id').all();
    assert.equal(questions.length, 5);

    const planRes = await api(ctx, 'GET', '/api/review/today');
    assert.equal(planRes.status, 200, planRes.text);
    const plan = planRes.data;
    assert.match(plan.today, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(plan.items.length, 1);
    const item = plan.items[0];
    assert.equal(item.questionId, questions[1].id);
    assert.equal(item.reason, 'error');
    assert.equal(item.type, 'qcm');
    assert.equal(item.difficulty, 'medium');
    assert.equal(item.prompt, qcmQuestion(2).prompt);
    assert.deepEqual(item.options, qcmQuestion(2).options);
    assert.equal(item.chapterId, chapterId);
    assert.equal(item.chapterTitle, 'Suites');
    assert.equal(item.subjectId, subjectId);
    assert.equal(item.subjectName, 'Mathématiques');
    assert.equal(item.dueDay, plan.today);
    assert.equal(item.overdueDays, 0);
    assert.equal(item.repetitions, 0);
    assert.equal(item.lapses, 1);
    assert.equal('explanation' in item, false);
    assert.equal('correctIndex' in item, false);
    assert.equal('answers' in item, false);

    assert.deepEqual(plan.summary, {
      today: plan.today,
      dueCount: 1,
      errorCount: 1,
      reviewCount: 0,
      reviewedToday: 0,
      plannedToday: 1,
      totalItems: 1,
      nextDueDay: null,
      limit: 12,
      shownCount: 1,
    });

    // Le chapitre pratiqué aujourd'hui et celui sans texte sont exclus des chapitres délaissés.
    assert.deepEqual(plan.neglectedChapters.map((c) => c.chapterId), [neglectedChapterId]);
    assert.equal(plan.neglectedChapters[0].title, 'Chapitre délaissé');
    assert.equal(plan.neglectedChapters[0].subjectName, 'Mathématiques');
    assert.equal(plan.neglectedChapters[0].resourceCount, 1);
    assert.equal(plan.neglectedChapters[0].reason, 'never');
    assert.equal(plan.neglectedChapters[0].daysSince, null);
    assert.equal(plan.neglectedChapters[0].thresholdDays, 7);

    // Première révision correcte via l'API : 1 jour, +10 XP.
    const answered = await api(ctx, 'POST', `/api/review/items/${item.id}/answer`, { json: { answer: 1 } });
    assert.equal(answered.status, 200, answered.text);
    assert.equal(answered.data.correct, true);
    assert.equal(answered.data.xpEarned, 10);
    assert.equal(answered.data.questionId, questions[1].id);
    assert.deepEqual(answered.data.feedback, {
      revealed: true,
      answered: true,
      correct: true,
      expected: 'Bonne réponse 2',
      explanation: qcmQuestion(2).explanation,
      correctIndex: 1,
      userAnswer: 'Bonne réponse 2',
    });
    const tomorrow = shiftDay(plan.today, 1);
    assert.deepEqual(answered.data.schedule, {
      ease: 2.55,
      intervalDays: 1,
      repetitions: 1,
      lapses: 1,
      status: 'learning',
      dueDay: tomorrow,
    });
    assert.equal(answered.data.gamification.totalXp, 20);
    assert.equal(answered.data.plan.summary.dueCount, 0);
    assert.equal(answered.data.plan.summary.errorCount, 0);
    assert.equal(answered.data.plan.summary.reviewedToday, 1);
    assert.equal(answered.data.plan.summary.plannedToday, 1);
    assert.equal(answered.data.plan.summary.nextDueDay, tomorrow);
    assert.equal(answered.data.plan.items.length, 0);
    const event = ctx.db.prepare('SELECT * FROM review_events ORDER BY id DESC LIMIT 1').get();
    assert.equal(event.item_id, item.id);
    assert.equal(event.question_id, questions[1].id);
    assert.equal(event.correct, 1);
    assert.equal(event.reviewed_day, plan.today);
    assert.equal(event.interval_days, 1);

    // Réponse immédiate refusée : la question est déjà repoussée à demain.
    const notDue = await api(ctx, 'POST', `/api/review/items/${item.id}/answer`, { json: { answer: 1 } });
    assert.equal(notDue.status, 409);
    assert.equal(notDue.data.error.code, 'REVIEW_NOT_DUE');

    // Suite de bonnes réponses en voyageant dans le temps : 3, 7, 19, 52, 146 puis plafond 180 jours.
    const steps = [
      { repetitions: 2, intervalDays: 3, ease: 2.6, status: 'learning' },
      { repetitions: 3, intervalDays: 7, ease: 2.65, status: 'review' },
      { repetitions: 4, intervalDays: 19, ease: 2.7, status: 'review' },
      { repetitions: 5, intervalDays: 52, ease: 2.75, status: 'mastered' },
      { repetitions: 6, intervalDays: 146, ease: 2.8, status: 'mastered' },
      { repetitions: 7, intervalDays: 180, ease: 2.85, status: 'mastered' },
    ];
    let currentDay = tomorrow;
    for (const step of steps) {
      const now = new Date(`${currentDay}T12:00:00`);
      const res = await answerReviewItem(ctx.db, item.id, { answer: 1 }, { now });
      assert.equal(res.correct, true);
      assert.equal(res.xpEarned, 10);
      assert.equal(res.schedule.repetitions, step.repetitions);
      assert.equal(res.schedule.intervalDays, step.intervalDays);
      assert.equal(res.schedule.ease, step.ease);
      assert.equal(res.schedule.status, step.status);
      assert.equal(res.schedule.dueDay, shiftDay(currentDay, step.intervalDays));
      assert.equal(res.plan.summary.dueCount, 0);
      assert.equal(res.plan.summary.nextDueDay, res.schedule.dueDay);
      currentDay = res.schedule.dueDay;
    }
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE action = 'review_correct'").get().n, 7);
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE action = 'review_correct' AND xp = 10").get().n, 7);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM review_events').get().n, 7);
  } finally {
    await ctx.stop();
  }
});

test('révision guidée : réponse fausse, validations, item non dû et cascade de suppression', async (t) => {
  const fixture = await setupReview(t);
  const { ctx } = fixture;
  try {
    const session = await createQcmSession(fixture);
    // Deux erreurs : questions 0 et 1 (réponses 0 alors que la bonne est l'indice 1).
    for (const position of [0, 1]) {
      const res = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/${position}/answer`, {
        json: { answer: 0 },
      });
      assert.equal(res.status, 200, res.text);
    }

    const plan = (await api(ctx, 'GET', '/api/review/today')).data;
    assert.equal(plan.items.length, 2);
    const [first, second] = plan.items;
    assert.equal(plan.summary.errorCount, 2);

    // Mauvaise réponse en révision : retour à 1 jour demain, facilité -0,2, aucune XP.
    const wrong = await api(ctx, 'POST', `/api/review/items/${first.id}/answer`, { json: { answer: 0 } });
    assert.equal(wrong.status, 200, wrong.text);
    assert.equal(wrong.data.correct, false);
    assert.equal(wrong.data.xpEarned, 0);
    assert.equal(wrong.data.feedback.correct, false);
    assert.equal(wrong.data.feedback.expected, 'Bonne réponse 1');
    assert.equal(wrong.data.feedback.userAnswer, 'Distracteur A1');
    assert.deepEqual(wrong.data.schedule, {
      ease: 2.3,
      intervalDays: 1,
      repetitions: 0,
      lapses: 2,
      status: 'learning',
      dueDay: shiftDay(plan.today, 1),
    });
    assert.equal(wrong.data.plan.summary.dueCount, 1);
    assert.equal(wrong.data.plan.summary.reviewedToday, 1);
    assert.equal(wrong.data.plan.items[0].id, second.id);
    const wrongEvent = ctx.db.prepare('SELECT * FROM review_events WHERE item_id = ?').get(first.id);
    assert.equal(wrongEvent.correct, 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM xp_events').get().n, 0);

    // Validations : rien n'est modifié pour l'item restant.
    const badPayloads = [
      {},
      { answer: null },
      { answer: 4 },
      { answer: '1x' },
      { answer: 1, extra: true },
      { answer: 1, semanticCheck: 'oui' },
      { answer: 1, semanticCheck: null },
    ];
    for (const payload of badPayloads) {
      const res = await api(ctx, 'POST', `/api/review/items/${second.id}/answer`, { json: payload });
      assert.equal(res.status, 400, `${JSON.stringify(payload)} → ${res.status} ${res.text}`);
    }
    const arrayBody = await api(ctx, 'POST', `/api/review/items/${second.id}/answer`, { json: [] });
    assert.equal(arrayBody.status, 400);
    const untouched = ctx.db.prepare('SELECT * FROM review_items WHERE id = ?').get(second.id);
    assert.equal(untouched.last_reviewed_at, null);
    assert.equal(untouched.repetitions, 0);
    assert.equal(untouched.due_day, plan.today);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM review_events').get().n, 1);

    const badId = await api(ctx, 'POST', '/api/review/items/abc/answer', { json: { answer: 1 } });
    assert.equal(badId.status, 400);
    const missingId = await api(ctx, 'POST', '/api/review/items/99999/answer', { json: { answer: 1 } });
    assert.equal(missingId.status, 404);

    const good = await api(ctx, 'POST', `/api/review/items/${second.id}/answer`, { json: { answer: '1' } });
    assert.equal(good.status, 200, good.text);
    assert.equal(good.data.correct, true);
    assert.equal(good.data.plan.summary.dueCount, 0);
    assert.equal(good.data.plan.summary.reviewedToday, 2);

    // Suppression du chapitre : tout part dans la corbeille, le plan ne montre plus rien.
    const deleted = await api(ctx, 'DELETE', `/api/chapters/${fixture.chapterId}`);
    assert.equal(deleted.status, 204, deleted.text);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM review_items').get().n, 2);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM review_events').get().n, 2);
    const afterDelete = await api(ctx, 'GET', '/api/review/today');
    assert.equal(afterDelete.status, 200);
    assert.equal(afterDelete.data.items.length, 0);
    assert.equal(afterDelete.data.summary.totalItems, 0);
    assert.equal(afterDelete.data.summary.reviewedToday, 0);
    // Plus d'accès aux items d'un chapitre en corbeille.
    const blocked = await api(ctx, 'POST', `/api/review/items/${first.id}/answer`, { json: { answer: '1' } });
    assert.equal(blocked.status, 404);

    // Purge définitive : items et historique de révision disparaissent en cascade.
    const purged = await api(ctx, 'DELETE', `/api/trash/chapter/${fixture.chapterId}`);
    assert.equal(purged.status, 204, purged.text);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM review_items').get().n, 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM review_events').get().n, 0);
  } finally {
    await ctx.stop();
  }
});

test('révision guidée : reprise des erreurs antérieures et chapitres délaissés', async (t) => {
  const fixture = await setupReview(t, { withMock: false });
  const { ctx, subjectId } = fixture;
  try {
    // Le chapitre du fixture devient le chapitre « ancien » (pratiqué il y a 10 jours).
    const chapterA = fixture.chapterId;
    const oldDay = shiftDay(localDay(), -10);
    const recentDay = shiftDay(localDay(), -2);

    const insertQuestion = ctx.db.prepare(
      `INSERT INTO questions (chapter_id, type, difficulty, prompt, options_json, answer_json, explanation)
       VALUES (?, 'qcm', 'easy', ?, ?, ?, 'Parce que.')
       RETURNING id`,
    );
    const options = JSON.stringify(['A', 'B', 'C', 'D']);
    const answer = JSON.stringify({ correctIndex: 1 });
    const qA1 = insertQuestion.get(chapterA, 'Erreur ancienne jamais revue', options, answer).id;
    const qA2 = insertQuestion.get(chapterA, 'Erreur ancienne puis réussie', options, answer).id;
    const qA3 = insertQuestion.get(chapterA, 'Erreur déjà planifiée', options, answer).id;
    const qRecent = insertQuestion.get(chapterA, 'Question récente', options, answer).id;

    const insertSession = ctx.db.prepare(
      `INSERT INTO quiz_sessions (chapter_id, kind, difficulty, question_count, feedback_mode, status)
       VALUES (?, 'qcm', 'easy', 1, 'immediate', 'completed') RETURNING id`,
    );
    const insertSq = ctx.db.prepare(
      `INSERT INTO quiz_session_questions (session_id, question_id, position, user_answer, is_correct, answered_at)
       VALUES (?, ?, 0, '0', ?, ?)`,
    );

    insertSq.run(insertSession.get(chapterA).id, qA1, 0, `${oldDay}T09:00:00.000Z`);
    insertSq.run(insertSession.get(chapterA).id, qA2, 0, `${oldDay}T09:10:00.000Z`);
    insertSq.run(insertSession.get(chapterA).id, qA2, 1, `${oldDay}T09:15:00.000Z`);
    insertSq.run(insertSession.get(chapterA).id, qA3, 0, `${oldDay}T09:20:00.000Z`);
    insertSq.run(insertSession.get(chapterA).id, qRecent, 1, `${oldDay}T09:30:00.000Z`);

    // qA3 a déjà une entrée planifiée dans 5 jours : elle ne doit pas être écrasée.
    const futureDay = shiftDay(localDay(), 5);
    ctx.db
      .prepare(
        `INSERT INTO review_items (question_id, chapter_id, source, due_day, last_result)
         VALUES (?, ?, 'backfill', ?, 0)`,
      )
      .run(qA3, chapterA, futureDay);

    // Chapitre B jamais pratiqué, chapitre C pratiqué il y a 2 jours, chapitre D sans texte.
    const chapterB = (
      await api(ctx, 'POST', '/api/chapters', { json: { subjectId, title: 'Jamais pratiqué' } })
    ).data.id;
    await createPasteResource(ctx, chapterB, { title: 'Cours B', content: 'Contenu B.' });
    const chapterC = (
      await api(ctx, 'POST', '/api/chapters', { json: { subjectId, title: 'Pratiqué récemment' } })
    ).data.id;
    await createPasteResource(ctx, chapterC, { title: 'Cours C', content: 'Contenu C.' });
    const qC = insertQuestion.get(chapterC, 'Question récente C', options, answer).id;
    insertSq.run(insertSession.get(chapterC).id, qC, 1, `${recentDay}T18:00:00.000Z`);
    const chapterD = (
      await api(ctx, 'POST', '/api/chapters', { json: { subjectId, title: 'Sans texte' } })
    ).data.id;
    await api(ctx, 'POST', `/api/chapters/${chapterD}/resources`, {
      form: resourceForm({ title: 'Image seule', type: 'course' }, {
        buffer: TINY_PNG,
        filename: 'seule.png',
        type: 'image/png',
      }),
    });

    const planRes = await api(ctx, 'GET', '/api/review/today');
    assert.equal(planRes.status, 200, planRes.text);
    const plan = planRes.data;

    // Seule l'erreur ancienne non planifiée est reprise ; la dernière réponse juste et l'item futur sont respectés.
    assert.equal(plan.items.length, 1);
    assert.equal(plan.items[0].questionId, qA1);
    assert.equal(plan.items[0].reason, 'error');
    assert.equal(plan.summary.dueCount, 1);
    assert.equal(plan.summary.totalItems, 2);
    const backfilled = ctx.db.prepare('SELECT * FROM review_items WHERE question_id = ?').get(qA1);
    assert.equal(backfilled.source, 'backfill');
    assert.equal(backfilled.lapses, 1);
    assert.equal(backfilled.due_day, plan.today);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM review_items WHERE question_id = ?').get(qA2).n, 0);
    const kept = ctx.db.prepare('SELECT * FROM review_items WHERE question_id = ?').get(qA3);
    assert.equal(kept.due_day, futureDay);
    assert.equal(plan.summary.nextDueDay, futureDay);

    // Recharger le plan n'ajoute aucun doublon.
    const again = await api(ctx, 'GET', '/api/review/today');
    assert.equal(again.data.summary.totalItems, 2);
    assert.equal(again.data.items.length, 1);

    // Chapitres délaissés : jamais pratiqué d'abord, puis ancien (10 jours) ; récent et sans texte exclus.
    assert.deepEqual(plan.neglectedChapters.map((c) => c.chapterId), [chapterB, chapterA]);
    assert.equal(plan.neglectedChapters[0].reason, 'never');
    assert.equal(plan.neglectedChapters[0].daysSince, null);
    assert.equal(plan.neglectedChapters[1].reason, 'stale');
    assert.equal(plan.neglectedChapters[1].daysSince, 10);
    assert.equal(plan.neglectedChapters[1].lastPracticedAt, `${oldDay}T09:30:00.000Z`);

    // Réviser une question du chapitre A compte comme une pratique : il quitte les chapitres délaissés.
    const answered = await api(ctx, 'POST', `/api/review/items/${plan.items[0].id}/answer`, { json: { answer: 1 } });
    assert.equal(answered.status, 200, answered.text);
    assert.deepEqual(answered.data.plan.neglectedChapters.map((c) => c.chapterId), [chapterB]);
  } finally {
    await ctx.stop();
  }
});

test('révision guidée : vérification sémantique optionnelle et atomicité des échecs IA', async (t) => {
  const fixture = await setupReview(t);
  const { ctx, mock, chapterId } = fixture;
  try {
    mock.json('openrouter', fillBlankPayload(5));
    const created = await api(ctx, 'POST', `/api/chapters/${chapterId}/quiz-sessions`, {
      json: { kind: 'fill_blank', questionCount: 5, difficulty: 'medium' },
    });
    assert.equal(created.status, 201, created.text);
    const sessionId = created.data.id;

    // Réponse initiale volontairement fausse (sans vérification sémantique) : deux erreurs à réviser.
    for (const position of [0, 1]) {
      const res = await api(ctx, 'POST', `/api/quiz-sessions/${sessionId}/questions/${position}/answer`, {
        json: { answer: 'raisonnement' },
      });
      assert.equal(res.status, 200, res.text);
      assert.equal(res.data.feedback.correct, false);
    }

    const plan = (await api(ctx, 'GET', '/api/review/today')).data;
    assert.equal(plan.items.length, 2);
    assert.equal(plan.items[0].type, 'fill_blank');
    const [first, second] = plan.items;
    assert.equal('answers' in first, false);

    // Réponse proche acceptée par l'IA : juste, planifiée à 1 jour, +10 XP.
    mock.json('openrouter', { equivalent: true, justification: 'Le pluriel désigne la même notion.' });
    const accepted = await api(ctx, 'POST', `/api/review/items/${first.id}/answer`, {
      json: { answer: 'raisons', semanticCheck: true },
    });
    assert.equal(accepted.status, 200, accepted.text);
    assert.equal(accepted.data.correct, true);
    assert.equal(accepted.data.feedback.correct, true);
    assert.equal(accepted.data.feedback.semantic, true);
    assert.equal(accepted.data.feedback.expected, 'raison');
    assert.equal(accepted.data.feedback.userAnswer, 'raisons');
    assert.equal(accepted.data.xpEarned, 10);
    assert.equal(accepted.data.schedule.intervalDays, 1);

    // Panne de tous les providers : 502, item intact, aucun événement ni XP.
    mock.failAll(500, 'Panne générale');
    const failed = await api(ctx, 'POST', `/api/review/items/${second.id}/answer`, {
      json: { answer: 'raisons', semanticCheck: true },
    });
    assert.equal(failed.status, 502);
    assert.equal(failed.data.error.code, 'AI_PROVIDERS_FAILED');
    const untouched = ctx.db.prepare('SELECT * FROM review_items WHERE id = ?').get(second.id);
    assert.equal(untouched.last_reviewed_at, null);
    assert.equal(untouched.repetitions, 0);
    assert.equal(untouched.due_day, plan.today);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM review_events WHERE item_id = ?').get(second.id).n, 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM xp_events').get().n, 1);

    // Réponse proche refusée par l'IA : fausse, replanifiée demain sans XP.
    mock.json('openrouter', { equivalent: false, justification: 'Notion voisine mais pas équivalente.' });
    const refused = await api(ctx, 'POST', `/api/review/items/${second.id}/answer`, {
      json: { answer: 'raisons', semanticCheck: true },
    });
    assert.equal(refused.status, 200, refused.text);
    assert.equal(refused.data.correct, false);
    assert.equal(refused.data.feedback.semantic, undefined);
    assert.equal(refused.data.xpEarned, 0);
    assert.equal(refused.data.schedule.dueDay, shiftDay(plan.today, 1));
    assert.equal(refused.data.schedule.lapses, 2);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM xp_events').get().n, 1);
  } finally {
    await ctx.stop();
  }
});

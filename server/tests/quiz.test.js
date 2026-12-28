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
import { callText, setupMockAi } from './support/ai-mock.js';
import { isNearAnswer, matchesAcceptedAnswer } from '../modules/quiz/quiz.service.js';

const COURSE_TEXT = `# Suites géométriques

Une suite (u_n) est dite géométrique lorsqu'il existe un réel q non nul tel que, pour tout entier naturel n, u_{n+1} = q × u_n. Le réel q s'appelle la raison de la suite.

Le terme général d'une suite géométrique est u_n = u_0 × q^n. Pour q différent de 1, la somme des premiers termes vaut u_0 × (1 - q^{n+1}) / (1 - q).`;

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

function trueFalsePayload(count = 5) {
  return {
    questions: Array.from({ length: count }, (_, index) => ({
      prompt: `Affirmation numéro ${index + 1} sur les suites géométriques.`,
      correctIndex: index % 2 === 0 ? 1 : 0,
      explanation: `Explication Vrai/Faux ${index + 1}.`,
    })),
  };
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

function definitionPayload(count = 5) {
  return {
    questions: Array.from({ length: count }, (_, index) => ({
      definition: `Suite dont chaque terme s'obtient en multipliant le précédent par un réel constant (définition ${index + 1}).`,
      term: 'suite géométrique',
      acceptedAnswers: ['suite geometrique', 'progression géométrique'],
      explanation: `Explication définition ${index + 1}.`,
    })),
  };
}

async function setupQuiz(t, options = {}) {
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

async function createQcmSession(fixture, { feedbackMode = 'immediate', count = 5 } = {}) {
  fixture.mock.json('openrouter', qcmPayload(count));
  const res = await api(fixture.ctx, 'POST', `/api/chapters/${fixture.chapterId}/quiz-sessions`, {
    json: {
      kind: 'qcm',
      resourceIds: [fixture.resource.id],
      questionCount: count,
      difficulty: 'medium',
      feedbackMode,
    },
  });
  assert.equal(res.status, 201, res.text);
  return res.data;
}

test('quiz : génération QCM, correction immédiate, XP, relecture et anti-double réponse', async (t) => {
  const fixture = await setupQuiz(t);
  const { ctx, mock, chapterId, resource } = fixture;
  try {
    mock.json('openrouter', qcmPayload(5));
    const created = await api(ctx, 'POST', `/api/chapters/${chapterId}/quiz-sessions`, {
      json: {
        kind: 'qcm',
        resourceIds: [resource.id],
        questionCount: 5,
        difficulty: 'medium',
        feedbackMode: 'immediate',
      },
    });
    assert.equal(created.status, 201, created.text);
    const session = created.data;
    assert.equal(session.kind, 'qcm');
    assert.equal(session.difficulty, 'medium');
    assert.equal(session.questionCount, 5);
    assert.equal(session.feedbackMode, 'immediate');
    assert.equal(session.status, 'in_progress');
    assert.equal(session.answeredCount, 0);
    assert.equal(session.correctCount, 0);
    assert.equal(session.xpEarned, 0);
    assert.equal(session.results, null);
    assert.deepEqual(session.generation, {
      provider: 'openrouter',
      providerLabel: 'OpenRouter',
      model: 'or-model',
      usedFallback: false,
    });
    assert.equal(session.questions.length, 5);
    for (const [index, question] of session.questions.entries()) {
      assert.equal(question.position, index);
      assert.equal(question.type, 'qcm');
      assert.equal(question.prompt, `Question QCM numéro ${index + 1} sur les suites géométriques ?`);
      assert.equal(question.options.length, 4);
      assert.equal(question.answered, false);
      assert.equal(question.revealed, false);
      assert.equal(question.isCorrect, null);
      assert.deepEqual(question.feedback, { revealed: false });
      assert.equal('correctIndex' in question, false);
      assert.equal('explanation' in question, false);
      assert.equal('answers' in question, false);
    }

    // Prompt envoyé : 5 questions, budget 900 + 260×5, température par défaut (0.3) sans surcharge.
    assert.equal(mock.calls.length, 1);
    const call = mock.calls[0];
    assert.equal(call.path, '/openrouter/chat/completions');
    assert.equal(call.body.max_tokens, 2200);
    assert.equal(call.body.temperature, 0.3);
    assert.equal(call.body.messages.length, 2);
    const promptText = callText(call);
    assert.match(promptText, /exactement 5 questions de type « QCM »/);
    assert.match(promptText, /suites géométriques/i);

    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM quiz_sessions').get().n, 1);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM questions').get().n, 5);
    const questionRow = ctx.db.prepare('SELECT * FROM questions ORDER BY id LIMIT 1').get();
    assert.equal(questionRow.origin, 'ai');
    assert.equal(questionRow.resource_id, resource.id);
    assert.deepEqual(JSON.parse(questionRow.options_json), qcmQuestion(1).options);
    assert.deepEqual(JSON.parse(questionRow.answer_json), { correctIndex: 1 });

    // Réponse correcte à la question 0 (indice 1).
    const answered0 = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/0/answer`, {
      json: { answer: 1 },
    });
    assert.equal(answered0.status, 200, answered0.text);
    assert.equal(answered0.data.position, 0);
    assert.equal(answered0.data.answered, true);
    assert.equal(answered0.data.completed, false);
    assert.equal(answered0.data.results, null);
    assert.equal(answered0.data.xpEarned, 10);
    assert.equal(answered0.data.gamification.totalXp, 10);
    assert.deepEqual(answered0.data.feedback, {
      revealed: true,
      answered: true,
      correct: true,
      expected: 'Bonne réponse 1',
      explanation: qcmQuestion(1).explanation,
      correctIndex: 1,
      userAnswer: 'Bonne réponse 1',
    });
    assert.equal(answered0.data.session.answeredCount, 1);
    assert.equal(answered0.data.session.correctCount, 1);
    assert.equal(answered0.data.session.xpEarned, 10);

    const sq0 = ctx.db
      .prepare('SELECT sq.* FROM quiz_session_questions sq WHERE sq.session_id = ? AND sq.position = 0')
      .get(session.id);
    assert.equal(sq0.user_answer, '1');
    assert.equal(sq0.is_correct, 1);
    assert.ok(sq0.answered_at);
    const xpRows = ctx.db.prepare('SELECT action, xp, source_type, source_id FROM xp_events ORDER BY id').all();
    assert.equal(xpRows.length, 1);
    assert.equal(xpRows[0].action, 'quiz_correct');
    assert.equal(xpRows[0].xp, 10);
    assert.equal(xpRows[0].source_type, 'quiz_session_question');
    assert.equal(xpRows[0].source_id, sq0.id);

    // Double réponse refusée, sans nouvel XP.
    const again = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/0/answer`, {
      json: { answer: 1 },
    });
    assert.equal(again.status, 409);
    assert.equal(again.data.error.code, 'ALREADY_ANSWERED');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM xp_events').get().n, 1);

    // Mauvaise réponse à la question 1 : feedback immédiat, aucun XP.
    const wrong = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/1/answer`, {
      json: { answer: 0 },
    });
    assert.equal(wrong.status, 200, wrong.text);
    assert.equal(wrong.data.feedback.revealed, true);
    assert.equal(wrong.data.feedback.correct, false);
    assert.equal(wrong.data.feedback.expected, 'Bonne réponse 2');
    assert.equal(wrong.data.feedback.correctIndex, 1);
    assert.equal(wrong.data.feedback.userAnswer, 'Distracteur A2');
    assert.equal(wrong.data.xpEarned, 0);
    assert.equal(wrong.data.gamification.totalXp, 10);
    assert.equal(wrong.data.session.answeredCount, 2);
    assert.equal(wrong.data.session.correctCount, 1);

    // Réponses invalides : refusées sans marquer la question.
    for (const payload of [
      { answer: 4 },
      { answer: 'x' },
      { answer: true },
      { answer: 1, extra: true },
      { answer: 1, semanticCheck: 'oui' },
      { answer: null },
      {},
    ]) {
      const bad = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/2/answer`, { json: payload });
      assert.equal(bad.status, 400, `payload ${JSON.stringify(payload)} → ${bad.status}`);
    }
    const afterBad = await api(ctx, 'GET', `/api/quiz-sessions/${session.id}`);
    assert.equal(afterBad.data.questions[2].answered, false);
    assert.equal(afterBad.data.questions[0].revealed, true);
    assert.equal(afterBad.data.questions[0].isCorrect, true);
    assert.equal(afterBad.data.questions[1].isCorrect, false);
    assert.equal(afterBad.data.questions[2].revealed, false);

    // Position inconnue et session inconnue.
    const missingPos = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/9/answer`, {
      json: { answer: 1 },
    });
    assert.equal(missingPos.status, 404);
    const missingSession = await api(ctx, 'POST', '/api/quiz-sessions/9999/questions/0/answer', {
      json: { answer: 1 },
    });
    assert.equal(missingSession.status, 404);
    const badPos = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/abc/answer`, {
      json: { answer: 1 },
    });
    assert.equal(badPos.status, 400);

    // Répond correctement aux questions 2 et 3.
    for (const position of [2, 3]) {
      const res = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/${position}/answer`, {
        json: { answer: '1' },
      });
      assert.equal(res.status, 200, res.text);
      assert.equal(res.data.feedback.correct, true);
      assert.equal(res.data.feedback.userAnswer, `Bonne réponse ${position + 1}`);
      assert.equal(res.data.completed, false);
      assert.equal(res.data.xpEarned, 10);
    }

    // Dernière question : auto-complétion + bonus de fin.
    const last = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/4/answer`, {
      json: { answer: 1 },
    });
    assert.equal(last.status, 200, last.text);
    assert.equal(last.data.completed, true);
    assert.equal(last.data.xpEarned, 30);
    assert.equal(last.data.session.status, 'completed');
    assert.ok(last.data.session.completedAt);
    assert.deepEqual(last.data.results, {
      total: 5,
      answered: 5,
      correctCount: 4,
      wrongCount: 1,
      unansweredCount: 0,
      scorePercent: 80,
      xpEarned: 60,
      wrongPositions: [1],
      unansweredPositions: [],
    });
    assert.equal(last.data.gamification.totalXp, 60);

    // Série terminée : réponse refusée, complétion idempotente sans nouvel XP.
    const late = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/1/answer`, {
      json: { answer: 1 },
    });
    assert.equal(late.status, 409);
    assert.equal(late.data.error.code, 'SESSION_COMPLETED');

    const completeAgain = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/complete`);
    assert.equal(completeAgain.status, 200);
    assert.equal(completeAgain.data.alreadyCompleted, true);
    assert.equal(completeAgain.data.xpEarned, 0);
    assert.equal(completeAgain.data.status, 'completed');
    assert.equal(completeAgain.data.gamification.totalXp, 60);
    assert.equal(
      ctx.db.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE action = 'quiz_complete'").get().n,
      1,
    );

    // Relecture complète : toutes les corrections sont révélées (revoir ses erreurs).
    const detail = await api(ctx, 'GET', `/api/quiz-sessions/${session.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.status, 'completed');
    assert.equal(detail.data.questions.every((q) => q.revealed === true), true);
    assert.equal(detail.data.questions[0].isCorrect, true);
    assert.equal(detail.data.questions[1].isCorrect, false);
    assert.equal(detail.data.questions[1].userAnswer, 0);
    assert.equal(detail.data.questions[1].userAnswerLabel, 'Distracteur A2');
    assert.equal(detail.data.questions[1].feedback.expected, 'Bonne réponse 2');
    assert.equal(detail.data.questions[1].feedback.correct, false);
    assert.deepEqual(detail.data.results.wrongPositions, [1]);

    // Liste des séries du chapitre (résumés sans questions).
    const list = await api(ctx, 'GET', `/api/chapters/${chapterId}/quiz-sessions`);
    assert.equal(list.status, 200);
    assert.equal(list.data.length, 1);
    assert.equal(list.data[0].id, session.id);
    assert.equal(list.data[0].status, 'completed');
    assert.equal(list.data[0].correctCount, 4);
    assert.equal(list.data[0].xpEarned, 60);
    assert.equal('questions' in list.data[0], false);
  } finally {
    await ctx.stop();
  }
});

test('quiz : mode fin de série, complétion manuelle idempotente et série vide sans bonus', async (t) => {
  const fixture = await setupQuiz(t);
  const { ctx, mock } = fixture;
  try {
    const session = await createQcmSession(fixture, { feedbackMode: 'end' });
    assert.equal(session.feedbackMode, 'end');

    const a0 = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/0/answer`, {
      json: { answer: 1 },
    });
    assert.equal(a0.status, 200);
    assert.deepEqual(a0.data.feedback, { revealed: false });
    assert.equal(a0.data.completed, false);
    assert.equal(a0.data.results, null);
    assert.equal(a0.data.xpEarned, 10);

    const a1 = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/1/answer`, {
      json: { answer: 0 },
    });
    assert.equal(a1.status, 200);
    assert.deepEqual(a1.data.feedback, { revealed: false });
    assert.equal(a1.data.xpEarned, 0);

    // En mode « fin », rien n'est révélé tant que la série n'est pas terminée.
    const mid = await api(ctx, 'GET', `/api/quiz-sessions/${session.id}`);
    assert.equal(mid.data.questions[0].answered, true);
    assert.equal(mid.data.questions[0].isCorrect, null);
    assert.equal(mid.data.questions[0].revealed, false);
    assert.deepEqual(mid.data.questions[0].feedback, { revealed: false });
    assert.equal(mid.data.questions[1].isCorrect, null);
    assert.equal(mid.data.questions[1].feedback.revealed, false);

    const completed = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/complete`);
    assert.equal(completed.status, 200, completed.text);
    assert.equal(completed.data.alreadyCompleted, false);
    assert.equal(completed.data.xpEarned, 20);
    assert.equal(completed.data.status, 'completed');
    assert.equal(completed.data.gamification.totalXp, 30);
    assert.deepEqual(completed.data.results, {
      total: 5,
      answered: 2,
      correctCount: 1,
      wrongCount: 1,
      unansweredCount: 3,
      scorePercent: 20,
      xpEarned: 30,
      wrongPositions: [1],
      unansweredPositions: [2, 3, 4],
    });
    assert.equal(completed.data.questions[0].revealed, true);
    assert.equal(completed.data.questions[0].isCorrect, true);
    assert.equal(completed.data.questions[1].isCorrect, false);
    assert.equal(completed.data.questions[1].feedback.expected, 'Bonne réponse 2');
    assert.equal(completed.data.questions[2].revealed, true);
    assert.equal(completed.data.questions[2].answered, false);
    assert.equal(completed.data.questions[2].isCorrect, null);
    assert.equal(completed.data.questions[2].feedback.revealed, true);
    assert.equal(completed.data.questions[2].feedback.correct, false);
    assert.equal(completed.data.questions[2].feedback.expected, 'Bonne réponse 3');
    assert.equal(completed.data.questions[2].feedback.answered, false);

    const again = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/complete`);
    assert.equal(again.status, 200);
    assert.equal(again.data.alreadyCompleted, true);
    assert.equal(again.data.xpEarned, 0);
    assert.equal(again.data.gamification.totalXp, 30);
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE action = 'quiz_complete'").get().n, 1);

    // Série complétée sans aucune réponse : pas de bonus, score nul.
    const empty = await createQcmSession(fixture, { feedbackMode: 'immediate' });
    const emptyCompleted = await api(ctx, 'POST', `/api/quiz-sessions/${empty.id}/complete`);
    assert.equal(emptyCompleted.status, 200);
    assert.equal(emptyCompleted.data.alreadyCompleted, false);
    assert.equal(emptyCompleted.data.xpEarned, 0);
    assert.equal(emptyCompleted.data.gamification.totalXp, 30);
    assert.equal(emptyCompleted.data.results.scorePercent, 0);
    assert.equal(emptyCompleted.data.results.answered, 0);
    assert.deepEqual(emptyCompleted.data.results.unansweredPositions, [0, 1, 2, 3, 4]);
    assert.equal(emptyCompleted.data.results.xpEarned, 0);
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE action = 'quiz_complete'").get().n, 1);
  } finally {
    await ctx.stop();
  }
});

test('quiz : Vrai/Faux, textes à trous et définitions avec tolérance casse/accents/espaces', async (t) => {
  const fixture = await setupQuiz(t);
  const { ctx, mock } = fixture;
  try {
    // Vrai/Faux : options Vrai/Faux, indices 0/1, réponse texte "0"/"1" acceptée.
    mock.json('openrouter', trueFalsePayload(5));
    const tf = await api(ctx, 'POST', `/api/chapters/${fixture.chapterId}/quiz-sessions`, {
      json: { kind: 'true_false', difficulty: 'easy', questionCount: 5 },
    });
    assert.equal(tf.status, 201, tf.text);
    assert.equal(tf.data.kind, 'true_false');
    assert.deepEqual(tf.data.questions[0].options, ['Vrai', 'Faux']);
    assert.equal(tf.data.questions[0].options.length, 2);
    assert.equal(tf.data.resourceId, undefined);

    const tf0 = await api(ctx, 'POST', `/api/quiz-sessions/${tf.data.id}/questions/0/answer`, {
      json: { answer: 1 },
    });
    assert.equal(tf0.status, 200, tf0.text);
    assert.equal(tf0.data.feedback.correct, true);
    assert.equal(tf0.data.feedback.expected, 'Faux');
    assert.equal(tf0.data.feedback.correctIndex, 1);
    assert.equal(tf0.data.feedback.userAnswer, 'Faux');

    const tf1 = await api(ctx, 'POST', `/api/quiz-sessions/${tf.data.id}/questions/1/answer`, {
      json: { answer: '0' },
    });
    assert.equal(tf1.status, 200, tf1.text);
    assert.equal(tf1.data.feedback.correct, true);
    assert.equal(tf1.data.feedback.expected, 'Vrai');
    assert.equal(tf1.data.feedback.userAnswer, 'Vrai');
    assert.equal(tf1.data.xpEarned, 10);

    const tfBad = await api(ctx, 'POST', `/api/quiz-sessions/${tf.data.id}/questions/2/answer`, {
      json: { answer: 2 },
    });
    assert.equal(tfBad.status, 400);
    const tfBool = await api(ctx, 'POST', `/api/quiz-sessions/${tf.data.id}/questions/2/answer`, {
      json: { answer: true },
    });
    assert.equal(tfBool.status, 400);

    // Texte à trous : réponse libre, plusieurs variantes de saisie acceptées sans appel IA.
    mock.json('openrouter', fillBlankPayload(5));
    const fill = await api(ctx, 'POST', `/api/chapters/${fixture.chapterId}/quiz-sessions`, {
      json: { kind: 'fill_blank', difficulty: 'medium', questionCount: 5 },
    });
    assert.equal(fill.status, 201, fill.text);
    assert.equal(fill.data.kind, 'fill_blank');
    assert.equal(fill.data.questions[0].options, null);
    assert.match(fill.data.questions[0].prompt, /___/);
    assert.equal('answers' in fill.data.questions[0], false);
    const callsAfterCreation = mock.calls.length;

    const fillAnswers = ['  RAISON  ', 'Raison.', 'raison', '  raison !', 'RAISON'];
    for (const [position, text] of fillAnswers.entries()) {
      const res = await api(ctx, 'POST', `/api/quiz-sessions/${fill.data.id}/questions/${position}/answer`, {
        json: { answer: text },
      });
      assert.equal(res.status, 200, res.text);
      assert.equal(res.data.feedback.correct, true, `réponse « ${text} » refusée`);
      assert.equal(res.data.feedback.expected, 'raison');
      assert.deepEqual(res.data.feedback.acceptedAnswers, ['raison']);
      assert.equal(res.data.feedback.semantic, undefined);
      assert.equal(res.data.xpEarned, position === 4 ? 30 : 10);
    }
    // Aucun appel de vérification sémantique pour des réponses exactes après normalisation.
    assert.equal(mock.calls.length, callsAfterCreation);

    // Définitions : terme et variantes acceptées, stockage sans options.
    mock.json('openrouter', definitionPayload(5));
    const def = await api(ctx, 'POST', `/api/chapters/${fixture.chapterId}/quiz-sessions`, {
      json: { kind: 'definition', difficulty: 'hard', questionCount: 5 },
    });
    assert.equal(def.status, 201, def.text);
    assert.equal(def.data.kind, 'definition');
    assert.equal(def.data.questions[0].options, null);
    assert.match(def.data.questions[0].prompt, /Quel terme correspond à la définition suivante/);
    assert.match(def.data.questions[0].prompt, /^Quel terme correspond à la définition suivante \?\n\n> /);
    assert.equal('answers' in def.data.questions[0], false);

    const def0 = await api(ctx, 'POST', `/api/quiz-sessions/${def.data.id}/questions/0/answer`, {
      json: { answer: 'Suite Geometrique' },
    });
    assert.equal(def0.status, 200, def0.text);
    assert.equal(def0.data.feedback.correct, true);
    assert.equal(def0.data.feedback.expected, 'suite géométrique');
    assert.deepEqual(def0.data.feedback.acceptedAnswers, ['suite géométrique', 'progression géométrique']);

    const def1 = await api(ctx, 'POST', `/api/quiz-sessions/${def.data.id}/questions/1/answer`, {
      json: { answer: 'progression géométrique' },
    });
    assert.equal(def1.data.feedback.correct, true);

    const def2 = await api(ctx, 'POST', `/api/quiz-sessions/${def.data.id}/questions/2/answer`, {
      json: { answer: 'progression' },
    });
    assert.equal(def2.status, 200);
    assert.equal(def2.data.feedback.correct, false);
    assert.equal(def2.data.xpEarned, 0);

    // Stockage SQL : options NULL et answer_json canonique.
    const fillRow = ctx.db.prepare("SELECT options_json, answer_json FROM questions WHERE type = 'fill_blank' LIMIT 1").get();
    assert.equal(fillRow.options_json, null);
    assert.deepEqual(JSON.parse(fillRow.answer_json), { answers: ['raison'] });
    const defRow = ctx.db.prepare("SELECT options_json, answer_json FROM questions WHERE type = 'definition' LIMIT 1").get();
    assert.equal(defRow.options_json, null);
    assert.deepEqual(JSON.parse(defRow.answer_json), {
      answers: ['suite géométrique', 'progression géométrique'],
    });
    const tfRow = ctx.db.prepare("SELECT options_json, answer_json FROM questions WHERE type = 'true_false' LIMIT 1").get();
    assert.deepEqual(JSON.parse(tfRow.options_json), ['Vrai', 'Faux']);
    assert.deepEqual(JSON.parse(tfRow.answer_json), { correctIndex: 1 });

    // Normalisation unitaire.
    assert.equal(matchesAcceptedAnswer('  Dérivée  ', ['derivee']), true);
    assert.equal(matchesAcceptedAnswer('suite   géométrique', ['suite geometrique']), true);
    assert.equal(matchesAcceptedAnswer('Suite Géométrique.', ['suite geometrique']), true);
    assert.equal(matchesAcceptedAnswer('autre', ['suite geometrique']), false);
    assert.equal(matchesAcceptedAnswer('', ['suite geometrique']), false);
  } finally {
    await ctx.stop();
  }
});

test('quiz : vérification sémantique IA ciblée (proche seulement) et atomicité des échecs', async (t) => {
  const fixture = await setupQuiz(t);
  const { ctx, mock, chapterId } = fixture;
  try {
    // Unités de détection « réponse proche ».
    assert.equal(isNearAnswer('raison', ['raison']), true);
    assert.equal(isNearAnswer('raisons', ['raison']), true);
    assert.equal(isNearAnswer('vraison', ['raison']), true);
    assert.equal(isNearAnswer('suite geometrique', ['suite géométrique']), true);
    assert.equal(isNearAnswer('theoreme des valeurs', ['theoreme des valeurs intermediaires']), true);
    assert.equal(isNearAnswer('raisonnement', ['raison']), false);
    assert.equal(isNearAnswer('', ['raison']), false);

    mock.json('openrouter', fillBlankPayload(5));
    const created = await api(ctx, 'POST', `/api/chapters/${chapterId}/quiz-sessions`, {
      json: { kind: 'fill_blank', difficulty: 'medium', questionCount: 5 },
    });
    assert.equal(created.status, 201, created.text);
    const sessionId = created.data.id;
    assert.equal(mock.calls.length, 1);

    // Réponse proche acceptée par l'IA (température 0, 300 tokens).
    mock.json('openrouter', { equivalent: true, justification: 'Le pluriel désigne la même notion.' });
    const accepted = await api(ctx, 'POST', `/api/quiz-sessions/${sessionId}/questions/0/answer`, {
      json: { answer: 'raisons', semanticCheck: true },
    });
    assert.equal(accepted.status, 200, accepted.text);
    assert.equal(mock.calls.length, 2);
    const semanticCall = mock.calls[1];
    assert.equal(semanticCall.body.temperature, 0);
    assert.equal(semanticCall.body.max_tokens, 300);
    const semanticText = callText(semanticCall);
    assert.match(semanticText, /Dans une suite géométrique/);
    assert.match(semanticText, /« raison »/);
    assert.match(semanticText, /« raisons »/);
    assert.equal(accepted.data.feedback.correct, true);
    assert.equal(accepted.data.feedback.semantic, true);
    assert.equal(accepted.data.feedback.expected, 'raison');
    assert.equal(accepted.data.feedback.userAnswer, 'raisons');
    assert.equal(accepted.data.xpEarned, 10);
    const sq0 = ctx.db
      .prepare('SELECT user_answer, is_correct FROM quiz_session_questions WHERE session_id = ? AND position = 0')
      .get(sessionId);
    assert.equal(sq0.user_answer, 'raisons');
    assert.equal(sq0.is_correct, 1);

    // Sans demander la vérification sémantique : réponse proche refusée sans appel IA.
    const noCheck = await api(ctx, 'POST', `/api/quiz-sessions/${sessionId}/questions/1/answer`, {
      json: { answer: 'raisons' },
    });
    assert.equal(noCheck.status, 200);
    assert.equal(noCheck.data.feedback.correct, false);
    assert.equal(noCheck.data.feedback.semantic, undefined);
    assert.equal(noCheck.data.xpEarned, 0);
    assert.equal(mock.calls.length, 2);

    // Réponse proche refusée par l'IA.
    mock.json('openrouter', { equivalent: false, justification: 'Notion voisine mais pas équivalente.' });
    const refused = await api(ctx, 'POST', `/api/quiz-sessions/${sessionId}/questions/2/answer`, {
      json: { answer: 'raisons', semanticCheck: true },
    });
    assert.equal(refused.status, 200);
    assert.equal(mock.calls.length, 3);
    assert.equal(refused.data.feedback.correct, false);
    assert.equal(refused.data.feedback.semantic, undefined);
    assert.equal(refused.data.xpEarned, 0);

    // Réponse trop éloignée : la vérification sémantique n'est même pas appelée.
    const far = await api(ctx, 'POST', `/api/quiz-sessions/${sessionId}/questions/3/answer`, {
      json: { answer: 'raisonnement', semanticCheck: true },
    });
    assert.equal(far.status, 200);
    assert.equal(far.data.feedback.correct, false);
    assert.equal(mock.calls.length, 3);

    // Échec de tous les providers sur la vérification : la réponse n'est pas enregistrée.
    const xpBefore = ctx.db.prepare('SELECT COUNT(*) AS n FROM xp_events').get().n;
    mock.failAll(500, 'Panne générale');
    const failed = await api(ctx, 'POST', `/api/quiz-sessions/${sessionId}/questions/4/answer`, {
      json: { answer: 'raisons', semanticCheck: true },
    });
    assert.equal(failed.status, 502);
    assert.equal(failed.data.error.code, 'AI_PROVIDERS_FAILED');
    const pending = await api(ctx, 'GET', `/api/quiz-sessions/${sessionId}`);
    assert.equal(pending.data.questions[4].answered, false);
    assert.equal(pending.data.questions[4].isCorrect, null);
    assert.equal(pending.data.questions[4].revealed, false);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM xp_events').get().n, xpBefore);
    const sq4 = ctx.db
      .prepare('SELECT user_answer, is_correct, answered_at FROM quiz_session_questions WHERE session_id = ? AND position = 4')
      .get(sessionId);
    assert.equal(sq4.user_answer, null);
    assert.equal(sq4.is_correct, null);
    assert.equal(sq4.answered_at, null);

    // JSON sémantique invalide : 3 tentatives puis 502, rien de persisté.
    mock.completion('openrouter', 'Ceci n’est pas du JSON.');
    const invalidSemantic = await api(ctx, 'POST', `/api/quiz-sessions/${sessionId}/questions/4/answer`, {
      json: { answer: 'raisons', semanticCheck: true },
    });
    assert.equal(invalidSemantic.status, 502);
    assert.equal(invalidSemantic.data.error.code, 'AI_INVALID_JSON');
    const stillPending = ctx.db
      .prepare('SELECT answered_at FROM quiz_session_questions WHERE session_id = ? AND position = 4')
      .get(sessionId);
    assert.equal(stillPending.answered_at, null);

    // La série reste utilisable : la réponse exacte passe sans IA.
    mock.json('openrouter', fillBlankPayload(5));
    const callsBeforeExact = mock.calls.length;
    const exact = await api(ctx, 'POST', `/api/quiz-sessions/${sessionId}/questions/4/answer`, {
      json: { answer: 'raison', semanticCheck: true },
    });
    assert.equal(exact.status, 200, exact.text);
    assert.equal(exact.data.completed, true);
    assert.equal(exact.data.xpEarned, 30);
    assert.equal(exact.data.feedback.correct, true);
    assert.equal(mock.calls.length, callsBeforeExact);
  } finally {
    await ctx.stop();
  }
});

test('quiz : bascule de provider (SECOURS), JSON invalide non persisté, sorties inexploitables', async (t) => {
  const fixture = await setupQuiz(t);
  const { ctx, mock, chapterId, resource } = fixture;
  try {
    // Bascule OpenRouter (429) → Mistral (500) → GitHub Models (succès).
    mock.error('openrouter', 429, 'Rate limit');
    mock.error('mistral', 500, 'Erreur interne');
    mock.json('github', qcmPayload(5));
    const created = await api(ctx, 'POST', `/api/chapters/${chapterId}/quiz-sessions`, {
      json: { kind: 'qcm', resourceIds: [resource.id], questionCount: 5, difficulty: 'easy' },
    });
    assert.equal(created.status, 201, created.text);
    assert.deepEqual(created.data.generation, {
      provider: 'github',
      providerLabel: 'GitHub Models',
      model: 'gh-model',
      usedFallback: true,
    });
    assert.equal(created.data.feedbackMode, 'immediate');
    assert.deepEqual(mock.calls.map((call) => call.provider), ['openrouter', 'mistral', 'github']);
    assert.equal(mock.calls[2].headers.authorization, 'Bearer test-github-token');

    const before = {
      sessions: ctx.db.prepare('SELECT COUNT(*) AS n FROM quiz_sessions').get().n,
      questions: ctx.db.prepare('SELECT COUNT(*) AS n FROM questions').get().n,
    };

    // JSON invalide sur toutes les tentatives : 3 appels (1 + 2 reprises), 502, aucune persistance.
    const callsBefore = mock.calls.length;
    mock.completion('openrouter', 'Désolé, je ne peux pas produire de JSON.');
    mock.error('mistral', 500);
    mock.error('github', 500);
    const invalidJson = await api(ctx, 'POST', `/api/chapters/${chapterId}/quiz-sessions`, {
      json: { kind: 'qcm', questionCount: 5, difficulty: 'easy' },
    });
    assert.equal(invalidJson.status, 502);
    assert.equal(invalidJson.data.error.code, 'AI_INVALID_JSON');
    assert.match(invalidJson.data.error.message, /3 tentative/);
    assert.equal(mock.calls.length - callsBefore, 3);
    assert.ok(mock.calls.slice(callsBefore).every((call) => call.provider === 'openrouter'));

    // JSON valide pour Ajv mais inexploitable après normalisation (options en double ignoré casse/espaces).
    mock.json('openrouter', {
      questions: Array.from({ length: 5 }, () => ({
        prompt: 'Question piégeuse ?',
        options: ['A', 'a', 'B', 'C'],
        correctIndex: 0,
        explanation: 'Parce que.',
      })),
    });
    const unusable = await api(ctx, 'POST', `/api/chapters/${chapterId}/quiz-sessions`, {
      json: { kind: 'qcm', questionCount: 5, difficulty: 'easy' },
    });
    assert.equal(unusable.status, 502);
    assert.equal(unusable.data.error.code, 'AI_INVALID_JSON');
    assert.match(unusable.data.error.message, /inexploitable/);

    // Mauvais nombre de questions renvoyé par l'IA (3 au lieu de 5) : rejet du schéma.
    mock.json('openrouter', qcmPayload(3));
    const wrongCount = await api(ctx, 'POST', `/api/chapters/${chapterId}/quiz-sessions`, {
      json: { kind: 'qcm', questionCount: 5, difficulty: 'easy' },
    });
    assert.equal(wrongCount.status, 502);
    assert.equal(wrongCount.data.error.code, 'AI_INVALID_JSON');

    // Texte à trous sans trou : schéma rejeté.
    mock.json('openrouter', {
      questions: Array.from({ length: 5 }, (_, index) => ({
        prompt: `Phrase sans trou numéro ${index + 1}.`,
        answers: ['raison'],
        explanation: 'Parce que.',
      })),
    });
    const noBlank = await api(ctx, 'POST', `/api/chapters/${chapterId}/quiz-sessions`, {
      json: { kind: 'fill_blank', questionCount: 5, difficulty: 'easy' },
    });
    assert.equal(noBlank.status, 502);
    assert.equal(noBlank.data.error.code, 'AI_INVALID_JSON');

    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM quiz_sessions').get().n, before.sessions);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM questions').get().n, before.questions);
  } finally {
    await ctx.stop();
  }
});

test('quiz : validations des requêtes, chapitre vide ou sans texte, listes et 404', async (t) => {
  const fixture = await setupQuiz(t);
  const { ctx, mock, subjectId, chapterId, resource } = fixture;
  try {
    mock.json('openrouter', qcmPayload(5));
    const base = { kind: 'qcm', difficulty: 'easy', questionCount: 5 };
    const invalidPayloads = [
      {},
      { ...base, kind: 'vrai_faux' },
      { ...base, difficulty: 'expert' },
      { ...base, questionCount: 7 },
      { ...base, questionCount: '5' },
      { ...base, feedbackMode: 'jamais' },
      { ...base, inconnu: true },
      { ...base, resourceIds: [] },
      { ...base, resourceIds: 'abc' },
      { ...base, resourceIds: [99999] },
      { ...base, resourceIds: ['abc'] },
    ];
    for (const payload of invalidPayloads) {
      const res = await api(ctx, 'POST', `/api/chapters/${chapterId}/quiz-sessions`, { json: payload });
      assert.equal(res.status, 400, `${JSON.stringify(payload)} → ${res.status} ${res.text}`);
    }
    const duplicate = await api(ctx, 'POST', `/api/chapters/${chapterId}/quiz-sessions`, {
      json: { ...base, resourceIds: [resource.id, resource.id] },
    });
    assert.equal(duplicate.status, 400);
    const noBody = await api(ctx, 'POST', `/api/chapters/${chapterId}/quiz-sessions`, { json: [] });
    assert.equal(noBody.status, 400);

    // Sans resourceIds : toutes les ressources du chapitre sont utilisées.
    const allResources = await api(ctx, 'POST', `/api/chapters/${chapterId}/quiz-sessions`, { json: base });
    assert.equal(allResources.status, 201, allResources.text);
    const promptAll = callText(mock.calls[mock.calls.length - 1]);
    assert.match(promptAll, /Cours suites géométriques/);
    assert.equal(mock.calls.filter((call) => call.provider === 'openrouter').length <= 1, true);

    // Chapitre inconnu.
    const unknownChapter = await api(ctx, 'POST', '/api/chapters/9999/quiz-sessions', { json: base });
    assert.equal(unknownChapter.status, 404);
    assert.equal((await api(ctx, 'GET', '/api/chapters/9999/quiz-sessions')).status, 404);

    // Chapitre sans ressource → 422 NO_RESOURCES.
    const emptyChapterRes = await api(ctx, 'POST', '/api/chapters', {
      json: { subjectId, title: 'Chapitre sans ressource' },
    });
    assert.equal(emptyChapterRes.status, 201);
    const emptyChapterId = emptyChapterRes.data.id;
    const noResources = await api(ctx, 'POST', `/api/chapters/${emptyChapterId}/quiz-sessions`, { json: base });
    assert.equal(noResources.status, 422);
    assert.equal(noResources.data.error.code, 'NO_RESOURCES');

    // Ressource image sans texte extrait → 422 NO_TEXT, sans appel IA.
    const form = resourceForm({ title: 'Schéma muet', type: 'course' }, {
      buffer: TINY_PNG,
      filename: 'schema.png',
      type: 'image/png',
    });
    const imageResource = await api(ctx, 'POST', `/api/chapters/${emptyChapterId}/resources`, { form });
    assert.equal(imageResource.status, 201, imageResource.text);
    const callsBefore = mock.calls.length;
    const noText = await api(ctx, 'POST', `/api/chapters/${emptyChapterId}/quiz-sessions`, {
      json: { ...base, resourceIds: [imageResource.data.id] },
    });
    assert.equal(noText.status, 422);
    assert.equal(noText.data.error.code, 'NO_TEXT');
    assert.equal(mock.calls.length, callsBefore);

    // Lecture / complétion / réponse sur identifiants invalides.
    assert.equal((await api(ctx, 'GET', '/api/quiz-sessions/9999')).status, 404);
    assert.equal((await api(ctx, 'GET', '/api/quiz-sessions/abc')).status, 400);
    assert.equal((await api(ctx, 'POST', '/api/quiz-sessions/9999/complete')).status, 404);
    assert.equal((await api(ctx, 'POST', '/api/quiz-sessions/abc/complete')).status, 400);
    assert.equal(
      (await api(ctx, 'POST', `/api/quiz-sessions/${allResources.data.id}/questions/0/answer`, { json: {} })).status,
      400,
    );
  } finally {
    await ctx.stop();
  }
});

test('quiz : suppression d’une série, questions orphelines et révisions en cascade, erreurs 404/400', async (t) => {
  const fixture = await setupQuiz(t);
  const { ctx } = fixture;
  try {
    const doomed = await createQcmSession(fixture, { count: 5 });
    const kept = await createQcmSession(fixture, { count: 5 });
    const doomedQuestionIds = ctx.db
      .prepare('SELECT question_id FROM quiz_session_questions WHERE session_id = ? ORDER BY position')
      .all(doomed.id)
      .map((row) => row.question_id);
    const keptQuestionIds = ctx.db
      .prepare('SELECT question_id FROM quiz_session_questions WHERE session_id = ? ORDER BY position')
      .all(kept.id)
      .map((row) => row.question_id);
    assert.equal(doomedQuestionIds.length, 5);
    assert.equal(keptQuestionIds.length, 5);

    // Une mauvaise réponse crée une entrée de révision liée à la question ;
    // un événement de révision est ajouté pour vérifier la cascade complète.
    const wrong = await api(ctx, 'POST', `/api/quiz-sessions/${doomed.id}/questions/0/answer`, {
      json: { answer: 0 },
    });
    assert.equal(wrong.status, 200, wrong.text);
    const item = ctx.db.prepare('SELECT id, question_id FROM review_items').get();
    assert.ok(item);
    assert.equal(item.question_id, doomedQuestionIds[0]);
    ctx.db
      .prepare(
        `INSERT INTO review_events (item_id, question_id, chapter_id, correct, reviewed_day)
         VALUES (?, ?, ?, 0, '2026-01-15')`,
      )
      .run(item.id, item.question_id, fixture.chapterId);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM review_events').get().n, 1);

    const deleted = await api(ctx, 'DELETE', `/api/quiz-sessions/${doomed.id}`);
    assert.equal(deleted.status, 204);
    assert.equal((await api(ctx, 'GET', `/api/quiz-sessions/${doomed.id}`)).status, 404);
    assert.equal(
      ctx.db.prepare('SELECT COUNT(*) AS n FROM quiz_session_questions WHERE session_id = ?').get(doomed.id).n,
      0,
    );
    for (const questionId of doomedQuestionIds) {
      assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM questions WHERE id = ?').get(questionId).n, 0);
    }
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM review_items').get().n, 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM review_events').get().n, 0);

    // La seconde série et ses questions restent intactes.
    const keptDetail = await api(ctx, 'GET', `/api/quiz-sessions/${kept.id}`);
    assert.equal(keptDetail.status, 200);
    assert.equal(keptDetail.data.questions.length, 5);
    for (const questionId of keptQuestionIds) {
      assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM questions WHERE id = ?').get(questionId).n, 1);
    }
    const list = await api(ctx, 'GET', `/api/chapters/${fixture.chapterId}/quiz-sessions`);
    assert.equal(list.status, 200);
    assert.deepEqual(
      list.data.map((entry) => entry.id),
      [kept.id],
    );

    assert.equal((await api(ctx, 'DELETE', `/api/quiz-sessions/${doomed.id}`)).status, 404);
    assert.equal((await api(ctx, 'DELETE', '/api/quiz-sessions/abc')).status, 400);
  } finally {
    await ctx.stop();
  }
});

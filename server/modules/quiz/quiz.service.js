import { HttpError } from '../../lib/http-error.js';
import { parseEnum, parseId, rejectUnknownKeys, requireObjectBody } from '../../lib/validators.js';
import { transaction } from '../../db/index.js';
import { generateJson } from '../ai/generate.js';
import { XP, getGamificationSummary, grantXp } from '../gamification/gamification.service.js';
import { assertChapter, buildContextExcerpt, generationInfo, resolveResources } from '../practice/context.js';
import { attachQuestionPassage } from '../practice/passages.js';
import { recordQuizMistake } from '../review/review-schedule.js';
import {
  QUIZ_DIFFICULTIES,
  QUIZ_FEEDBACK_MODES,
  QUIZ_KINDS,
  QUIZ_QUESTION_COUNTS,
  SEMANTIC_CHECK_SCHEMA,
  buildQuizSchema,
} from './quiz.schemas.js';

export const MAX_TEXT_ANSWER_CHARS = 600;

const KIND_LABELS = {
  qcm: 'QCM',
  true_false: 'Vrai ou Faux',
  fill_blank: 'texte à trous',
  definition: 'définition',
};

const DIFFICULTY_LABELS = {
  easy: 'facile',
  medium: 'moyen',
  hard: 'difficile',
};

const DIFFICULTY_GUIDANCE = {
  easy: 'Niveau facile : questions de restitution directe des notions et définitions essentielles du cours.',
  medium:
    'Niveau moyen : questions de compréhension et d’application directe (reconnaître, calculer, relier deux notions).',
  hard:
    'Niveau difficile : questions d’approfondissement exigeant un raisonnement en plusieurs étapes, une nuance ou un cas limite du cours.',
};

const KIND_GUIDANCE = {
  qcm:
    "Chaque question est un QCM : un énoncé clair et autoportant (champ \"prompt\"), exactement 4 options courtes et distinctes (champ \"options\"), l'indice de la bonne option (\"correctIndex\" entre 0 et 3) et une explication. Une seule option doit être correcte ; les distracteurs doivent être crédibles mais indiscutablement faux. Ne préfixe pas les options par A), B)… et n'utilise pas « toutes les réponses ci-dessus ».",
  true_false:
    "Chaque question est une affirmation à évaluer (champ \"prompt\", sans écrire « Vrai ou faux » dans l'énoncé) ; \"correctIndex\" vaut 0 si l'affirmation est vraie, 1 si elle est fausse (les options sous-entendues sont Vrai/Faux). Varie les réponses : environ la moitié de vraies et la moitié de fausses. L'explication justifie pourquoi l'affirmation est vraie ou fausse.",
  fill_blank:
    "Chaque énoncé (champ \"prompt\") est une phrase ou une formule à compléter contenant un unique trou noté exactement par trois underscores : ___. Le champ \"answers\" liste la réponse attendue en premier, puis ses variantes acceptées (orthographe, notation mathématique équivalente, singulier/pluriel) ; chaque réponse est courte (un mot, une expression ou une formule). Une seule notion est testée par trou et l'énoncé doit rester non ambigu une fois le trou comblé.",
  definition:
    "Chaque item donne une définition précise et autoportante (champ \"definition\") et le terme attendu (champ \"term\"), ainsi que des variantes strictement équivalentes dans \"acceptedAnswers\" (tableau éventuellement vide : synonymes exacts, autres notations, orthographes admises). Ne mets pas le terme dans la définition. L'explication relie la définition au terme.",
};

// ── Normalisation des réponses texte ────────────────────────────────────────

/** Normalise une réponse libre : minuscules, sans accents, apostrophes/tirets unifiés, espaces réduits. */
export function normalizeAnswerText(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[\u2018\u2019\u00b4`]/g, "'")
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?;:,]+$/u, '')
    .trim();
}

function compactText(normalized) {
  return normalized.replace(/\s+/g, '');
}

/** Comparaison exacte tolérante (casse, accents, espaces, ponctuation terminale). */
export function matchesAcceptedAnswer(rawAnswer, acceptedAnswers) {
  const user = normalizeAnswerText(rawAnswer);
  if (!user) return false;
  const userCompact = compactText(user);
  return (acceptedAnswers ?? []).some((accepted) => {
    const expected = normalizeAnswerText(accepted);
    if (!expected) return false;
    return expected === user || compactText(expected) === userCompact;
  });
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = new Array(b.length + 1);
    current[0] = i;
    const charA = a[i - 1];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = charA === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }
  return previous[b.length];
}

/**
 * Détecte si une réponse est « proche » d'une réponse attendue sans être identique :
 * distance de Levenshtein ≤ max(1, 25 % de la longueur) ou recouvrement des mots attendus ≥ 60 %.
 * Sert uniquement de garde-fou avant l'appel de vérification sémantique par IA.
 */
export function isNearAnswer(rawAnswer, acceptedAnswers) {
  const user = normalizeAnswerText(rawAnswer);
  if (!user) return false;
  const userCompact = compactText(user);
  const userWords = user.split(' ').filter(Boolean);

  for (const accepted of acceptedAnswers ?? []) {
    const expected = normalizeAnswerText(accepted);
    if (!expected) continue;
    const expectedCompact = compactText(expected);
    if (userCompact === expectedCompact) return true;

    const maxLen = Math.max(userCompact.length, expectedCompact.length);
    const threshold = Math.max(1, Math.floor(maxLen * 0.25));
    if (Math.abs(userCompact.length - expectedCompact.length) <= threshold) {
      if (levenshtein(userCompact, expectedCompact) <= threshold) return true;
    }

    const expectedWords = expected.split(' ').filter(Boolean);
    if (expectedWords.length > 0) {
      const pool = [...userWords];
      let matched = 0;
      for (const word of expectedWords) {
        const index = pool.indexOf(word);
        if (index !== -1) {
          matched += 1;
          pool.splice(index, 1);
        }
      }
      if (matched / expectedWords.length >= 0.6) return true;
    }
  }
  return false;
}

// ── Mapping des questions ───────────────────────────────────────────────────

function parseJsonColumn(text, fallback) {
  if (typeof text !== 'string' || !text) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

export function mapQuestionRow(row) {
  const options = row.options_json ? parseJsonColumn(row.options_json, null) : null;
  const answer = parseJsonColumn(row.answer_json, {});
  return {
    id: row.id,
    chapterId: row.chapter_id,
    resourceId: row.resource_id ?? null,
    type: row.type,
    difficulty: row.difficulty,
    prompt: row.prompt,
    options: Array.isArray(options) ? options : null,
    correctIndex: Number.isInteger(answer?.correctIndex) ? answer.correctIndex : null,
    answers: Array.isArray(answer?.answers) ? answer.answers : null,
    explanation: row.explanation ?? '',
    origin: row.origin,
    createdAt: row.created_at,
  };
}

/** Insère une question (quiz généré ou converti depuis le chat) et renvoie sa forme d'API. */
export function insertQuestionRow(
  db,
  { chapterId, resourceId = null, type, difficulty, prompt, options = null, answer, explanation, origin = 'ai' },
) {
  const row = db
    .prepare(
      `INSERT INTO questions (
         chapter_id, resource_id, type, difficulty, prompt, options_json, answer_json, explanation, origin
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING *`,
    )
    .get(
      chapterId,
      resourceId,
      type,
      difficulty,
      prompt,
      options ? JSON.stringify(options) : null,
      JSON.stringify(answer),
      explanation,
      origin,
    );
  return mapQuestionRow(row);
}

function unusableQuestion(detail) {
  return new HttpError(
    502,
    'AI_INVALID_JSON',
    `L'IA a produit une question inexploitable (${detail}). Réessayez la génération.`,
  );
}

function foldKey(text) {
  return compactText(normalizeAnswerText(text));
}

function normalizeAnswers(rawAnswers, { field = 'answers', maxItems = 6 } = {}) {
  if (!Array.isArray(rawAnswers) || rawAnswers.length === 0) {
    throw unusableQuestion(`champ « ${field} » vide`);
  }
  const seen = new Set();
  const answers = [];
  for (const raw of rawAnswers) {
    if (typeof raw !== 'string') throw unusableQuestion(`champ « ${field} » invalide`);
    const value = raw.replace(/\s+/g, ' ').trim();
    const key = foldKey(value);
    if (!value || !key || seen.has(key)) continue;
    seen.add(key);
    answers.push(value);
  }
  if (answers.length === 0) throw unusableQuestion(`champ « ${field} » vide`);
  if (answers.length > maxItems) throw unusableQuestion(`trop de variantes dans « ${field} »`);
  return answers;
}

/** Nettoie et valide une question QCM produite par l'IA (usage direct ou via une série). */
export function normalizeQcmDraft(raw) {
  if (!raw || typeof raw !== 'object') throw unusableQuestion('question absente');
  const prompt = String(raw.prompt ?? '').trim();
  const explanation = String(raw.explanation ?? '').trim();
  if (!prompt) throw unusableQuestion('énoncé vide');
  if (!explanation) throw unusableQuestion('explication vide');
  if (!Array.isArray(raw.options) || raw.options.length !== 4) {
    throw unusableQuestion('un QCM doit comporter exactement 4 options');
  }
  const options = raw.options.map((option) => String(option ?? '').replace(/\s+/g, ' ').trim());
  const keys = new Set(options.map(foldKey));
  if (options.some((option) => !option || !foldKey(option)) || keys.size !== 4) {
    throw unusableQuestion('options vides ou en double');
  }
  if (!Number.isInteger(raw.correctIndex) || raw.correctIndex < 0 || raw.correctIndex > 3) {
    throw unusableQuestion('indice de bonne réponse invalide');
  }
  return { prompt, options, correctIndex: raw.correctIndex, explanation };
}

function normalizeGeneratedQuestions(kind, rawQuestions) {
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    throw unusableQuestion('aucune question générée');
  }
  return rawQuestions.map((raw) => {
    if (!raw || typeof raw !== 'object') throw unusableQuestion('question absente');
    const prompt = String(raw.prompt ?? '').trim();
    const explanation = String(raw.explanation ?? '').trim();
    if (!explanation) throw unusableQuestion('explication vide');

    if (kind === 'qcm') {
      return { type: 'qcm', ...normalizeQcmDraft(raw) };
    }
    if (kind === 'true_false') {
      if (!prompt) throw unusableQuestion('énoncé vide');
      if (raw.correctIndex !== 0 && raw.correctIndex !== 1) throw unusableQuestion('réponse Vrai/Faux invalide');
      return {
        type: 'true_false',
        prompt,
        options: ['Vrai', 'Faux'],
        answer: { correctIndex: raw.correctIndex },
        explanation,
      };
    }
    if (kind === 'fill_blank') {
      if (!prompt) throw unusableQuestion('énoncé vide');
      if (!/_{2,}/.test(prompt)) throw unusableQuestion('texte à trous sans trou « ___ »');
      const answers = normalizeAnswers(raw.answers);
      return { type: 'fill_blank', prompt, options: null, answer: { answers }, explanation };
    }
    if (kind === 'definition') {
      const definition = String(raw.definition ?? '').trim();
      if (!definition) throw unusableQuestion('définition vide');
      const term = String(raw.term ?? '').replace(/\s+/g, ' ').trim();
      if (!term) throw unusableQuestion('terme vide');
      const variants = Array.isArray(raw.acceptedAnswers)
        ? raw.acceptedAnswers.filter((item) => typeof item === 'string')
        : [];
      const answers = normalizeAnswers([term, ...variants]);
      const quoted = definition
        .split(/\r?\n/)
        .map((line) => `> ${line}`.trimEnd())
        .join('\n');
      return {
        type: 'definition',
        prompt: `Quel terme correspond à la définition suivante ?\n\n${quoted}`,
        options: null,
        answer: { answers },
        explanation,
      };
    }
    throw unusableQuestion(`type inconnu « ${kind} »`);
  });
}

// ── Invite de génération ────────────────────────────────────────────────────

function buildQuizGenerationMessages({ chapter, kind, difficulty, questionCount, contextText }) {
  const system = [
    'Tu es un professeur agrégé qui prépare des questions de révision en français.',
    `Tu dois rédiger exactement ${questionCount} questions de type « ${KIND_LABELS[kind]} » de niveau ${DIFFICULTY_LABELS[difficulty]} sur le chapitre « ${chapter.title} » (matière : ${chapter.subjectName}).`,
    "Fonde chaque question, sa réponse et son explication sur les extraits de cours fournis. N'introduis aucun fait, aucune date, aucune formule ni aucun exemple absent des extraits. Pour les QCM, tu peux construire des distracteurs plausibles à partir d'erreurs fréquentes.",
    DIFFICULTY_GUIDANCE[difficulty],
    KIND_GUIDANCE[kind],
    `Consignes de forme : rédige tout en français ; utilise LaTeX uniquement entre $...$ pour les formules en ligne et $$...$$ pour les formules centrées (jamais \\( \\) ni \\[ \\]). Varie les formulations et les notions d'une question à l'autre, sans doublon ni question trop proche. Chaque question doit être compréhensible seule, sans faire référence aux extraits.`,
    'Le champ "explanation" est obligatoire pour chaque question : il justifie la bonne réponse en 1 à 3 phrases, avec un rappel de cours si utile.',
  ].join('\n');

  const user = [
    `Chapitre : ${chapter.title}`,
    `Matière : ${chapter.subjectName}`,
    'Extraits du cours :',
    '<extraits>',
    contextText,
    '</extraits>',
    `Rédige maintenant exactement ${questionCount} questions de type « ${KIND_LABELS[kind]} » (niveau ${DIFFICULTY_LABELS[difficulty]}).`,
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

// ── Sessions ────────────────────────────────────────────────────────────────

function mapSessionSummary(row) {
  return {
    id: row.id,
    chapterId: row.chapter_id,
    kind: row.kind,
    difficulty: row.difficulty,
    questionCount: row.question_count,
    feedbackMode: row.feedback_mode,
    status: row.status,
    correctCount: row.correct_count,
    answeredCount: row.answered_count,
    xpEarned: row.xp_earned,
    createdAt: row.created_at,
    completedAt: row.completed_at ?? null,
  };
}

function validateCreatePayload(body) {
  rejectUnknownKeys(body, ['kind', 'resourceIds', 'questionCount', 'difficulty', 'feedbackMode']);
  const kind = parseEnum(body.kind, QUIZ_KINDS, { field: 'Le type de questions' });
  const difficulty = parseEnum(body.difficulty, QUIZ_DIFFICULTIES, { field: 'La difficulté' });
  if (!Number.isInteger(body.questionCount) || !QUIZ_QUESTION_COUNTS.includes(body.questionCount)) {
    throw HttpError.badRequest(
      `Le nombre de questions doit être ${QUIZ_QUESTION_COUNTS.join(', ')}.`,
    );
  }
  const feedbackMode =
    body.feedbackMode === undefined
      ? 'immediate'
      : parseEnum(body.feedbackMode, QUIZ_FEEDBACK_MODES, { field: 'Le mode de correction' });
  return { kind, difficulty, questionCount: body.questionCount, feedbackMode };
}

/**
 * Génère une série de questions par IA à partir des ressources choisies, puis
 * persiste questions + session + questions de session dans une transaction.
 * En cas d'échec IA ou de validation, rien n'est enregistré.
 */
export async function createQuizSession(db, rawChapterId, rawBody) {
  const chapter = assertChapter(db, rawChapterId);
  const body = requireObjectBody(rawBody);
  const { kind, difficulty, questionCount, feedbackMode } = validateCreatePayload(body);

  const resources = resolveResources(db, chapter.id, body.resourceIds);
  if (resources.length === 0) {
    throw new HttpError(
      422,
      'NO_RESOURCES',
      "Ce chapitre ne contient aucune ressource : importez un cours pour générer des questions.",
    );
  }

  const context = buildContextExcerpt(db, resources, { query: '', maxTokens: 5000, allowEmpty: false });
  const messages = buildQuizGenerationMessages({
    chapter,
    kind,
    difficulty,
    questionCount,
    contextText: context.text,
  });
  const result = await generateJson(db, {
    messages,
    schema: buildQuizSchema(kind, questionCount),
    maxTokens: Math.min(8192, 900 + 260 * questionCount),
  });

  const drafts = normalizeGeneratedQuestions(kind, result.data.questions);
  const resourceId = resources.length === 1 ? resources[0].id : null;

  const sessionId = transaction(db, () => {
    const sessionRow = db
      .prepare(
        `INSERT INTO quiz_sessions (chapter_id, kind, difficulty, question_count, feedback_mode, status)
         VALUES (?, ?, ?, ?, ?, 'in_progress')
         RETURNING id`,
      )
      .get(chapter.id, kind, difficulty, questionCount, feedbackMode);

    const insertSessionQuestion = db.prepare(
      'INSERT INTO quiz_session_questions (session_id, question_id, position) VALUES (?, ?, ?)',
    );
    drafts.forEach((draft, position) => {
      const question = insertQuestionRow(db, {
        chapterId: chapter.id,
        resourceId,
        type: draft.type,
        difficulty,
        prompt: draft.prompt,
        options: draft.options,
        answer: draft.answer ?? { correctIndex: draft.correctIndex },
        explanation: draft.explanation,
        origin: 'ai',
      });
      insertSessionQuestion.run(sessionRow.id, question.id, position);
    });
    return sessionRow.id;
  });

  return { ...getQuizSession(db, sessionId), generation: generationInfo(result) };
}

export function listQuizSessions(db, rawChapterId) {
  const chapter = assertChapter(db, rawChapterId);
  return db
    .prepare('SELECT * FROM quiz_sessions WHERE chapter_id = ? ORDER BY created_at DESC, id DESC LIMIT 50')
    .all(chapter.id)
    .map(mapSessionSummary);
}

/**
 * Supprime une série de quiz ainsi que les questions générées qui n'appartiennent
 * qu'à elle (leurs entrées de révision sont supprimées en cascade).
 */
export function deleteQuizSession(db, rawId) {
  const id = parseId(rawId);
  const session = getLiveSessionRow(db, id);
  if (!session) throw HttpError.notFound('Série de quiz introuvable.');

  transaction(db, () => {
    const questionIds = db
      .prepare('SELECT question_id FROM quiz_session_questions WHERE session_id = ?')
      .all(id)
      .map((row) => row.question_id);
    db.prepare('DELETE FROM quiz_sessions WHERE id = ?').run(id);
    const deleteOrphan = db.prepare(
      `DELETE FROM questions
       WHERE id = ?
         AND NOT EXISTS (SELECT 1 FROM quiz_session_questions WHERE question_id = questions.id)`,
    );
    for (const questionId of questionIds) deleteOrphan.run(questionId);
  });
}

export function buildQuestionFeedback(question, { answered, userAnswerDisplay, isCorrect, semantic = false } = {}) {
  const isChoice = question.type === 'qcm' || question.type === 'true_false';
  const expected = isChoice
    ? (question.options?.[question.correctIndex] ?? null)
    : (question.answers?.[0] ?? null);
  const feedback = {
    revealed: true,
    answered: Boolean(answered),
    correct: Boolean(answered && isCorrect),
    expected,
    explanation: question.explanation,
  };
  if (isChoice) feedback.correctIndex = question.correctIndex;
  else feedback.acceptedAnswers = question.answers ?? [];
  if (answered) {
    feedback.userAnswer = userAnswerDisplay;
    if (semantic) feedback.semantic = true;
  }
  return feedback;
}

function loadJoinedQuestions(db, sessionId) {
  return db
    .prepare(
      `SELECT sq.id AS sq_id, sq.position AS sq_position, sq.user_answer AS sq_user_answer,
              sq.is_correct AS sq_is_correct, sq.answered_at AS sq_answered_at,
              q.id, q.chapter_id, q.resource_id, q.type, q.difficulty, q.prompt,
              q.options_json, q.answer_json, q.explanation, q.origin, q.created_at
       FROM quiz_session_questions sq
       JOIN questions q ON q.id = sq.question_id
       WHERE sq.session_id = ?
       ORDER BY sq.position`,
    )
    .all(sessionId);
}

function computeResults(session, rows) {
  const total = session.question_count;
  const answeredRows = rows.filter((row) => row.sq_answered_at !== null);
  const wrongPositions = answeredRows.filter((row) => row.sq_is_correct === 0).map((row) => row.sq_position);
  const unansweredPositions = rows.filter((row) => row.sq_answered_at === null).map((row) => row.sq_position);
  const correctCount = answeredRows.filter((row) => row.sq_is_correct === 1).length;
  return {
    total,
    answered: answeredRows.length,
    correctCount,
    wrongCount: wrongPositions.length,
    unansweredCount: unansweredPositions.length,
    scorePercent: total > 0 ? Math.round((correctCount / total) * 100) : 0,
    xpEarned: session.xp_earned,
    wrongPositions,
    unansweredPositions,
  };
}

/** Détail complet d'une session : questions, feedback selon la règle de révélation, résultats. */
/** Série active : son chapitre et sa matière doivent être hors corbeille. */
function getLiveSessionRow(db, id) {
  return db
    .prepare(
      `SELECT qs.* FROM quiz_sessions qs
       JOIN chapters c ON c.id = qs.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
       WHERE qs.id = ?`,
    )
    .get(id);
}

export function getQuizSession(db, rawId) {
  const id = parseId(rawId);
  const session = getLiveSessionRow(db, id);
  if (!session) throw HttpError.notFound('Série de quiz introuvable.');

  const rows = loadJoinedQuestions(db, id);
  const completed = session.status === 'completed';

  const questions = rows.map((row) => {
    const question = mapQuestionRow(row);
    const answered = row.sq_answered_at !== null;
    const revealed = completed || (session.feedback_mode === 'immediate' && answered);
    const isChoice = question.type === 'qcm' || question.type === 'true_false';
    const userAnswer = answered
      ? isChoice
        ? Number(row.sq_user_answer)
        : row.sq_user_answer
      : null;
    const userAnswerLabel = answered
      ? isChoice
        ? (question.options?.[Number(row.sq_user_answer)] ?? null)
        : row.sq_user_answer
      : null;

    let feedback;
    if (revealed) {
      feedback = buildQuestionFeedback(question, {
        answered,
        userAnswerDisplay: userAnswerLabel,
        isCorrect: row.sq_is_correct === 1,
      });
      attachQuestionPassage(db, question, feedback, row.sq_is_correct === 1);
    } else {
      feedback = { revealed: false };
    }

    return {
      position: row.sq_position,
      questionId: question.id,
      type: question.type,
      prompt: question.prompt,
      options: question.options,
      answered,
      userAnswer,
      userAnswerLabel,
      isCorrect: revealed && answered ? row.sq_is_correct === 1 : null,
      revealed,
      feedback,
    };
  });

  return {
    ...mapSessionSummary(session),
    questions,
    results: completed ? computeResults(session, rows) : null,
  };
}

function parsePosition(rawPosition) {
  if (typeof rawPosition === 'string' && /^(0|[1-9]\d{0,8})$/.test(rawPosition)) {
    return Number(rawPosition);
  }
  throw HttpError.badRequest('Position de question invalide.');
}

export function parseAnswerValue(question, rawAnswer) {
  if (question.type === 'qcm' || question.type === 'true_false') {
    const optionCount = Array.isArray(question.options) ? question.options.length : 0;
    let index = rawAnswer;
    if (typeof rawAnswer === 'string' && /^\d$/.test(rawAnswer.trim())) index = Number(rawAnswer.trim());
    if (!Number.isInteger(index) || index < 0 || index >= optionCount) {
      throw HttpError.badRequest(
        `La réponse doit être l'indice d'une option (entre 0 et ${Math.max(0, optionCount - 1)}).`,
      );
    }
    return { stored: String(index), display: question.options[index], index };
  }
  if (typeof rawAnswer !== 'string') {
    throw HttpError.badRequest('La réponse doit être un texte.');
  }
  const answer = rawAnswer.replace(/\r\n?/g, '\n').trim();
  if (!answer) throw HttpError.badRequest('La réponse ne peut pas être vide.');
  if (answer.length > MAX_TEXT_ANSWER_CHARS) {
    throw HttpError.badRequest(`La réponse ne doit pas dépasser ${MAX_TEXT_ANSWER_CHARS} caractères.`);
  }
  return { stored: answer, display: answer, index: null };
}

export async function checkSemanticEquivalence(db, { question, userAnswer }) {
  const messages = [
    {
      role: 'system',
      content: [
        "Tu es un correcteur pédagogique strict qui vérifie si la réponse libre d'un élève est équivalente à une réponse attendue.",
        'Règles pour "equivalent" = true : la réponse de l\'élève désigne exactement la même notion, le même terme, la même valeur ou la même formule que l\'une des réponses attendues. Tolère uniquement la casse, les accents, la ponctuation, les espaces, le pluriel/singulier, une petite faute d\'orthographe ou de frappe, une notation mathématique équivalente (par exemple 1/2 et 0,5) ou une formule algébriquement équivalente.',
        'Règles pour "equivalent" = false : concept voisin ou plus général, réponse incomplète ou ambiguë, valeur numérique différente, formule non équivalente, ou réponse contenant une erreur.',
        'Rédige la "justification" en français, en une phrase courte.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        `Question : ${question.prompt}`,
        `Réponses attendues : ${(question.answers ?? []).map((answer) => `« ${answer} »`).join(', ')}`,
        `Réponse de l'élève : « ${userAnswer} »`,
        '',
        "La réponse de l'élève est-elle équivalente à l'une des réponses attendues ?",
      ].join('\n'),
    },
  ];
  const result = await generateJson(db, {
    messages,
    schema: SEMANTIC_CHECK_SCHEMA,
    temperature: 0,
    maxTokens: 300,
  });
  return result.data.equivalent === true;
}

/**
 * Répond à une question d'une série. En cas d'erreur IA (vérification sémantique),
 * aucune réponse n'est enregistrée. Auto-complète la série quand la dernière
 * question reçoit sa réponse.
 */
export async function answerQuizQuestion(db, rawSessionId, rawPosition, rawBody) {
  const sessionId = parseId(rawSessionId);
  const position = parsePosition(rawPosition);
  const session = getLiveSessionRow(db, sessionId);
  if (!session) throw HttpError.notFound('Série de quiz introuvable.');
  if (session.status === 'completed') {
    throw HttpError.conflict('SESSION_COMPLETED', 'Cette série est déjà terminée.');
  }

  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['answer', 'semanticCheck']);
  if (body.answer === undefined) throw HttpError.badRequest('Le champ « answer » est obligatoire.');
  if (body.semanticCheck !== undefined && typeof body.semanticCheck !== 'boolean') {
    throw HttpError.badRequest('Le champ « semanticCheck » doit être un booléen.');
  }

  const row = db
    .prepare(
      `SELECT sq.id AS sq_id, sq.position AS sq_position, sq.user_answer AS sq_user_answer,
              sq.is_correct AS sq_is_correct, sq.answered_at AS sq_answered_at,
              q.id, q.chapter_id, q.resource_id, q.type, q.difficulty, q.prompt,
              q.options_json, q.answer_json, q.explanation, q.origin, q.created_at
       FROM quiz_session_questions sq
       JOIN questions q ON q.id = sq.question_id
       WHERE sq.session_id = ? AND sq.position = ?`,
    )
    .get(sessionId, position);
  if (!row) throw HttpError.notFound('Question introuvable dans cette série.');
  if (row.sq_answered_at !== null) {
    throw HttpError.conflict('ALREADY_ANSWERED', 'Cette question a déjà été répondue.');
  }

  const question = mapQuestionRow(row);
  const parsed = parseAnswerValue(question, body.answer);

  let correct;
  let semanticAccepted = false;
  if (question.type === 'qcm' || question.type === 'true_false') {
    correct = parsed.index === question.correctIndex;
  } else {
    const accepted = question.answers ?? [];
    correct = matchesAcceptedAnswer(parsed.stored, accepted);
    if (!correct && body.semanticCheck === true && isNearAnswer(parsed.stored, accepted)) {
      const equivalent = await checkSemanticEquivalence(db, { question, userAnswer: parsed.stored });
      if (equivalent) {
        correct = true;
        semanticAccepted = true;
      }
    }
  }

  const outcome = transaction(db, () => {
    const fresh = getLiveSessionRow(db, sessionId);
    if (!fresh) throw HttpError.notFound('Série de quiz introuvable.');
    if (fresh.status === 'completed') {
      throw HttpError.conflict('SESSION_COMPLETED', 'Cette série est déjà terminée.');
    }

    const guard = db
      .prepare(
        `UPDATE quiz_session_questions
         SET user_answer = ?, is_correct = ?, answered_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ? AND answered_at IS NULL`,
      )
      .run(parsed.stored, correct ? 1 : 0, row.sq_id);
    if (Number(guard.changes) === 0) {
      throw HttpError.conflict('ALREADY_ANSWERED', 'Cette question a déjà été répondue.');
    }

    if (!correct) {
      // Une erreur de quiz entre immédiatement dans le plan de révision guidée.
      recordQuizMistake(db, { questionId: row.id, chapterId: row.chapter_id });
    }

    let xpEarned = 0;
    if (correct) {
      xpEarned += XP.quizCorrect;
      grantXp(db, {
        action: 'quiz_correct',
        xp: XP.quizCorrect,
        sourceType: 'quiz_session_question',
        sourceId: row.sq_id,
      });
    }

    const counts = db
      .prepare(
        `SELECT
           SUM(CASE WHEN answered_at IS NOT NULL THEN 1 ELSE 0 END) AS answered,
           SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) AS correct
         FROM quiz_session_questions WHERE session_id = ?`,
      )
      .get(sessionId);
    const answeredCount = Number(counts.answered) || 0;
    const correctCount = Number(counts.correct) || 0;
    const autoComplete = answeredCount >= fresh.question_count;

    if (autoComplete) {
      xpEarned += XP.quizComplete;
      grantXp(db, {
        action: 'quiz_complete',
        xp: XP.quizComplete,
        sourceType: 'quiz_session',
        sourceId: sessionId,
      });
      db.prepare(
        `UPDATE quiz_sessions
         SET status = 'completed', completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
             answered_count = ?, correct_count = ?, xp_earned = xp_earned + ?
         WHERE id = ?`,
      ).run(answeredCount, correctCount, xpEarned, sessionId);
    } else {
      db.prepare(
        'UPDATE quiz_sessions SET answered_count = ?, correct_count = ?, xp_earned = xp_earned + ? WHERE id = ?',
      ).run(answeredCount, correctCount, xpEarned, sessionId);
    }

    return { xpEarned };
  });

  const detail = getQuizSession(db, sessionId);
  const completed = detail.status === 'completed';
  const reveal = completed || session.feedback_mode === 'immediate';
  const feedback = reveal
    ? buildQuestionFeedback(question, {
        answered: true,
        userAnswerDisplay: parsed.display,
        isCorrect: correct,
        semantic: semanticAccepted,
      })
    : { revealed: false };
  if (reveal) attachQuestionPassage(db, question, feedback, correct);

  return {
    position,
    answered: true,
    feedback,
    session: mapSessionSummary(db.prepare('SELECT * FROM quiz_sessions WHERE id = ?').get(sessionId)),
    completed,
    results: completed ? detail.results : null,
    xpEarned: outcome.xpEarned,
    gamification: getGamificationSummary(db),
  };
}

/**
 * Termine une série en cours (les questions sans réponse comptent comme non réussies).
 * Idempotent : un second appel ne réattribue aucun XP. Le bonus de fin n'est accordé
 * que si au moins une question a reçu une réponse.
 */
export function completeQuizSession(db, rawSessionId) {
  const sessionId = parseId(rawSessionId);
  const session = getLiveSessionRow(db, sessionId);
  if (!session) throw HttpError.notFound('Série de quiz introuvable.');

  let alreadyCompleted = session.status === 'completed';
  let xpEarned = 0;

  if (!alreadyCompleted) {
    transaction(db, () => {
      const fresh = getLiveSessionRow(db, sessionId);
      if (!fresh) throw HttpError.notFound('Série de quiz introuvable.');
      if (fresh.status === 'completed') {
        alreadyCompleted = true;
        return;
      }
      const counts = db
        .prepare(
          `SELECT
             SUM(CASE WHEN answered_at IS NOT NULL THEN 1 ELSE 0 END) AS answered,
             SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) AS correct
           FROM quiz_session_questions WHERE session_id = ?`,
        )
        .get(sessionId);
      const answeredCount = Number(counts.answered) || 0;
      const correctCount = Number(counts.correct) || 0;

      if (answeredCount > 0) {
        xpEarned = XP.quizComplete;
        grantXp(db, {
          action: 'quiz_complete',
          xp: XP.quizComplete,
          sourceType: 'quiz_session',
          sourceId: sessionId,
        });
      }
      db.prepare(
        `UPDATE quiz_sessions
         SET status = 'completed', completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
             answered_count = ?, correct_count = ?, xp_earned = xp_earned + ?
         WHERE id = ?`,
      ).run(answeredCount, correctCount, xpEarned, sessionId);
    });
  }

  const detail = getQuizSession(db, sessionId);
  return {
    ...detail,
    xpEarned,
    alreadyCompleted,
    gamification: getGamificationSummary(db),
  };
}

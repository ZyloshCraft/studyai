/**
 * Révision guidée : plan du jour (erreurs de quiz, répétition espacée) et
 * chapitres délaissés, puis correction d'une question et replanification.
 */

import { HttpError } from '../../lib/http-error.js';
import { parseId, rejectUnknownKeys, requireObjectBody } from '../../lib/validators.js';
import { transaction } from '../../db/index.js';
import { XP, getGamificationSummary, grantXp, localDay, shiftDay } from '../gamification/gamification.service.js';
import {
  buildQuestionFeedback,
  checkSemanticEquivalence,
  isNearAnswer,
  mapQuestionRow,
  matchesAcceptedAnswer,
  parseAnswerValue,
} from '../quiz/quiz.service.js';
import { attachQuestionPassage } from '../practice/passages.js';
import {
  REVIEW_NEGLECT_DAYS,
  REVIEW_NEGLECT_LIMIT,
  REVIEW_PLAN_LIMIT,
  dayDiff,
  scheduleReview,
  syncReviewErrors,
} from './review-schedule.js';

function parseJsonColumn(text, fallback) {
  if (typeof text !== 'string' || !text) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function loadDueRows(db, today) {
  return db
    .prepare(
      `SELECT ri.*, q.type AS q_type, q.difficulty AS q_difficulty, q.prompt AS q_prompt,
              q.options_json AS q_options_json,
              c.title AS chapter_title, c.subject_id AS subject_id, s.name AS subject_name
       FROM review_items ri
       JOIN questions q ON q.id = ri.question_id
       JOIN chapters c ON c.id = ri.chapter_id
       JOIN subjects s ON s.id = c.subject_id
       WHERE ri.due_day <= ? AND c.deleted_at IS NULL AND s.deleted_at IS NULL
       ORDER BY CASE WHEN ri.last_result = 0 THEN 0 ELSE 1 END, ri.due_day ASC, ri.id ASC`,
    )
    .all(today);
}

/** Question prête à réviser : jamais de bonne réponse ni d'explication avant validation. */
function mapPlanItem(row, today) {
  const options = parseJsonColumn(row.q_options_json, null);
  return {
    id: row.id,
    questionId: row.question_id,
    chapterId: row.chapter_id,
    chapterTitle: row.chapter_title,
    subjectId: row.subject_id,
    subjectName: row.subject_name,
    type: row.q_type,
    difficulty: row.q_difficulty,
    prompt: row.q_prompt,
    options: Array.isArray(options) ? options : null,
    reason: row.last_result === 0 ? 'error' : 'due',
    dueDay: row.due_day,
    overdueDays: Math.max(0, dayDiff(row.due_day, today)),
    intervalDays: row.interval_days,
    repetitions: row.repetitions,
    lapses: row.lapses,
    ease: row.ease,
    lastReviewedAt: row.last_reviewed_at ?? null,
  };
}

/**
 * Chapitres disposant d'au moins une ressource texte et non pratiqués depuis
 * plus de 7 jours (ou jamais) : quiz, exercices, révision guidée et tuteur comptent.
 */
function getNeglectedChapters(db, today) {
  const staleBefore = shiftDay(today, -REVIEW_NEGLECT_DAYS);
  const chapters = db
    .prepare(
      `SELECT c.id, c.title, c.subject_id, s.name AS subject_name,
              (SELECT COUNT(*) FROM resources r WHERE r.chapter_id = c.id AND r.deleted_at IS NULL) AS resource_count
       FROM chapters c
       JOIN subjects s ON s.id = c.subject_id
       WHERE c.deleted_at IS NULL AND s.deleted_at IS NULL
         AND EXISTS (
           SELECT 1 FROM resources r
           WHERE r.chapter_id = c.id AND r.deleted_at IS NULL
             AND r.extraction_status = 'ready' AND length(trim(r.content)) > 0
         )`,
    )
    .all();

  const practiceRows = db
    .prepare(
      `SELECT activity.chapter_id AS chapter_id, MAX(activity.ts) AS last_at
       FROM (
         SELECT qs.chapter_id AS chapter_id, sq.answered_at AS ts
         FROM quiz_session_questions sq
         JOIN quiz_sessions qs ON qs.id = sq.session_id
         WHERE sq.answered_at IS NOT NULL
         UNION ALL
         SELECT e.chapter_id, es.created_at
         FROM exercise_submissions es
         JOIN exercises e ON e.id = es.exercise_id
         UNION ALL
         SELECT ri.chapter_id, ri.last_reviewed_at
         FROM review_items ri
         WHERE ri.last_reviewed_at IS NOT NULL
         UNION ALL
         SELECT ct.chapter_id, cm.created_at
         FROM chat_messages cm
         JOIN chat_threads ct ON ct.id = cm.thread_id
       ) activity
       GROUP BY activity.chapter_id`,
    )
    .all();
  const lastByChapter = new Map(practiceRows.map((row) => [row.chapter_id, row.last_at]));

  const neglected = [];
  for (const chapter of chapters) {
    const lastPracticedAt = lastByChapter.get(chapter.id) ?? null;
    const lastDay = lastPracticedAt ? String(lastPracticedAt).slice(0, 10) : null;
    if (lastDay && lastDay > staleBefore) continue;
    neglected.push({
      chapterId: chapter.id,
      title: chapter.title,
      subjectId: chapter.subject_id,
      subjectName: chapter.subject_name,
      resourceCount: Number(chapter.resource_count) || 0,
      lastPracticedAt,
      daysSince: lastDay ? Math.max(0, dayDiff(lastDay, today)) : null,
      reason: lastDay ? 'stale' : 'never',
      thresholdDays: REVIEW_NEGLECT_DAYS,
    });
  }

  neglected.sort((a, b) => {
    if (a.lastPracticedAt === null && b.lastPracticedAt === null) return a.chapterId - b.chapterId;
    if (a.lastPracticedAt === null) return -1;
    if (b.lastPracticedAt === null) return 1;
    if (a.lastPracticedAt !== b.lastPracticedAt) return a.lastPracticedAt < b.lastPracticedAt ? -1 : 1;
    return a.chapterId - b.chapterId;
  });
  return neglected.slice(0, REVIEW_NEGLECT_LIMIT);
}

/** Plan du jour : file de questions dues (12 max par série) + chapitres délaissés. */
export function getReviewToday(db, { now = new Date() } = {}) {
  const today = localDay(now);
  syncReviewErrors(db, today);

  const dueRows = loadDueRows(db, today);
  const dueCount = dueRows.length;
  const errorCount = dueRows.filter((row) => row.last_result === 0).length;
  const reviewedToday =
    Number(
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM review_events re
           JOIN chapters c ON c.id = re.chapter_id AND c.deleted_at IS NULL
           JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
           WHERE re.reviewed_day = ?`,
        )
        .get(today).n,
    ) || 0;
  const totalItems =
    Number(
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM review_items ri
           JOIN chapters c ON c.id = ri.chapter_id AND c.deleted_at IS NULL
           JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL`,
        )
        .get().n,
    ) || 0;
  const nextRow = db
    .prepare(
      `SELECT MIN(ri.due_day) AS day FROM review_items ri
       JOIN chapters c ON c.id = ri.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
       WHERE ri.due_day > ?`,
    )
    .get(today);
  const items = dueRows.slice(0, REVIEW_PLAN_LIMIT).map((row) => mapPlanItem(row, today));

  return {
    today,
    items,
    neglectedChapters: getNeglectedChapters(db, today),
    summary: {
      today,
      dueCount,
      errorCount,
      reviewCount: Math.max(0, dueCount - errorCount),
      reviewedToday,
      plannedToday: reviewedToday + dueCount,
      totalItems,
      nextDueDay: nextRow?.day ?? null,
      limit: REVIEW_PLAN_LIMIT,
      shownCount: items.length,
    },
  };
}

function loadReviewRow(db, itemId) {
  return db
    .prepare(
      `SELECT ri.*,
              q.id AS q_id, q.chapter_id AS q_chapter_id, q.resource_id AS q_resource_id,
              q.type AS q_type, q.difficulty AS q_difficulty, q.prompt AS q_prompt,
              q.options_json AS q_options_json, q.answer_json AS q_answer_json,
              q.explanation AS q_explanation, q.origin AS q_origin, q.created_at AS q_created_at
       FROM review_items ri
       JOIN questions q ON q.id = ri.question_id
       JOIN chapters c ON c.id = ri.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
       WHERE ri.id = ?`,
    )
    .get(itemId);
}

function questionFromRow(row) {
  return mapQuestionRow({
    id: row.q_id,
    chapter_id: row.q_chapter_id,
    resource_id: row.q_resource_id,
    type: row.q_type,
    difficulty: row.q_difficulty,
    prompt: row.q_prompt,
    options_json: row.q_options_json,
    answer_json: row.q_answer_json,
    explanation: row.q_explanation,
    origin: row.q_origin,
    created_at: row.q_created_at,
  });
}

/**
 * Répond à une question due de la révision guidée, la replanifie et renvoie
 * le feedback complet, l'XP éventuel et le plan du jour actualisé.
 * L'item reste intact si la validation ou la vérification sémantique échoue.
 */
export async function answerReviewItem(db, rawItemId, rawBody, { now = new Date() } = {}) {
  const itemId = parseId(rawItemId, 'Identifiant de révision');
  const today = localDay(now);
  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['answer', 'semanticCheck']);
  if (body.answer === undefined) throw HttpError.badRequest('Le champ « answer » est obligatoire.');
  if (body.semanticCheck !== undefined && typeof body.semanticCheck !== 'boolean') {
    throw HttpError.badRequest('Le champ « semanticCheck » doit être un booléen.');
  }

  const row = loadReviewRow(db, itemId);
  if (!row) throw HttpError.notFound('Révision introuvable.');
  if (row.due_day > today) {
    throw HttpError.conflict('REVIEW_NOT_DUE', 'Cette question n’est pas à réviser aujourd’hui.');
  }

  const question = questionFromRow(row);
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
    const fresh = loadReviewRow(db, itemId);
    if (!fresh) throw HttpError.notFound('Révision introuvable.');
    if (fresh.due_day > today) {
      throw HttpError.conflict('REVIEW_NOT_DUE', 'Cette question n’est pas à réviser aujourd’hui.');
    }

    const next = scheduleReview(
      {
        ease: fresh.ease,
        interval_days: fresh.interval_days,
        repetitions: fresh.repetitions,
        lapses: fresh.lapses,
      },
      correct,
      today,
    );

    db.prepare(
      `UPDATE review_items
       SET status = ?, ease = ?, interval_days = ?, repetitions = ?, lapses = ?, due_day = ?,
           last_result = ?, last_reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(
      next.status,
      next.ease,
      next.intervalDays,
      next.repetitions,
      next.lapses,
      next.dueDay,
      next.lastResult,
      itemId,
    );
    db.prepare(
      `INSERT INTO review_events (item_id, question_id, chapter_id, correct, reviewed_day, interval_days)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(itemId, fresh.question_id, fresh.chapter_id, correct ? 1 : 0, today, next.intervalDays);

    let xpEarned = 0;
    if (correct) {
      xpEarned = XP.reviewCorrect;
      grantXp(db, {
        action: 'review_correct',
        xp: XP.reviewCorrect,
        sourceType: 'review_item',
        sourceId: itemId,
        now,
      });
    }
    return { next, xpEarned };
  });

  const feedback = buildQuestionFeedback(question, {
    answered: true,
    userAnswerDisplay: parsed.display,
    isCorrect: correct,
    semantic: semanticAccepted,
  });
  attachQuestionPassage(db, question, feedback, correct);

  return {
    itemId,
    questionId: row.question_id,
    chapterId: row.chapter_id,
    correct,
    feedback,
    xpEarned: outcome.xpEarned,
    schedule: {
      ease: outcome.next.ease,
      intervalDays: outcome.next.intervalDays,
      repetitions: outcome.next.repetitions,
      lapses: outcome.next.lapses,
      status: outcome.next.status,
      dueDay: outcome.next.dueDay,
    },
    gamification: getGamificationSummary(db, now),
    plan: getReviewToday(db, { now }),
  };
}

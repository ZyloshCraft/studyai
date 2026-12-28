/**
 * Planification de la révision guidée : répétition espacée simplifiée (type SM-2)
 * et alimentation de la file par les erreurs de quiz.
 *
 * Règles :
 *   - réponse juste : facilité +0,05 (plafond 3,0) ; intervalles 1, 3, 7 jours,
 *     puis intervalle précédent × facilité (plafond 180 jours) ;
 *   - réponse fausse : facilité -0,2 (plancher 1,3), retour à 1 jour, compteur
 *     de répétitions remis à zéro et une lapse de plus ;
 *   - une erreur de quiz place la question dans la file du jour même.
 */

import { localDay, shiftDay } from '../gamification/gamification.service.js';

export const REVIEW_DEFAULT_EASE = 2.5;
export const REVIEW_MIN_EASE = 1.3;
export const REVIEW_MAX_EASE = 3.0;
export const REVIEW_MAX_INTERVAL_DAYS = 180;
export const REVIEW_LAPSE_INTERVAL_DAYS = 1;
export const REVIEW_MASTERED_INTERVAL_DAYS = 30;
export const REVIEW_NEGLECT_DAYS = 7;
export const REVIEW_PLAN_LIMIT = 12;
export const REVIEW_NEGLECT_LIMIT = 3;

function roundEase(value) {
  const numeric = Number.isFinite(value) ? value : REVIEW_DEFAULT_EASE;
  return Math.round(Math.min(REVIEW_MAX_EASE, Math.max(REVIEW_MIN_EASE, numeric)) * 100) / 100;
}

function positiveInt(value, fallback = 0) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(0, Math.floor(numeric));
}

/** Nombre de jours entre deux jours locaux AAAA-MM-JJ (positif si `toDay` est après `fromDay`). */
export function dayDiff(fromDay, toDay) {
  const from = Date.parse(`${fromDay}T00:00:00Z`);
  const to = Date.parse(`${toDay}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.round((to - from) / 86_400_000);
}

/**
 * Calcule la prochaine échéance d'une question de révision.
 * @param {{ease?: number, interval_days?: number, repetitions?: number, lapses?: number}} item
 * @param {boolean} correct
 * @param {string} [today] Jour local AAAA-MM-JJ.
 */
export function scheduleReview(item, correct, today = localDay()) {
  const easeValue = roundEase(item?.ease ?? REVIEW_DEFAULT_EASE);
  const intervalBefore = positiveInt(item?.interval_days);
  const repetitionsBefore = positiveInt(item?.repetitions);
  const lapsesBefore = positiveInt(item?.lapses);

  if (!correct) {
    return {
      ease: roundEase(easeValue - 0.2),
      intervalDays: REVIEW_LAPSE_INTERVAL_DAYS,
      repetitions: 0,
      lapses: lapsesBefore + 1,
      status: 'learning',
      lastResult: 0,
      dueDay: shiftDay(today, REVIEW_LAPSE_INTERVAL_DAYS),
    };
  }

  const ease = roundEase(easeValue + 0.05);
  const repetitions = repetitionsBefore + 1;
  let intervalDays;
  if (repetitions === 1) intervalDays = 1;
  else if (repetitions === 2) intervalDays = 3;
  else if (repetitions === 3) intervalDays = 7;
  else {
    const base = Math.max(intervalBefore, 7);
    intervalDays = Math.min(REVIEW_MAX_INTERVAL_DAYS, Math.round(base * ease));
  }
  const status =
    intervalDays >= REVIEW_MASTERED_INTERVAL_DAYS ? 'mastered' : repetitions >= 3 ? 'review' : 'learning';
  return {
    ease,
    intervalDays,
    repetitions,
    lapses: lapsesBefore,
    status,
    lastResult: 1,
    dueDay: shiftDay(today, intervalDays),
  };
}

/**
 * Enregistre une erreur de quiz : crée la question dans la file du jour ou
 * remet à zéro son échéance. À appeler dans la transaction de la réponse quiz.
 */
export function recordQuizMistake(db, { questionId, chapterId, today = localDay() }) {
  const existing = db.prepare('SELECT * FROM review_items WHERE question_id = ?').get(questionId);
  if (!existing) {
    db.prepare(
      `INSERT INTO review_items (
         question_id, chapter_id, source, status, ease, interval_days, repetitions, lapses, due_day, last_result
       ) VALUES (?, ?, 'quiz_error', 'learning', ?, 0, 0, 1, ?, 0)`,
    ).run(questionId, chapterId, REVIEW_DEFAULT_EASE, today);
    return;
  }
  db.prepare(
    `UPDATE review_items
     SET chapter_id = ?, status = 'learning', ease = ?, interval_days = 0, repetitions = 0,
         lapses = lapses + 1, due_day = ?, last_result = 0
     WHERE id = ?`,
  ).run(chapterId, roundEase(Number(existing.ease) - 0.2), today, existing.id);
}

/**
 * Importe une seule fois les erreurs de quiz antérieures à la fonctionnalité :
 * questions dont la dernière réponse de quiz est fausse et qui n'ont pas encore
 * d'entrée de révision. Idempotent.
 */
export function syncReviewErrors(db, today = localDay()) {
  db.prepare(
    `INSERT OR IGNORE INTO review_items (
       question_id, chapter_id, source, status, ease, interval_days, repetitions, lapses, due_day, last_result
     )
     SELECT q.id, q.chapter_id, 'backfill', 'learning', ?, 0, 0, 1, ?, 0
     FROM questions q
     JOIN chapters c ON c.id = q.chapter_id AND c.deleted_at IS NULL
     JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
     JOIN (
       SELECT sq.question_id, sq.is_correct,
              ROW_NUMBER() OVER (
                PARTITION BY sq.question_id
                ORDER BY sq.answered_at DESC, sq.id DESC
              ) AS rn
       FROM quiz_session_questions sq
       WHERE sq.answered_at IS NOT NULL
     ) last ON last.question_id = q.id AND last.rn = 1 AND last.is_correct = 0
     WHERE NOT EXISTS (SELECT 1 FROM review_items ri WHERE ri.question_id = q.id)`,
  ).run(REVIEW_DEFAULT_EASE, today);
}

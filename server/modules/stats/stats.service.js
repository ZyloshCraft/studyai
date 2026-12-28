/**
 * Statistiques de progression : agrège uniquement les contenus actifs
 * (matières, chapitres et ressources hors corbeille). Aucun appel IA.
 */

import {
  getGamificationSummary,
  localDay,
  shiftDay,
} from '../gamification/gamification.service.js';

export const HEATMAP_DAYS = 84;
export const RETENTION_DAYS = 30;

const QUESTION_TYPES = [
  { type: 'qcm', label: 'QCM' },
  { type: 'true_false', label: 'Vrai / Faux' },
  { type: 'fill_blank', label: 'Texte à trou' },
  { type: 'definition', label: 'Définition' },
];

function ratio(part, whole) {
  if (!whole) return null;
  return Math.round((part / whole) * 100);
}

export function getStats(db, { now = new Date() } = {}) {
  const today = localDay(now);
  const gamification = getGamificationSummary(db, now);

  const subjects = db
    .prepare(
      `SELECT s.id, s.name,
              (SELECT COUNT(*) FROM chapters c
                WHERE c.subject_id = s.id AND c.deleted_at IS NULL) AS chapters,
              (SELECT COUNT(*) FROM resources r
                 JOIN chapters c ON c.id = r.chapter_id AND c.deleted_at IS NULL
                WHERE c.subject_id = s.id AND r.deleted_at IS NULL) AS resources
       FROM subjects s
       WHERE s.deleted_at IS NULL
       ORDER BY s.position, s.id`,
    )
    .all();

  const quizBySubject = new Map(
    db
      .prepare(
        `SELECT c.subject_id AS subject_id,
                COUNT(*) AS answered,
                COALESCE(SUM(sq.is_correct), 0) AS correct
         FROM quiz_session_questions sq
         JOIN quiz_sessions qs ON qs.id = sq.session_id
         JOIN chapters c ON c.id = qs.chapter_id AND c.deleted_at IS NULL
         JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
         WHERE sq.answered_at IS NOT NULL
         GROUP BY c.subject_id`,
      )
      .all()
      .map((row) => [row.subject_id, row]),
  );

  const reviewBySubject = new Map(
    db
      .prepare(
        `SELECT c.subject_id AS subject_id,
                COUNT(*) AS reviewed,
                COALESCE(SUM(re.correct), 0) AS correct
         FROM review_events re
         JOIN chapters c ON c.id = re.chapter_id AND c.deleted_at IS NULL
         JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
         GROUP BY c.subject_id`,
      )
      .all()
      .map((row) => [row.subject_id, row]),
  );

  const exercisesBySubject = new Map(
    db
      .prepare(
        `SELECT c.subject_id AS subject_id,
                COUNT(*) AS submissions,
                AVG(es.grade) AS average_grade
         FROM exercise_submissions es
         JOIN exercises e ON e.id = es.exercise_id
         JOIN chapters c ON c.id = e.chapter_id AND c.deleted_at IS NULL
         JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
         WHERE es.grade IS NOT NULL
         GROUP BY c.subject_id`,
      )
      .all()
      .map((row) => [row.subject_id, row]),
  );

  const bySubject = subjects.map((subject) => {
    const quiz = quizBySubject.get(subject.id);
    const review = reviewBySubject.get(subject.id);
    const exercises = exercisesBySubject.get(subject.id);
    const answered = Number(quiz?.answered ?? 0);
    const correct = Number(quiz?.correct ?? 0);
    const reviewed = Number(review?.reviewed ?? 0);
    const reviewCorrect = Number(review?.correct ?? 0);
    const combinedAnswered = answered + reviewed;
    const combinedCorrect = correct + reviewCorrect;
    return {
      id: subject.id,
      name: subject.name,
      chapters: Number(subject.chapters) || 0,
      resources: Number(subject.resources) || 0,
      answered,
      correct,
      accuracy: ratio(correct, answered),
      reviewed,
      reviewCorrect,
      reviewAccuracy: ratio(reviewCorrect, reviewed),
      combinedAnswered,
      combinedAccuracy: ratio(combinedCorrect, combinedAnswered),
      exerciseSubmissions: Number(exercises?.submissions ?? 0),
      exerciseAverage:
        exercises && Number.isFinite(Number(exercises.average_grade))
          ? Math.round(Number(exercises.average_grade) * 10) / 10
          : null,
    };
  });

  const quizByType = new Map(
    db
      .prepare(
        `SELECT q.type AS type,
                COUNT(*) AS answered,
                COALESCE(SUM(sq.is_correct), 0) AS correct
         FROM quiz_session_questions sq
         JOIN quiz_sessions qs ON qs.id = sq.session_id
         JOIN chapters c ON c.id = qs.chapter_id AND c.deleted_at IS NULL
         JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
         JOIN questions q ON q.id = sq.question_id
         WHERE sq.answered_at IS NOT NULL
         GROUP BY q.type`,
      )
      .all()
      .map((row) => [row.type, row]),
  );

  const byQuestionType = QUESTION_TYPES.map(({ type, label }) => {
    const row = quizByType.get(type);
    const answered = Number(row?.answered ?? 0);
    const correct = Number(row?.correct ?? 0);
    return { type, label, answered, correct, accuracy: ratio(correct, answered) };
  });

  const totalsRow = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM subjects WHERE deleted_at IS NULL) AS subjects,
         (SELECT COUNT(*) FROM chapters c JOIN subjects s ON s.id = c.subject_id
           WHERE c.deleted_at IS NULL AND s.deleted_at IS NULL) AS chapters,
         (SELECT COUNT(*) FROM resources r
            JOIN chapters c ON c.id = r.chapter_id AND c.deleted_at IS NULL
            JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
           WHERE r.deleted_at IS NULL) AS resources,
         (SELECT COUNT(*) FROM reading_progress rp
            JOIN resources r ON r.id = rp.resource_id AND r.deleted_at IS NULL
            JOIN chapters c ON c.id = r.chapter_id AND c.deleted_at IS NULL
            JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
           WHERE rp.completed = 1) AS resources_completed,
         (SELECT COUNT(*) FROM quiz_session_questions sq
            JOIN quiz_sessions qs ON qs.id = sq.session_id
            JOIN chapters c ON c.id = qs.chapter_id AND c.deleted_at IS NULL
            JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
           WHERE sq.answered_at IS NOT NULL) AS answered_questions,
         (SELECT COALESCE(SUM(sq.is_correct), 0) FROM quiz_session_questions sq
            JOIN quiz_sessions qs ON qs.id = sq.session_id
            JOIN chapters c ON c.id = qs.chapter_id AND c.deleted_at IS NULL
            JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
           WHERE sq.answered_at IS NOT NULL) AS correct_answers,
         (SELECT COUNT(*) FROM review_events re
            JOIN chapters c ON c.id = re.chapter_id AND c.deleted_at IS NULL
            JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL) AS reviewed,
         (SELECT COUNT(*) FROM daily_activity WHERE actions > 0) AS active_days`,
    )
    .get();

  const answeredQuestions = Number(totalsRow.answered_questions) || 0;
  const correctAnswers = Number(totalsRow.correct_answers) || 0;

  const heatStart = shiftDay(today, -(HEATMAP_DAYS - 1));
  const activity = new Map(
    db
      .prepare('SELECT day, xp, actions FROM daily_activity WHERE day >= ? AND day <= ?')
      .all(heatStart, today)
      .map((row) => [row.day, row]),
  );
  let maxXp = 0;
  const heatEntries = [];
  for (let index = 0; index < HEATMAP_DAYS; index += 1) {
    const day = shiftDay(heatStart, index);
    const row = activity.get(day);
    const xp = Number(row?.xp ?? 0);
    if (xp > maxXp) maxXp = xp;
    heatEntries.push({ day, xp, actions: Number(row?.actions ?? 0) });
  }

  const retentionStart = shiftDay(today, -(RETENTION_DAYS - 1));
  const retentionRow = db
    .prepare(
      `SELECT COUNT(*) AS reviewed, COALESCE(SUM(re.correct), 0) AS correct
       FROM review_events re
       JOIN chapters c ON c.id = re.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
       WHERE re.reviewed_day >= ? AND re.reviewed_day <= ?`,
    )
    .get(retentionStart, today);

  const memoryRows = db
    .prepare(
      `SELECT ri.status AS status, COUNT(*) AS n
       FROM review_items ri
       JOIN chapters c ON c.id = ri.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
       GROUP BY ri.status`,
    )
    .all();
  const memoryByStatus = new Map(memoryRows.map((row) => [row.status, Number(row.n) || 0]));
  const dueToday =
    Number(
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM review_items ri
           JOIN chapters c ON c.id = ri.chapter_id AND c.deleted_at IS NULL
           JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
           WHERE ri.due_day <= ?`,
        )
        .get(today).n,
    ) || 0;
  const learning = memoryByStatus.get('learning') ?? 0;
  const review = memoryByStatus.get('review') ?? 0;
  const mastered = memoryByStatus.get('mastered') ?? 0;

  const retentionReviewed = Number(retentionRow.reviewed) || 0;
  const retentionCorrect = Number(retentionRow.correct) || 0;

  return {
    today,
    gamification,
    totals: {
      subjects: Number(totalsRow.subjects) || 0,
      chapters: Number(totalsRow.chapters) || 0,
      resources: Number(totalsRow.resources) || 0,
      resourcesCompleted: Number(totalsRow.resources_completed) || 0,
      answeredQuestions,
      correctAnswers,
      accuracy: ratio(correctAnswers, answeredQuestions),
      reviewed: Number(totalsRow.reviewed) || 0,
      activeDays: Number(totalsRow.active_days) || 0,
    },
    bySubject,
    byQuestionType,
    heatmap: {
      periodDays: HEATMAP_DAYS,
      startDay: heatStart,
      endDay: today,
      maxXp,
      entries: heatEntries,
    },
    retention: {
      days: RETENTION_DAYS,
      startDay: retentionStart,
      endDay: today,
      reviewed: retentionReviewed,
      correct: retentionCorrect,
      rate: ratio(retentionCorrect, retentionReviewed),
    },
    memory: {
      total: learning + review + mastered,
      learning,
      review,
      mastered,
      dueToday,
    },
  };
}

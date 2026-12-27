/**
 * Libellés et petits utilitaires de la révision guidée (plan du jour,
 * répétition espacée, chapitres délaissés).
 */

import { quizKindLabel } from './practice.js';

export const REVIEW_REASON_LABELS = {
  error: 'Erreur de quiz',
  due: 'Révision espacée',
};

export function reviewReasonLabel(reason) {
  return REVIEW_REASON_LABELS[reason] ?? 'À revoir';
}

export const REVIEW_STATUS_LABELS = {
  learning: 'En apprentissage',
  review: 'En révision',
  mastered: 'Maîtrisée',
};

export function reviewStatusLabel(status) {
  return REVIEW_STATUS_LABELS[status] ?? String(status ?? '—');
}

export function reviewQuestionKindLabel(type) {
  return quizKindLabel(type);
}

function parseDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const date = new Date(`${day}T12:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

const longDayFormatter = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

const shortDayFormatter = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
});

/** Jour AAAA-MM-JJ en date lisible (ex. « lundi 29 décembre »), ou « — ». */
export function formatReviewDay(day) {
  const date = parseDay(day);
  if (!date) return '—';
  return longDayFormatter.format(date);
}

/** Jour AAAA-MM-JJ en date courte (ex. « 29 déc. »), ou « — ». */
export function formatReviewDayShort(day) {
  const date = parseDay(day);
  if (!date) return '—';
  return shortDayFormatter.format(date);
}

/** Nombre de jours entre deux jours AAAA-MM-JJ (positif si `toDay` est après `fromDay`). */
export function reviewDayDiff(fromDay, toDay) {
  const from = parseDay(fromDay);
  const to = parseDay(toDay);
  if (!from || !to) return 0;
  return Math.round((to.getTime() - from.getTime()) / 86_400_000);
}

/** Étiquette relative d'une échéance par rapport à aujourd'hui (« aujourd’hui », « demain »…). */
export function relativeDayLabel(day, today) {
  const diff = reviewDayDiff(today, day);
  if (!Number.isFinite(diff) || !parseDay(day)) return '—';
  if (diff === 0) return 'aujourd’hui';
  if (diff === 1) return 'demain';
  if (diff === -1) return 'hier';
  if (diff > 1) return `dans ${diff} jours`;
  return `il y a ${Math.abs(diff)} jours`;
}

/** Retard d'une question due : « 2 jours de retard », ou null si due aujourd'hui ou plus tard. */
export function overdueLabel(overdueDays) {
  const days = Number(overdueDays);
  if (!Number.isFinite(days) || days <= 0) return null;
  return `${days} jour${days > 1 ? 's' : ''} de retard`;
}

/** Texte de la prochaine échéance après une réponse (« dans 3 jours (mardi 30 décembre) »). */
export function nextReviewLabel(schedule) {
  if (!schedule || typeof schedule !== 'object') return '—';
  const interval = Number(schedule.intervalDays) || 0;
  const date = formatReviewDay(schedule.dueDay);
  if (interval <= 0) return 'à revoir aujourd’hui';
  if (interval === 1) return `demain (${date})`;
  return `dans ${interval} jours (${date})`;
}

/** Libellé de l'activité d'un chapitre délaissé. */
export function neglectedActivityLabel(chapter) {
  if (!chapter || chapter.reason === 'never' || !Number.isFinite(chapter.daysSince)) {
    return 'Jamais pratiqué';
  }
  if (chapter.daysSince === 0) return 'Dernière pratique aujourd’hui';
  return `Dernière pratique il y a ${chapter.daysSince} jour${chapter.daysSince > 1 ? 's' : ''}`;
}

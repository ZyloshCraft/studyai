/**
 * Gamification sobre : XP adossée à des actions réelles, niveaux dérivés du total
 * d'XP et série de jours consécutifs (streak) lue dans `daily_activity`.
 */

export const XP = {
  quizCorrect: 10,
  quizComplete: 20,
  exerciseCorrected: 30,
  reviewCorrect: 10,
};

/** Seuil d'XP cumulée pour atteindre le niveau `level` (N1 = 0, N2 = 100, N3 = 300…). */
export function levelThreshold(level) {
  if (!Number.isInteger(level) || level < 1) return 0;
  return 50 * level * (level - 1);
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

/** Jour local de l'utilisateur au format AAAA-MM-JJ. */
export function localDay(date = new Date()) {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) throw new Error('Date invalide pour localDay.');
  return `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(value.getDate())}`;
}

/** Décale un jour AAAA-MM-JJ de `delta` jours (calcul en UTC pour ignorer les changements d'heure). */
export function shiftDay(day, delta) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day ?? ''));
  if (!match) throw new Error(`Jour invalide : « ${day} ».`);
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + delta));
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/**
 * Calcule le niveau et la progression à partir de l'XP totale.
 * @param {number} totalXp
 */
export function levelFromXp(totalXp) {
  const xp = Math.max(0, Math.floor(Number(totalXp) || 0));
  let level = 1;
  while (levelThreshold(level + 1) <= xp) level += 1;
  const levelStartXp = levelThreshold(level);
  const nextLevelXp = levelThreshold(level + 1);
  const xpForNextLevel = nextLevelXp - levelStartXp;
  const xpIntoLevel = xp - levelStartXp;
  return {
    totalXp: xp,
    level,
    levelStartXp,
    nextLevelXp,
    xpIntoLevel,
    xpForNextLevel,
    xpRemaining: nextLevelXp - xp,
    progress: xpForNextLevel > 0 ? xpIntoLevel / xpForNextLevel : 0,
  };
}

/**
 * Série de jours consécutifs se terminant aujourd'hui ou hier.
 * Seuls les jours présents dans `activeDays` comptent.
 */
export function computeStreak(activeDays, today = localDay()) {
  const days = new Set(Array.isArray(activeDays) ? activeDays : []);
  let cursor = today;
  if (!days.has(cursor)) {
    cursor = shiftDay(today, -1);
    if (!days.has(cursor)) return 0;
  }
  let streak = 0;
  while (days.has(cursor)) {
    streak += 1;
    cursor = shiftDay(cursor, -1);
  }
  return streak;
}

/**
 * Enregistre un gain d'XP réel : événement dans `xp_events` + agrégat du jour.
 * À appeler à l'intérieur d'une transaction avec l'action métier.
 */
export function grantXp(db, { action, xp, sourceType = null, sourceId = null, now = new Date() }) {
  if (typeof action !== 'string' || !action.trim()) {
    throw new Error('grantXp : le libellé d’action est obligatoire.');
  }
  if (!Number.isInteger(xp) || xp <= 0) {
    throw new Error('grantXp : xp doit être un entier strictement positif.');
  }
  const day = localDay(now);
  db.prepare('INSERT INTO xp_events (action, xp, source_type, source_id) VALUES (?, ?, ?, ?)').run(
    action.trim(),
    xp,
    sourceType,
    sourceId ?? null,
  );
  db.prepare(
    `INSERT INTO daily_activity (day, xp, actions) VALUES (?, ?, 1)
     ON CONFLICT (day) DO UPDATE SET xp = xp + excluded.xp, actions = actions + 1`,
  ).run(day, xp);
  return day;
}

/** Résumé de progression affiché dans le pied de la barre latérale. */
export function getGamificationSummary(db, now = new Date()) {
  const today = localDay(now);
  const totals = db
    .prepare('SELECT COALESCE(SUM(xp), 0) AS xp, COUNT(*) AS actions FROM xp_events')
    .get();
  const levels = levelFromXp(totals.xp);
  const activeDays = db
    .prepare('SELECT day FROM daily_activity WHERE actions > 0')
    .all()
    .map((row) => row.day);
  const todayRow = db.prepare('SELECT xp, actions FROM daily_activity WHERE day = ?').get(today);
  return {
    ...levels,
    totalActions: totals.actions,
    todayXp: todayRow?.xp ?? 0,
    todayActions: todayRow?.actions ?? 0,
    streak: computeStreak(activeDays, today),
    today,
  };
}

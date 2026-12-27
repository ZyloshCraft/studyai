#!/usr/bin/env node
/**
 * Politique de rétention des sauvegardes StudyAI.
 * Lit sur stdin la liste des dossiers de sauvegarde (un par ligne, format AAAA-MM-JJ_HHMMSS),
 * écrit sur stdout les noms à supprimer.
 *
 * Conserve :
 *   - la dernière sauvegarde de chaque jour, pour les 14 jours les plus récents présents ;
 *   - la dernière sauvegarde de chaque mois, pour les 6 derniers mois calendaires (mois courant inclus).
 * Les entrées qui ne respectent pas le format sont ignorées (jamais supprimées).
 *
 * Usage : node prune-backups.mjs [AAAA-MM-JJ] < liste.txt
 */
const PATTERN = /^(\d{4}-\d{2}-\d{2})_(\d{6})$/;
const KEEP_DAYS = 14;
const KEEP_MONTHS = 6;

function parseDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

function monthKey(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

const todayArg = process.argv[2] || '';
const today = parseDay(todayArg) || (() => {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
})();

const input = await new Promise((resolve, reject) => {
  let text = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => { text += chunk; });
  process.stdin.on('end', () => resolve(text));
  process.stdin.on('error', reject);
});

const lines = input
  .split(/\r?\n/)
  .map((line) => line.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const valid = [...new Set(lines.filter((name) => PATTERN.test(name)))].sort().reverse();
const keep = new Set();

// 1) Une sauvegarde par jour sur les 14 jours les plus récents (la plus récente de chaque jour).
const dailyDays = new Set();
for (const name of valid) {
  const day = name.slice(0, 10);
  if (dailyDays.has(day)) continue;
  if (dailyDays.size >= KEEP_DAYS) break;
  dailyDays.add(day);
  keep.add(name);
}

// 2) La plus récente de chaque mois parmi les 6 derniers mois calendaires.
const allowedMonths = new Set();
for (let offset = 0; offset < KEEP_MONTHS; offset += 1) {
  const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - offset, 1));
  allowedMonths.add(monthKey(d));
}
const keptMonths = new Set();
for (const name of valid) {
  const month = name.slice(0, 7);
  if (!allowedMonths.has(month) || keptMonths.has(month)) continue;
  keptMonths.add(month);
  keep.add(name);
}

for (const name of valid) {
  if (!keep.has(name)) process.stdout.write(`${name}\n`);
}

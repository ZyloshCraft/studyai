import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, api } from './support/helpers.js';
import {
  XP,
  computeStreak,
  getGamificationSummary,
  grantXp,
  levelFromXp,
  levelThreshold,
  localDay,
  shiftDay,
} from '../modules/gamification/gamification.service.js';

test('gamification : seuils de niveau (N1=0, N2=100, N3=300, N4=600)', () => {
  assert.equal(levelThreshold(1), 0);
  assert.equal(levelThreshold(2), 100);
  assert.equal(levelThreshold(3), 300);
  assert.equal(levelThreshold(4), 600);
  assert.equal(levelThreshold(0), 0);
  assert.equal(levelThreshold(-2), 0);

  assert.deepEqual(levelFromXp(0), {
    totalXp: 0,
    level: 1,
    levelStartXp: 0,
    nextLevelXp: 100,
    xpIntoLevel: 0,
    xpForNextLevel: 100,
    xpRemaining: 100,
    progress: 0,
  });

  const almost = levelFromXp(99);
  assert.equal(almost.level, 1);
  assert.equal(almost.xpRemaining, 1);
  assert.equal(almost.progress, 0.99);

  const level2 = levelFromXp(100);
  assert.equal(level2.level, 2);
  assert.equal(level2.levelStartXp, 100);
  assert.equal(level2.nextLevelXp, 300);
  assert.equal(level2.xpForNextLevel, 200);
  assert.equal(level2.xpRemaining, 200);
  assert.equal(level2.progress, 0);

  const level3 = levelFromXp(350);
  assert.equal(level3.level, 3);
  assert.equal(level3.levelStartXp, 300);
  assert.equal(level3.nextLevelXp, 600);
  assert.equal(level3.xpIntoLevel, 50);
  assert.equal(level3.progress, 50 / 300);
  assert.equal(level3.xpRemaining, 250);

  // Valeurs aberrantes : négatives bornées à 0, non numériques à 0, décimales tronquées.
  assert.equal(levelFromXp(-500).totalXp, 0);
  assert.equal(levelFromXp(Number.NaN).level, 1);
  assert.equal(levelFromXp('150').totalXp, 150);
  assert.equal(levelFromXp(150.9).totalXp, 150);
  assert.equal(levelFromXp(1e9).level > 1000, true);
});

test('gamification : streak = jours consécutifs finissant aujourd’hui ou hier', () => {
  // Série arrivant jusqu'à aujourd'hui.
  assert.equal(computeStreak(['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'], '2026-12-23'), 4);
  // Dernier jour actif hier : la série reste vivante.
  assert.equal(computeStreak(['2026-12-20', '2026-12-21', '2026-12-22'], '2026-12-23'), 3);
  assert.equal(computeStreak(['2026-12-22'], '2026-12-23'), 1);
  // Trou de plus de 24 h : série perdue.
  assert.equal(computeStreak(['2026-12-19', '2026-12-20'], '2026-12-23'), 0);
  assert.equal(computeStreak([], '2026-12-23'), 0);
  assert.equal(computeStreak(null, '2026-12-23'), 0);
  // Seul un jour ancien sans suite : 0.
  assert.equal(computeStreak(['2026-12-10', '2026-12-11'], '2026-12-23'), 0);
  // Série plus longue interrompue : seule la fin compte.
  assert.equal(
    computeStreak(['2026-12-18', '2026-12-19', '2026-12-21', '2026-12-22', '2026-12-23'], '2026-12-23'),
    3,
  );
  // Changement de mois et d'année.
  assert.equal(computeStreak(['2026-11-29', '2026-11-30', '2026-12-01'], '2026-12-01'), 3);
  assert.equal(computeStreak(['2026-12-30', '2026-12-31', '2027-01-01'], '2027-01-01'), 3);
  // Doublons ignorés.
  assert.equal(computeStreak(['2026-12-23', '2026-12-23', '2026-12-22'], '2026-12-23'), 2);
});

test('gamification : shiftDay et localDay gèrent les bords de mois/année', () => {
  assert.equal(shiftDay('2026-03-01', -1), '2026-02-28');
  assert.equal(shiftDay('2028-03-01', -1), '2028-02-29');
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDay('2026-01-01', -1), '2025-12-31');
  assert.equal(localDay(new Date(2026, 11, 23, 0, 5)), '2026-12-23');
  assert.equal(localDay(new Date(2026, 0, 1, 23, 55)), '2026-01-01');
  assert.throws(() => shiftDay('2026/12/23', 1), /Jour invalide/);
  assert.throws(() => shiftDay('', 1), /Jour invalide/);
  assert.throws(() => localDay(new Date('invalid')), /Date invalide/);
});

test('gamification : grantXp agrège XP et actions du jour, refuse les valeurs invalides', async () => {
  const ctx = await startTestServer();
  try {
    assert.throws(() => grantXp(ctx.db, { action: 'test', xp: 0 }), /strictement positif/);
    assert.throws(() => grantXp(ctx.db, { action: 'test', xp: -5 }), /strictement positif/);
    assert.throws(() => grantXp(ctx.db, { action: 'test', xp: 1.5 }), /strictement positif/);
    assert.throws(() => grantXp(ctx.db, { action: '   ', xp: 5 }), /libellé d’action/);

    const day1 = grantXp(ctx.db, { action: 'quiz_correct', xp: XP.quizCorrect, sourceType: 'question', sourceId: 7 });
    assert.equal(day1, localDay());
    grantXp(ctx.db, { action: 'quiz_correct', xp: XP.quizCorrect, sourceType: 'question', sourceId: 8 });
    grantXp(ctx.db, { action: 'exercise_corrected', xp: XP.exerciseCorrected, sourceType: 'exercise', sourceId: 3 });

    const events = ctx.db.prepare('SELECT action, xp, source_type, source_id FROM xp_events ORDER BY id').all();
    assert.deepEqual(
      events.map((row) => ({ ...row })),
      [
        { action: 'quiz_correct', xp: 10, source_type: 'question', source_id: 7 },
        { action: 'quiz_correct', xp: 10, source_type: 'question', source_id: 8 },
        { action: 'exercise_corrected', xp: 30, source_type: 'exercise', source_id: 3 },
      ],
    );

    const activity = ctx.db.prepare('SELECT day, xp, actions FROM daily_activity ORDER BY day').all();
    assert.equal(activity.length, 1);
    assert.equal(activity[0].day, day1);
    assert.equal(activity[0].xp, 50);
    assert.equal(activity[0].actions, 3);

    const res = await api(ctx, 'GET', '/api/gamification/summary');
    assert.equal(res.status, 200);
    assert.equal(res.data.totalXp, 50);
    assert.equal(res.data.level, 1);
    assert.equal(res.data.levelStartXp, 0);
    assert.equal(res.data.nextLevelXp, 100);
    assert.equal(res.data.xpRemaining, 50);
    assert.equal(res.data.progress, 0.5);
    assert.equal(res.data.todayXp, 50);
    assert.equal(res.data.todayActions, 3);
    assert.equal(res.data.totalActions, 3);
    assert.equal(res.data.today, day1);
    // Série : jours précédents consécutifs + aujourd'hui.
    ctx.db.prepare('INSERT INTO daily_activity (day, xp, actions) VALUES (?, 10, 1)').run(shiftDay(day1, -1));
    ctx.db.prepare('INSERT INTO daily_activity (day, xp, actions) VALUES (?, 10, 1)').run(shiftDay(day1, -2));
    const res2 = await api(ctx, 'GET', '/api/gamification/summary');
    assert.equal(res2.data.streak, 3);

    // Résumé figé à une date arbitraire lointaine : aucune activité ce jour-là.
    const fixed = getGamificationSummary(ctx.db, new Date(2030, 0, 15, 12));
    assert.equal(fixed.today, '2030-01-15');
    assert.equal(fixed.totalXp, 50);
    assert.equal(fixed.todayXp, 0);
    assert.equal(fixed.streak, 0);
  } finally {
    await ctx.stop();
  }
});

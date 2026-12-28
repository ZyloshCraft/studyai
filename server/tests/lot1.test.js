import test from 'node:test';
import assert from 'node:assert/strict';
import {
  api,
  createLibraryFixture,
  createPasteResource,
  startTestServer,
} from './support/helpers.js';
import { localDay, shiftDay } from '../modules/gamification/gamification.service.js';
import { purgeExpiredTrash } from '../modules/trash/trash.service.js';

test('corbeille : suppression douce, restauration, conflits et purge', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.stop());
  const { subjectId, chapterId } = await createLibraryFixture(ctx, { subject: 'Histoire', chapter: 'Révolution' });
  const res1 = await createPasteResource(ctx, chapterId, {
    title: 'Cours 1',
    content: '# Cours 1\n\nLa Révolution française commence en 1789.',
  });

  // Suppression ressource : corbeille, contenu conservé, inaccessible via l'API.
  let r = await api(ctx, 'DELETE', `/api/resources/${res1.id}`);
  assert.equal(r.status, 204);
  assert.equal((await api(ctx, 'GET', `/api/resources/${res1.id}`)).status, 404);
  assert.equal((await api(ctx, 'PATCH', `/api/resources/${res1.id}`, { json: { title: 'Renommé' } })).status, 404);
  assert.equal((await api(ctx, 'GET', `/api/chapters/${chapterId}`)).data.resources.length, 0);
  assert.equal((await api(ctx, 'GET', '/api/search?q=revolution')).data.count, 0);

  r = await api(ctx, 'GET', '/api/trash');
  assert.equal(r.status, 200);
  assert.equal(r.data.retentionDays, 30);
  assert.equal(r.data.items.length, 1);
  assert.equal(r.data.items[0].type, 'resource');
  assert.equal(r.data.items[0].title, 'Cours 1');
  assert.deepEqual(r.data.items[0].parent, { subject: 'Histoire', chapter: 'Révolution' });

  // Restauration.
  r = await api(ctx, 'POST', `/api/trash/resource/${res1.id}/restore`);
  assert.equal(r.status, 200, r.text);
  assert.equal((await api(ctx, 'GET', `/api/resources/${res1.id}`)).status, 200);
  assert.equal((await api(ctx, 'GET', '/api/trash')).data.items.length, 0);

  // Conflit de nom : chapitre supprimé puis recréé avec le même titre.
  r = await api(ctx, 'DELETE', `/api/chapters/${chapterId}`);
  assert.equal(r.status, 204);
  const newChapter = await api(ctx, 'POST', '/api/chapters', { json: { subjectId, title: 'Révolution' } });
  assert.equal(newChapter.status, 201, newChapter.text);
  r = await api(ctx, 'POST', `/api/trash/chapter/${chapterId}/restore`);
  assert.equal(r.status, 409);
  assert.equal(r.data.error.code, 'RESTORE_CONFLICT');

  // Ressource à purger manuellement plus loin.
  const sacrifice = await createPasteResource(ctx, newChapter.data.id, {
    title: 'Brouillon',
    content: '# Brouillon\n\nÀ purger.',
  });
  assert.equal((await api(ctx, 'DELETE', `/api/resources/${sacrifice.id}`)).status, 204);

  // Parent dans la corbeille : matière supprimée, chapitre lui-même déjà dans la corbeille.
  await api(ctx, 'DELETE', `/api/chapters/${newChapter.data.id}`);
  r = await api(ctx, 'DELETE', `/api/subjects/${subjectId}`);
  assert.equal(r.status, 204);
  r = await api(ctx, 'GET', '/api/trash');
  const trash = r.data;
  assert.equal(trash.items.some((item) => item.type === 'subject' && item.id === subjectId), true);
  assert.equal(trash.items.some((item) => item.type === 'chapter' && item.id === chapterId), true);
  r = await api(ctx, 'POST', `/api/trash/chapter/${chapterId}/restore`);
  assert.equal(r.status, 409);
  assert.equal(r.data.error.code, 'PARENT_IN_TRASH');

  // Erreurs de validation.
  assert.equal((await api(ctx, 'POST', '/api/trash/sujet/1/restore')).status, 400);
  assert.equal((await api(ctx, 'POST', '/api/trash/resource/abc/restore')).status, 400);
  assert.equal((await api(ctx, 'POST', `/api/trash/resource/${res1.id}/restore`)).status, 404);

  // Purge manuelle d'un élément puis vidage complet.
  r = await api(ctx, 'DELETE', `/api/trash/resource/${sacrifice.id}`);
  assert.equal(r.status, 204);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM resources WHERE id = ?').get(sacrifice.id).n, 0);
  assert.equal((await api(ctx, 'DELETE', `/api/trash/resource/${sacrifice.id}`)).status, 404);
  r = await api(ctx, 'DELETE', '/api/trash');
  assert.equal(r.status, 200);
  assert.ok(r.data.purged >= 1);
  assert.equal((await api(ctx, 'GET', '/api/trash')).data.items.length, 0);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM chapters WHERE id = ?').get(chapterId).n, 0);
});

test('corbeille : purge automatique après 30 jours', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.stop());
  const { chapterId } = await createLibraryFixture(ctx);
  const res = await createPasteResource(ctx, chapterId, { title: 'Vieux cours', content: '# Vieux cours\n\nContenu.' });
  assert.equal((await api(ctx, 'DELETE', `/api/resources/${res.id}`)).status, 204);
  const old = new Date(Date.now() - 31 * 86_400_000).toISOString();
  ctx.db.prepare('UPDATE resources SET deleted_at = ? WHERE id = ?').run(old, res.id);
  const listing = await api(ctx, 'GET', '/api/trash');
  assert.equal(listing.status, 200);
  assert.equal(listing.data.items.length, 0);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM resources WHERE id = ?').get(res.id).n, 0);

  // Un élément supprimé il y a 29 jours reste listé.
  const res2 = await createPasteResource(ctx, chapterId, { title: 'Récent', content: '# Récent\n\nContenu.' });
  assert.equal((await api(ctx, 'DELETE', `/api/resources/${res2.id}`)).status, 204);
  const recent = new Date(Date.now() - 29 * 86_400_000).toISOString();
  ctx.db.prepare('UPDATE resources SET deleted_at = ? WHERE id = ?').run(recent, res2.id);
  assert.equal((await api(ctx, 'GET', '/api/trash')).data.items.length, 1);

  // Purge directe avec une horloge avancée.
  const future = new Date(Date.now() + 2 * 86_400_000);
  assert.equal(purgeExpiredTrash(ctx.db, ctx.uploadsDir, future), 1);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM resources WHERE id = ?').get(res2.id).n, 0);
});

test('progression de lecture : sauvegarde, relecture, validation et résumés', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.stop());
  const { chapterId } = await createLibraryFixture(ctx);
  const res = await createPasteResource(ctx, chapterId, { title: 'Cours', content: '# Cours\n\nTexte.' });

  let r = await api(ctx, 'GET', `/api/resources/${res.id}/progress`);
  assert.equal(r.status, 200);
  assert.deepEqual(
    { progress: r.data.progress, completed: r.data.completed, updatedAt: r.data.updatedAt },
    { progress: 0, completed: false, updatedAt: null },
  );

  r = await api(ctx, 'PUT', `/api/resources/${res.id}/progress`, { json: { progress: 0.42789 } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.progress, 0.4279);
  assert.equal(r.data.completed, false);
  assert.ok(r.data.updatedAt);

  r = await api(ctx, 'PUT', `/api/resources/${res.id}/progress`, { json: { progress: 0.96, completed: true } });
  assert.equal(r.status, 200);
  assert.equal(r.data.progress, 0.96);
  assert.equal(r.data.completed, true);

  // Omettre completed conserve l'état terminé.
  r = await api(ctx, 'PUT', `/api/resources/${res.id}/progress`, { json: { progress: 0.9 } });
  assert.equal(r.data.completed, true);

  // Le résumé de la ressource expose la progression.
  r = await api(ctx, 'GET', `/api/chapters/${chapterId}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.resources[0].readingProgress, 0.9);
  assert.equal(r.data.resources[0].readingCompleted, true);
  const tree = await api(ctx, 'GET', '/api/subjects');
  const summary = tree.data[0].chapters[0].resources[0];
  assert.equal(summary.readingProgress, 0.9);
  assert.equal(summary.readingCompleted, true);

  // Validations.
  for (const body of [
    { progress: -0.1 },
    { progress: 1.1 },
    { progress: '0.5' },
    { progress: null },
    {},
    { progress: 0.5, extra: true },
    { progress: 0.5, completed: 'oui' },
  ]) {
    r = await api(ctx, 'PUT', `/api/resources/${res.id}/progress`, { json: body });
    assert.equal(r.status, 400, JSON.stringify(body));
  }
  assert.equal((await api(ctx, 'PUT', '/api/resources/99999/progress', { json: { progress: 0.5 } })).status, 404);
  assert.equal((await api(ctx, 'PUT', '/api/resources/abc/progress', { json: { progress: 0.5 } })).status, 400);

  // Ressource en corbeille : plus accessible.
  assert.equal((await api(ctx, 'DELETE', `/api/resources/${res.id}`)).status, 204);
  assert.equal((await api(ctx, 'GET', `/api/resources/${res.id}/progress`)).status, 404);
  assert.equal(
    (await api(ctx, 'PUT', `/api/resources/${res.id}/progress`, { json: { progress: 0.2 } })).status,
    404,
  );
});

test('statistiques : agrégats, réussite par matière et type, heatmap 84 jours, rétention 30 jours', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.stop());
  const today = localDay();

  // Base vide : structure complète et aucune donnée inventée.
  let r = await api(ctx, 'GET', '/api/stats');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.today, today);
  assert.equal(r.data.heatmap.periodDays, 84);
  assert.equal(r.data.heatmap.entries.length, 84);
  assert.equal(r.data.heatmap.entries.at(-1).day, today);
  assert.equal(r.data.heatmap.entries[0].day, shiftDay(today, -83));
  assert.equal(r.data.totals.resources, 0);
  assert.equal(r.data.totals.accuracy, null);
  assert.equal(r.data.retention.rate, null);
  assert.deepEqual(r.data.bySubject, []);
  assert.equal(r.data.byQuestionType.length, 4);

  const { subjectId, chapterId } = await createLibraryFixture(ctx, { subject: 'Maths', chapter: 'Dérivées' });
  const res = await createPasteResource(ctx, chapterId, {
    title: 'Cours dérivées',
    content: '# Dérivées\n\nLa dérivée de x² est 2x.',
  });
  await api(ctx, 'PUT', `/api/resources/${res.id}/progress`, { json: { progress: 1, completed: true } });

  // Deuxième matière : son chapitre sera supprimé, ses données ne doivent plus compter.
  const geoSubject = await api(ctx, 'POST', '/api/subjects', { json: { name: 'Géographie' } });
  const geoChapter = await api(ctx, 'POST', '/api/chapters', {
    json: { subjectId: geoSubject.data.id, title: 'Cartes' },
  });
  const geoRes = await createPasteResource(ctx, geoChapter.data.id, { title: 'Cartes', content: '# Cartes\n\nProjection.' });

  const insertQuestion = ctx.db.prepare(
    `INSERT INTO questions (chapter_id, resource_id, type, difficulty, prompt, options_json, answer_json, explanation)
     VALUES (?, ?, ?, 'easy', ?, ?, ?, '') RETURNING id`,
  );
  const options = JSON.stringify(['A', 'B', 'C', 'D']);
  const cmd = {
    qcm: insertQuestion.get(chapterId, res.id, 'qcm', 'QCM 1', options, '{"correctIndex":0}').id,
    tf: insertQuestion.get(chapterId, res.id, 'true_false', 'Vrai/Faux 1', JSON.stringify(['Vrai', 'Faux']), '{"correctIndex":0}').id,
    fill: insertQuestion.get(chapterId, res.id, 'fill_blank', 'La dérivée de x² est ___.', null, '{"answers":["2x"]}').id,
    geo: insertQuestion.get(geoChapter.data.id, geoRes.id, 'qcm', 'QCM géo', options, '{"correctIndex":1}').id,
  };
  const insertSession = ctx.db.prepare(
    `INSERT INTO quiz_sessions (chapter_id, kind, difficulty, question_count, feedback_mode, status, correct_count, answered_count)
     VALUES (?, 'qcm', 'easy', ?, 'immediate', 'completed', ?, ?) RETURNING id`,
  );
  const insertSq = ctx.db.prepare(
    `INSERT INTO quiz_session_questions (session_id, question_id, position, user_answer, is_correct, answered_at)
     VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
  );
  const session = insertSession.get(chapterId, 3, 2, 3).id;
  insertSq.run(session, cmd.qcm, 0, '0', 1);
  insertSq.run(session, cmd.tf, 1, '1', 0);
  insertSq.run(session, cmd.fill, 2, '2x', 1);
  const geoSession = insertSession.get(geoChapter.data.id, 1, 1, 1).id;
  insertSq.run(geoSession, cmd.geo, 0, '1', 1);

  // Rétention : 2 justes / 3 aujourd'hui, + une vieille de 40 jours (hors fenêtre 30 j).
  const insertEvent = ctx.db.prepare(
    `INSERT INTO review_events (question_id, chapter_id, correct, reviewed_day, interval_days)
     VALUES (?, ?, ?, ?, 1)`,
  );
  insertEvent.run(cmd.qcm, chapterId, 1, today);
  insertEvent.run(cmd.tf, chapterId, 0, today);
  insertEvent.run(cmd.fill, chapterId, 1, today);
  insertEvent.run(cmd.qcm, chapterId, 0, shiftDay(today, -40));
  insertEvent.run(cmd.geo, geoChapter.data.id, 0, today);

  // File de révision : 1 en apprentissage due aujourd'hui, 1 maîtrisée plus tard.
  const insertItem = ctx.db.prepare(
    `INSERT INTO review_items (question_id, chapter_id, source, status, ease, interval_days, repetitions, lapses, due_day, last_result)
     VALUES (?, ?, 'quiz_error', ?, 2.5, 0, 0, 1, ?, 0)`,
  );
  insertItem.run(cmd.tf, chapterId, 'learning', today);
  insertItem.run(cmd.qcm, chapterId, 'mastered', shiftDay(today, 10));

  // Activité : aujourd'hui + il y a 3 jours + hors fenêtre.
  const insertActivity = ctx.db.prepare('INSERT INTO daily_activity (day, xp, actions) VALUES (?, ?, ?)');
  insertActivity.run(today, 40, 2);
  insertActivity.run(shiftDay(today, -3), 10, 1);
  insertActivity.run(shiftDay(today, -100), 999, 50);

  // Chapitre supprimé : exclu des statistiques.
  assert.equal((await api(ctx, 'DELETE', `/api/chapters/${geoChapter.data.id}`)).status, 204);

  r = await api(ctx, 'GET', '/api/stats');
  assert.equal(r.status, 200, r.text);
  const stats = r.data;
  assert.equal(stats.totals.subjects, 2);
  assert.equal(stats.totals.chapters, 1);
  assert.equal(stats.totals.resources, 1);
  assert.equal(stats.totals.resourcesCompleted, 1);
  assert.equal(stats.totals.answeredQuestions, 3);
  assert.equal(stats.totals.correctAnswers, 2);
  assert.equal(stats.totals.accuracy, 67);
  assert.equal(stats.totals.reviewed, 4);
  assert.equal(stats.totals.activeDays, 3);

  const maths = stats.bySubject.find((s) => s.id === subjectId);
  assert.ok(maths);
  assert.equal(maths.answered, 3);
  assert.equal(maths.correct, 2);
  assert.equal(maths.accuracy, 67);
  assert.equal(maths.reviewed, 4);
  assert.equal(maths.reviewCorrect, 2);
  assert.equal(maths.reviewAccuracy, 50);
  assert.equal(maths.combinedAnswered, 7);
  assert.equal(maths.exerciseSubmissions, 0);
  assert.equal(maths.exerciseAverage, null);
  const geo = stats.bySubject.find((s) => s.name === 'Géographie');
  assert.ok(geo);
  assert.equal(geo.answered, 0);
  assert.equal(geo.accuracy, null);
  assert.equal(geo.chapters, 0);
  assert.equal(geo.resources, 0);

  const byType = Object.fromEntries(stats.byQuestionType.map((x) => [x.type, x]));
  assert.deepEqual(byType.qcm, { type: 'qcm', label: 'QCM', answered: 1, correct: 1, accuracy: 100 });
  assert.deepEqual(byType.true_false, { type: 'true_false', label: 'Vrai / Faux', answered: 1, correct: 0, accuracy: 0 });
  assert.deepEqual(byType.fill_blank, { type: 'fill_blank', label: 'Texte à trou', answered: 1, correct: 1, accuracy: 100 });
  assert.equal(byType.definition.answered, 0);
  assert.equal(byType.definition.accuracy, null);

  assert.equal(stats.retention.days, 30);
  assert.equal(stats.retention.startDay, shiftDay(today, -29));
  assert.equal(stats.retention.reviewed, 3);
  assert.equal(stats.retention.correct, 2);
  assert.equal(stats.retention.rate, 67);

  const entries = new Map(stats.heatmap.entries.map((e) => [e.day, e]));
  assert.equal(stats.heatmap.entries.length, 84);
  assert.equal(stats.heatmap.entries[0].day, shiftDay(today, -83));
  assert.equal(entries.get(today).xp, 40);
  assert.equal(entries.get(today).actions, 2);
  assert.equal(entries.get(shiftDay(today, -3)).xp, 10);
  assert.equal(stats.heatmap.maxXp, 40);
  assert.equal(entries.has(shiftDay(today, -100)), false);

  // Gamification et mémoire (file de révision).
  assert.equal(stats.gamification.todayXp, 40);
  assert.equal(stats.memory.total, 2);
  assert.equal(stats.memory.learning, 1);
  assert.equal(stats.memory.mastered, 1);
  assert.equal(stats.memory.dueToday, 1);
});

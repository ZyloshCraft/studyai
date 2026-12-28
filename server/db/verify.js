import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DB_PATH, UPLOADS_DIR } from '../config.js';
import { openDatabase, transaction } from './index.js';
import { checkSearchIndexIntegrity } from '../modules/search/search.service.js';

const EXPECTED_TABLES = [
  'subjects',
  'chapters',
  'resources',
  'resource_chunks',
  'reading_progress',
  'settings',
  'questions',
  'quiz_sessions',
  'quiz_session_questions',
  'review_items',
  'review_events',
  'exercises',
  'exercise_submissions',
  'chat_threads',
  'chat_messages',
  'xp_events',
  'daily_activity',
];

function count(db, table) {
  return db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
}

/**
 * Vérifie le schéma sur une base en mémoire : tables, contraintes CHECK/UNIQUE,
 * clés étrangères, cascades, trigger updated_at et rollback de transaction.
 */
function verifySchema() {
  const db = openDatabase(':memory:');
  try {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((row) => row.name);
    for (const table of EXPECTED_TABLES) {
      assert.ok(tables.includes(table), `Table manquante : ${table}`);
    }
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1, 'Clés étrangères désactivées');

    const subjectId = db
      .prepare("INSERT INTO subjects (name, position) VALUES ('Test', 0) RETURNING id")
      .get().id;
    assert.throws(
      () => db.prepare("INSERT INTO subjects (name) VALUES ('test')").run(),
      /UNIQUE/,
      'Les noms de matières doivent être uniques sans tenir compte de la casse',
    );
    assert.throws(
      () => db.prepare("INSERT INTO subjects (name) VALUES ('   ')").run(),
      /CHECK/,
      'Un nom de matière vide doit être refusé',
    );

    const chapterId = db
      .prepare("INSERT INTO chapters (subject_id, title, position) VALUES (?, 'Chapitre', 0) RETURNING id")
      .get(subjectId).id;
    assert.throws(
      () => db.prepare("INSERT INTO chapters (subject_id, title) VALUES (999999, 'Orphelin')").run(),
      /FOREIGN KEY/,
      'Un chapitre orphelin doit être refusé',
    );

    assert.throws(
      () =>
        db
          .prepare("INSERT INTO resources (chapter_id, title, type) VALUES (?, 'Type invalide', 'inconnu')")
          .run(chapterId),
      /CHECK/,
      'Un type de ressource hors liste doit être refusé',
    );
    assert.throws(
      () =>
        db
          .prepare("INSERT INTO resources (chapter_id, title, type, source_kind) VALUES (?, 'Sans fichier', 'course', 'file')")
          .run(chapterId),
      /CHECK/,
      'Une ressource fichier sans stored_filename doit être refusée',
    );

    const resourceId = db
      .prepare(
        `INSERT INTO resources (chapter_id, title, type, source_kind, content)
         VALUES (?, 'TD', 'exercises', 'paste', 'Contenu de test')
         RETURNING id`,
      )
      .get(chapterId).id;
    db.prepare("INSERT INTO resource_chunks (resource_id, chunk_index, content, token_estimate) VALUES (?, 0, 'Contenu de test', 3)").run(
      resourceId,
    );
    checkSearchIndexIntegrity(db);

    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO questions (chapter_id, type, difficulty, prompt, answer_json) VALUES (?, 'qcm', 'easy', 'Sans options', '{}')",
          )
          .run(chapterId),
      /CHECK/,
      'Un QCM sans options doit être refusé',
    );
    const questionId = db
      .prepare(
        `INSERT INTO questions (chapter_id, resource_id, type, difficulty, prompt, options_json, answer_json, explanation, origin)
         VALUES (?, ?, 'qcm', 'easy', 'Combien font 2 + 2 ?', ?, ?, 'Somme élémentaire.', 'ai')
         RETURNING id`,
      )
      .get(chapterId, resourceId, JSON.stringify(['3', '4', '5']), JSON.stringify({ correctIndex: 1 })).id;

    const sessionId = db
      .prepare(
        `INSERT INTO quiz_sessions (chapter_id, kind, difficulty, question_count, feedback_mode)
         VALUES (?, 'qcm', 'easy', 1, 'immediate')
         RETURNING id`,
      )
      .get(chapterId).id;
    db.prepare(
      `INSERT INTO quiz_session_questions (session_id, question_id, position, user_answer, is_correct)
       VALUES (?, ?, 0, '1', 1)`,
    ).run(sessionId, questionId);

    const reviewItemId = db
      .prepare(
        `INSERT INTO review_items (question_id, chapter_id, source, due_day)
         VALUES (?, ?, 'quiz_error', '2026-12-23')
         RETURNING id`,
      )
      .get(questionId, chapterId).id;
    assert.throws(
      () => db.prepare('UPDATE review_items SET ease = 0.5 WHERE id = ?').run(reviewItemId),
      /CHECK/,
      'Une facilité de révision hors bornes doit être refusée',
    );
    assert.throws(
      () => db.prepare("UPDATE review_items SET due_day = '23/12/2026' WHERE id = ?").run(reviewItemId),
      /CHECK/,
      'Une échéance de révision mal formée doit être refusée',
    );
    assert.throws(
      () =>
        db
          .prepare(
            `INSERT INTO review_items (question_id, chapter_id, due_day) VALUES (?, ?, '2026-12-23')`,
          )
          .run(questionId, chapterId),
      /UNIQUE/,
      'Une question ne doit avoir qu’une seule entrée de révision',
    );
    db.prepare(
      `INSERT INTO review_events (item_id, question_id, chapter_id, correct, reviewed_day, interval_days)
       VALUES (?, ?, ?, 1, '2026-12-23', 1)`,
    ).run(reviewItemId, questionId, chapterId);

    const exerciseId = db
      .prepare(
        `INSERT INTO exercises (chapter_id, resource_id, title, statement, difficulty)
         VALUES (?, ?, 'Exercice', 'Résoudre $x + 1 = 2$.', 'easy')
         RETURNING id`,
      )
      .get(chapterId, resourceId).id;
    db.prepare(
      `INSERT INTO exercise_submissions (exercise_id, answer_text, grade, grading_json)
       VALUES (?, 'x = 1', 20, ?)`,
    ).run(exerciseId, JSON.stringify({ bareme: [{ point: 'Résolution', points: 20 }] }));
    assert.throws(
      () => db.prepare('UPDATE exercise_submissions SET grade = 21').run(),
      /CHECK/,
      'Une note supérieure à 20 doit être refusée',
    );

    const threadId = db
      .prepare("INSERT INTO chat_threads (chapter_id, resource_id) VALUES (?, ?) RETURNING id")
      .get(chapterId, resourceId).id;
    db.prepare("INSERT INTO chat_messages (thread_id, role, content) VALUES (?, 'user', 'Pourquoi ce résultat ?')").run(
      threadId,
    );

    assert.throws(
      () => db.prepare("INSERT INTO settings (key, value) VALUES ('invalide', '{')").run(),
      /CHECK/,
      'Un réglage JSON invalide doit être refusé',
    );
    db.prepare("INSERT INTO settings (key, value) VALUES ('valide', ?)").run(JSON.stringify({ ok: true }));

    db.prepare("INSERT INTO xp_events (action, xp) VALUES ('quiz_complete', 20)").run();
    assert.throws(
      () => db.prepare("INSERT INTO xp_events (action, xp) VALUES ('invalide', 0)").run(),
      /CHECK/,
      'Un gain de XP nul doit être refusé',
    );
    db.prepare("INSERT INTO daily_activity (day, xp, actions) VALUES ('2026-12-23', 20, 1)").run();
    assert.throws(
      () => db.prepare("INSERT INTO daily_activity (day) VALUES ('23/12/2026')").run(),
      /CHECK/,
      'Une date de jour mal formée doit être refusée',
    );

    // Trigger updated_at : un UPDATE métier rafraîchit l'horodatage.
    db.prepare("UPDATE subjects SET updated_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(subjectId);
    db.prepare("UPDATE subjects SET name = 'Test modifié' WHERE id = ?").run(subjectId);
    const updatedAt = db.prepare('SELECT updated_at FROM subjects WHERE id = ?').get(subjectId).updated_at;
    assert.notEqual(updatedAt, '2000-01-01T00:00:00.000Z', 'Le trigger updated_at ne s’est pas déclenché');

    // Rollback : une transaction interrompue ne laisse rien derrière elle.
    assert.throws(() =>
      transaction(db, () => {
        db.prepare("INSERT INTO subjects (name) VALUES ('Rollback')").run();
        throw new Error('interruption volontaire');
      }),
    );
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM subjects WHERE name = 'Rollback'").get().n, 0);

    // Suppression d'une ressource : liaison SET NULL, chunks supprimés en cascade.
    db.prepare('DELETE FROM resources WHERE id = ?').run(resourceId);
    assert.equal(db.prepare('SELECT resource_id FROM questions WHERE id = ?').get(questionId).resource_id, null);
    assert.equal(db.prepare('SELECT resource_id FROM exercises WHERE id = ?').get(exerciseId).resource_id, null);
    assert.equal(db.prepare('SELECT resource_id FROM chat_threads WHERE id = ?').get(threadId).resource_id, null);
    assert.equal(count(db, 'resource_chunks'), 0);

    // Suppression d'un chapitre : tout son contenu lié disparaît.
    db.prepare('DELETE FROM chapters WHERE id = ?').run(chapterId);
    for (const table of [
      'chapters',
      'resources',
      'questions',
      'quiz_sessions',
      'quiz_session_questions',
      'review_items',
      'review_events',
      'exercises',
      'exercise_submissions',
      'chat_threads',
      'chat_messages',
    ]) {
      assert.equal(count(db, table), 0, `${table} aurait dû être vidée en cascade`);
    }
    assert.equal(count(db, 'subjects'), 1, 'La suppression du chapitre ne doit pas toucher à la matière');
    assert.equal(count(db, 'settings'), 1, 'Les réglages ne dépendent pas des chapitres');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    checkSearchIndexIntegrity(db);
  } finally {
    db.close();
  }
}

/** Vérifie la base réelle : intégrité, seed minimal et fichiers présents. */
function verifySeededDatabase() {
  if (!fs.existsSync(DB_PATH)) {
    throw new Error(`Base introuvable (${DB_PATH}). Lancez d'abord : npm run seed`);
  }

  const db = openDatabase();
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get();
    assert.equal(Object.values(integrity)[0], 'ok', 'Intégrité SQLite compromise');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [], 'Clés étrangères incohérentes');
    checkSearchIndexIntegrity(db);

    const stats = {
      subjects: count(db, 'subjects'),
      chapters: count(db, 'chapters'),
      resources: count(db, 'resources'),
    };
    assert.ok(stats.subjects >= 2, 'Le seed doit contenir au moins 2 matières');
    assert.ok(stats.chapters >= 2, 'Le seed doit contenir au moins 2 chapitres');
    assert.ok(stats.resources >= 2, 'Le seed doit contenir au moins 2 ressources');

    const resources = db
      .prepare('SELECT title, type, stored_filename, content, extraction_status, file_size FROM resources')
      .all();
    assert.ok(
      resources.some((r) => r.type === 'exercises' && r.content.includes('Exercice 1')),
      'Le TD de Mathématiques est manquant',
    );
    assert.ok(
      resources.some((r) => r.type === 'course' && r.content.includes('Révolution française')),
      'Le cours d’Histoire-Géographie est manquant',
    );

    for (const resource of resources) {
      assert.equal(resource.extraction_status, 'ready', `Ressource non prête : ${resource.title}`);
      if (resource.stored_filename) {
        const filePath = path.join(UPLOADS_DIR, resource.stored_filename);
        assert.ok(fs.existsSync(filePath), `Fichier manquant : ${filePath}`);
        const fileSize = fs.statSync(filePath).size;
        assert.ok(fileSize > 0, `Fichier vide : ${filePath}`);
        assert.equal(fileSize, resource.file_size, `Taille incohérente pour ${resource.title}`);
      }
    }

    const chunkStats = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN token_estimate > 0 THEN 1 ELSE 0 END) AS estimated
         FROM resource_chunks`,
      )
      .get();
    assert.ok(chunkStats.total >= stats.resources, 'Chaque ressource texte du seed doit être découpée en chunks');
    assert.equal(chunkStats.estimated, chunkStats.total, 'Chaque chunk doit avoir une estimation de tokens');

    const aiRow = db.prepare("SELECT value FROM settings WHERE key = 'ai'").get();
    assert.ok(aiRow, "Réglage 'ai' absent de la table settings");
    const ai = JSON.parse(aiRow.value);
    const builtinIds = ['openrouter', 'mistral', 'github', 'ollama'];
    assert.ok(Array.isArray(ai.providerOrder), "L'ordre des providers doit être une liste");
    assert.equal(
      new Set(ai.providerOrder).size,
      ai.providerOrder.length,
      "L'ordre des providers ne doit contenir aucun doublon",
    );
    for (const id of builtinIds) {
      assert.ok(ai.providerOrder.includes(id), `Provider intégré manquant dans l'ordre : ${id}`);
    }
    assert.equal(typeof ai.providers.openrouter.model, 'string', 'Modèle OpenRouter manquant');
    assert.equal(typeof ai.temperature, 'number', 'Température manquante');

    return stats;
  } finally {
    db.close();
  }
}

try {
  verifySchema();
  const stats = verifySeededDatabase();
  console.log(
    `Vérification OK : ${EXPECTED_TABLES.length} tables, contraintes, clés étrangères, cascades, trigger updated_at et transactions.`,
  );
  console.log(
    `Base seed valide : ${stats.subjects} matières, ${stats.chapters} chapitres, ${stats.resources} ressources, fichiers présents.`,
  );
} catch (error) {
  console.error(`Vérification échouée : ${error.message}`);
  process.exitCode = 1;
}

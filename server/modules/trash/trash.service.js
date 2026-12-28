/**
 * Corbeille : suppression douce des matières, chapitres et ressources.
 * Les lignes restent en base 30 jours (avec leurs questions, exercices, révisions
 * et fichiers) puis sont purgées définitivement, ou immédiatement sur demande.
 *
 * Contrainte d'unicité : les tables gardent leurs index UNIQUE d'origine. Pendant
 * la suppression, le nom/titre affiché est remplacé par un marqueur unique et
 * l'original est conservé dans `deleted_name`, restitué à la restauration.
 */

import { randomBytes } from 'node:crypto';
import { HttpError } from '../../lib/http-error.js';
import { parseId } from '../../lib/validators.js';
import { transaction } from '../../db/index.js';
import { removeStoredFilesIfUnused } from '../resources/stored-files.js';

export const TRASH_RETENTION_DAYS = 30;

const TYPES = {
  subject: {
    table: 'subjects',
    nameColumn: 'name',
    label: 'Matière',
    notFound: 'Matière introuvable.',
    inTrash: "Cette matière n'est pas dans la corbeille.",
  },
  chapter: {
    table: 'chapters',
    nameColumn: 'title',
    label: 'Chapitre',
    notFound: 'Chapitre introuvable.',
    inTrash: "Ce chapitre n'est pas dans la corbeille.",
  },
  resource: {
    table: 'resources',
    nameColumn: 'title',
    label: 'Ressource',
    notFound: 'Ressource introuvable.',
    inTrash: "Cette ressource n'est pas dans la corbeille.",
  },
};

function typeConfig(rawType) {
  const config = TYPES[rawType];
  if (!config) {
    throw HttpError.badRequest('Type inconnu : attendez « subject », « chapter » ou « resource ».');
  }
  return config;
}

function tombstone(id) {
  return `__corbeille_${id}_${randomBytes(6).toString('hex')}`;
}

/**
 * Supprime (doucement) une ligne encore active. Lève 404 si elle n'existe pas
 * ou si elle est déjà dans la corbeille.
 * @returns {boolean} true si la ligne a été déplacée dans la corbeille.
 */
export function softDeleteRow(db, type, rawId) {
  const config = typeConfig(type);
  const id = parseId(rawId);
  const row = db
    .prepare(
      `SELECT id, ${config.nameColumn} AS display_name FROM ${config.table} WHERE id = ? AND deleted_at IS NULL`,
    )
    .get(id);
  if (!row) throw HttpError.notFound(config.notFound);
  const info = db
    .prepare(
      `UPDATE ${config.table}
       SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), deleted_name = ?, ${config.nameColumn} = ?
       WHERE id = ? AND deleted_at IS NULL`,
    )
    .run(row.display_name, tombstone(id), id);
  return info.changes > 0;
}

/** Marque une ressource supprimée comme non active pour les tâches IA en cours. */
export function neutralizeResourceJobs(db, id) {
  db.prepare(
    `UPDATE resources
     SET format_status = CASE WHEN format_status = 'pending' THEN 'none' ELSE format_status END,
         format_progress = CASE WHEN format_status = 'pending' THEN 0 ELSE format_progress END,
         transcription_status = CASE WHEN transcription_status = 'pending' THEN 'none' ELSE transcription_status END
     WHERE id = ?`,
  ).run(id);
}

function storedFilesFor(db, type, id) {
  if (type === 'resource') {
    const row = db.prepare('SELECT stored_filename AS name FROM resources WHERE id = ?').get(id);
    return row?.name ? [row.name] : [];
  }
  if (type === 'chapter') {
    return db
      .prepare(
        `SELECT stored_filename AS name FROM resources WHERE chapter_id = ? AND stored_filename IS NOT NULL
         UNION ALL
         SELECT s.answer_image AS name FROM exercise_submissions s
         JOIN exercises e ON e.id = s.exercise_id
         WHERE e.chapter_id = ? AND s.answer_image IS NOT NULL`,
      )
      .all(id, id)
      .map((row) => row.name);
  }
  return db
    .prepare(
      `SELECT r.stored_filename AS name
       FROM resources r JOIN chapters c ON c.id = r.chapter_id
       WHERE c.subject_id = ? AND r.stored_filename IS NOT NULL
       UNION ALL
       SELECT s.answer_image AS name
       FROM exercise_submissions s
       JOIN exercises e ON e.id = s.exercise_id
       JOIN chapters c ON c.id = e.chapter_id
       WHERE c.subject_id = ? AND s.answer_image IS NOT NULL`,
    )
    .all(id, id)
    .map((row) => row.name);
}

/** Purgé définitivement une ligne déjà dans la corbeille (+ fichiers devenus orphelins). */
function purgeDeletedRow(db, uploadsDir, type, id) {
  const config = typeConfig(type);
  const row = db
    .prepare(`SELECT id FROM ${config.table} WHERE id = ? AND deleted_at IS NOT NULL`)
    .get(id);
  if (!row) return false;
  const storedFiles = storedFilesFor(db, type, id);
  db.prepare(`DELETE FROM ${config.table} WHERE id = ?`).run(id);
  removeStoredFilesIfUnused(db, uploadsDir, storedFiles);
  return true;
}

function purgeIds(db, uploadsDir, type, rows) {
  let count = 0;
  for (const row of rows) {
    if (purgeDeletedRow(db, uploadsDir, type, row.id)) count += 1;
  }
  return count;
}

/** Purge les éléments de la corbeille plus vieux que la rétention (30 jours). */
export function purgeExpiredTrash(db, uploadsDir, now = new Date()) {
  const cutoff = new Date(now.getTime() - TRASH_RETENTION_DAYS * 86_400_000).toISOString();
  const select = (table) =>
    db.prepare(`SELECT id FROM ${table} WHERE deleted_at IS NOT NULL AND deleted_at <= ?`).all(cutoff);
  let purged = 0;
  // Les matières d'abord : la cascade emporte leurs chapitres/ressources éventuellement expirés.
  purged += purgeIds(db, uploadsDir, 'subject', select('subjects'));
  purged += purgeIds(db, uploadsDir, 'chapter', select('chapters'));
  purged += purgeIds(db, uploadsDir, 'resource', select('resources'));
  return purged;
}

function parentLabel(row, prefix) {
  if (row[`${prefix}_deleted_at`]) return row[`${prefix}_deleted_name`] ?? 'Élément supprimé';
  return row[`${prefix}_name`];
}

/** Liste les éléments présents dans la corbeille, du plus récent au plus ancien. */
export function listTrash(db) {
  const items = [];

  const subjects = db
    .prepare(
      `SELECT s.id, s.deleted_name, s.deleted_at,
              (SELECT COUNT(*) FROM chapters c WHERE c.subject_id = s.id AND c.deleted_at IS NULL) AS chapter_count,
              (SELECT COUNT(*) FROM resources r JOIN chapters c ON c.id = r.chapter_id
                WHERE c.subject_id = s.id AND c.deleted_at IS NULL AND r.deleted_at IS NULL) AS resource_count
       FROM subjects s WHERE s.deleted_at IS NOT NULL`,
    )
    .all();
  for (const row of subjects) {
    items.push({
      type: 'subject',
      id: row.id,
      title: row.deleted_name ?? 'Matière supprimée',
      deletedAt: row.deleted_at,
      parent: null,
      parentInTrash: false,
      counts: { chapters: row.chapter_count, resources: row.resource_count },
    });
  }

  const chapters = db
    .prepare(
      `SELECT c.id, c.deleted_name, c.deleted_at,
              s.name AS subject_name, s.deleted_name AS subject_deleted_name, s.deleted_at AS subject_deleted_at,
              (SELECT COUNT(*) FROM resources r WHERE r.chapter_id = c.id AND r.deleted_at IS NULL) AS resource_count
       FROM chapters c JOIN subjects s ON s.id = c.subject_id
       WHERE c.deleted_at IS NOT NULL`,
    )
    .all();
  for (const row of chapters) {
    items.push({
      type: 'chapter',
      id: row.id,
      title: row.deleted_name ?? 'Chapitre supprimé',
      deletedAt: row.deleted_at,
      parent: { subject: parentLabel(row, 'subject') },
      parentInTrash: Boolean(row.subject_deleted_at),
      counts: { chapters: 0, resources: row.resource_count },
    });
  }

  const resources = db
    .prepare(
      `SELECT r.id, r.deleted_name, r.deleted_at, r.type,
              c.title AS chapter_name, c.deleted_name AS chapter_deleted_name, c.deleted_at AS chapter_deleted_at,
              s.name AS subject_name, s.deleted_name AS subject_deleted_name, s.deleted_at AS subject_deleted_at
       FROM resources r
       JOIN chapters c ON c.id = r.chapter_id
       JOIN subjects s ON s.id = c.subject_id
       WHERE r.deleted_at IS NOT NULL`,
    )
    .all();
  for (const row of resources) {
    items.push({
      type: 'resource',
      id: row.id,
      title: row.deleted_name ?? 'Ressource supprimée',
      deletedAt: row.deleted_at,
      resourceType: row.type,
      parent: {
        subject: parentLabel(row, 'subject'),
        chapter: parentLabel(row, 'chapter'),
      },
      parentInTrash: Boolean(row.chapter_deleted_at || row.subject_deleted_at),
      counts: { chapters: 0, resources: 1 },
    });
  }

  items.sort((a, b) => {
    if (a.deletedAt !== b.deletedAt) return a.deletedAt < b.deletedAt ? 1 : -1;
    return b.id - a.id;
  });
  return items;
}

function assertRestoreNameFree(db, type, row, id) {
  if (type === 'subject') {
    const clash = db
      .prepare('SELECT id FROM subjects WHERE name = ? COLLATE NOCASE AND id <> ?')
      .get(row.deleted_name, id);
    if (clash) {
      throw HttpError.conflict(
        'RESTORE_CONFLICT',
        `Une matière nommée « ${row.deleted_name} » existe déjà. Renommez-la puis restaurez celle-ci.`,
      );
    }
    return;
  }
  if (type === 'chapter') {
    const clash = db
      .prepare('SELECT id FROM chapters WHERE subject_id = ? AND title = ? COLLATE NOCASE AND id <> ?')
      .get(row.subject_id, row.deleted_name, id);
    if (clash) {
      throw HttpError.conflict(
        'RESTORE_CONFLICT',
        `Un chapitre nommé « ${row.deleted_name} » existe déjà dans cette matière. Renommez-le puis restaurez celui-ci.`,
      );
    }
    return;
  }
  const clash = db
    .prepare('SELECT id FROM resources WHERE chapter_id = ? AND title = ? COLLATE NOCASE AND id <> ?')
    .get(row.chapter_id, row.deleted_name, id);
  if (clash) {
    throw HttpError.conflict(
      'RESTORE_CONFLICT',
      `Une ressource nommée « ${row.deleted_name} » existe déjà dans ce chapitre. Renommez-la puis restaurez celle-ci.`,
    );
  }
}

/** Restaure un élément de la corbeille. Le parent doit être actif (hors corbeille). */
export function restoreTrashItem(db, rawType, rawId) {
  const config = typeConfig(rawType);
  const id = parseId(rawId);
  const row = db
    .prepare(
      `SELECT * FROM ${config.table} WHERE id = ? AND deleted_at IS NOT NULL`,
    )
    .get(id);
  if (!row) throw HttpError.notFound(config.inTrash);

  if (rawType === 'chapter') {
    const parent = db
      .prepare('SELECT id, deleted_at FROM subjects WHERE id = ?')
      .get(row.subject_id);
    if (!parent || parent.deleted_at) {
      throw HttpError.conflict(
        'PARENT_IN_TRASH',
        'La matière parente est dans la corbeille. Restaurez-la d’abord.',
      );
    }
  } else if (rawType === 'resource') {
    const parent = db
      .prepare(
        `SELECT c.id, c.deleted_at AS chapter_deleted_at, s.deleted_at AS subject_deleted_at
         FROM chapters c JOIN subjects s ON s.id = c.subject_id WHERE c.id = ?`,
      )
      .get(row.chapter_id);
    if (!parent || parent.chapter_deleted_at) {
      throw HttpError.conflict(
        'PARENT_IN_TRASH',
        'Le chapitre parent est dans la corbeille. Restaurez-le d’abord.',
      );
    }
    if (parent.subject_deleted_at) {
      throw HttpError.conflict(
        'PARENT_IN_TRASH',
        'La matière parente est dans la corbeille. Restaurez-la d’abord.',
      );
    }
  }

  assertRestoreNameFree(db, rawType, row, id);

  db.prepare(
    `UPDATE ${config.table}
     SET deleted_at = NULL, deleted_name = NULL, ${config.nameColumn} = ?
     WHERE id = ?`,
  ).run(row.deleted_name, id);
  return { type: rawType, id };
}

/** Purge immédiatement un élément de la corbeille. */
export function purgeTrashItem(db, uploadsDir, rawType, rawId) {
  const config = typeConfig(rawType);
  const id = parseId(rawId);
  const purged = transaction(db, () => purgeDeletedRow(db, uploadsDir, rawType, id));
  if (!purged) throw HttpError.notFound(config.inTrash);
}

/** Vide entièrement la corbeille. */
export function emptyTrash(db, uploadsDir) {
  const select = (table) => db.prepare(`SELECT id FROM ${table} WHERE deleted_at IS NOT NULL`).all();
  const ids = { subject: select('subjects'), chapter: select('chapters'), resource: select('resources') };
  let purged = 0;
  purged += purgeIds(db, uploadsDir, 'subject', ids.subject);
  purged += purgeIds(db, uploadsDir, 'chapter', ids.chapter);
  purged += purgeIds(db, uploadsDir, 'resource', ids.resource);
  return purged;
}

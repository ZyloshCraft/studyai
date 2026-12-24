import { HttpError } from '../../lib/http-error.js';
import { cleanLabel, parseId, parseIdList, rejectUnknownKeys, requireObjectBody } from '../../lib/validators.js';
import { transaction } from '../../db/index.js';
import { mapChapter } from '../chapters/chapter-mapper.js';
import { RESOURCE_SUMMARY_COLUMNS, mapResourceSummary } from '../resources/resource-mapper.js';
import { removeStoredFilesIfUnused } from '../resources/stored-files.js';

export const MAX_SUBJECT_NAME_CHARS = 120;

function mapSubject(row) {
  return {
    id: row.id,
    name: row.name,
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Arborescence complète Matière > Chapitres > Ressources (métadonnées sans contenu).
 * C'est la source unique de la barre latérale.
 */
export function listSubjects(db) {
  const subjects = db
    .prepare('SELECT id, name, position, created_at, updated_at FROM subjects ORDER BY position, id')
    .all()
    .map((row) => ({ ...mapSubject(row), chapters: [] }));
  const byId = new Map(subjects.map((subject) => [subject.id, subject]));

  const chapters = db
    .prepare('SELECT id, subject_id, title, position, created_at, updated_at FROM chapters ORDER BY subject_id, position, id')
    .all();
  const chapterById = new Map();
  for (const row of chapters) {
    const subject = byId.get(row.subject_id);
    if (!subject) continue;
    const chapter = { ...mapChapter(row), resources: [] };
    subject.chapters.push(chapter);
    chapterById.set(chapter.id, chapter);
  }

  const resources = db
    .prepare(`SELECT ${RESOURCE_SUMMARY_COLUMNS} FROM resources r ORDER BY r.chapter_id, r.position, r.id`)
    .all();
  for (const row of resources) {
    const chapter = chapterById.get(row.chapter_id);
    if (chapter) chapter.resources.push(mapResourceSummary(row));
  }

  return subjects;
}

export function getSubject(db, rawId) {
  const id = parseId(rawId);
  const subject = listSubjects(db).find((item) => item.id === id);
  if (!subject) throw HttpError.notFound('Matière introuvable.');
  return subject;
}

function assertNameAvailable(db, name, excludeId = null) {
  const existing = db.prepare('SELECT id FROM subjects WHERE name = ? COLLATE NOCASE').get(name);
  if (existing && existing.id !== excludeId) {
    throw HttpError.conflict('DUPLICATE', 'Une matière portant ce nom existe déjà.');
  }
}

export function createSubject(db, rawBody) {
  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['name']);
  const name = cleanLabel(body.name, { field: 'Le nom', max: MAX_SUBJECT_NAME_CHARS });
  assertNameAvailable(db, name);

  const id = transaction(db, () => {
    const position = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM subjects').get().next;
    return db.prepare('INSERT INTO subjects (name, position) VALUES (?, ?) RETURNING id').get(name, position).id;
  });
  return getSubject(db, id);
}

export function updateSubject(db, rawId, rawBody) {
  const id = parseId(rawId);
  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['name']);
  const name = cleanLabel(body.name, { field: 'Le nom', max: MAX_SUBJECT_NAME_CHARS });

  const current = db.prepare('SELECT id FROM subjects WHERE id = ?').get(id);
  if (!current) throw HttpError.notFound('Matière introuvable.');
  assertNameAvailable(db, name, id);

  db.prepare('UPDATE subjects SET name = ? WHERE id = ?').run(name, id);
  return getSubject(db, id);
}

/** Supprime une matière, ses chapitres, ressources et les fichiers stockés devenus inutiles. */
export function deleteSubject(db, uploadsDir, rawId) {
  const id = parseId(rawId);
  const current = db.prepare('SELECT id FROM subjects WHERE id = ?').get(id);
  if (!current) throw HttpError.notFound('Matière introuvable.');

  const storedFiles = db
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

  db.prepare('DELETE FROM subjects WHERE id = ?').run(id);
  removeStoredFilesIfUnused(db, uploadsDir, storedFiles);
}

/** Réordonne les matières ; `ids` doit contenir exactement toutes les matières existantes. */
export function reorderSubjects(db, rawBody) {
  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['ids']);
  const ids = parseIdList(body.ids, 'ids');

  const existingIds = db.prepare('SELECT id FROM subjects ORDER BY position, id').all().map((row) => row.id);
  const sameSet = existingIds.length === ids.length && existingIds.every((id) => ids.includes(id));
  if (!sameSet) {
    throw HttpError.conflict(
      'ORDER_CONFLICT',
      'La liste des matières a changé. Rechargez la page puis réessayez.',
    );
  }

  transaction(db, () => {
    const update = db.prepare('UPDATE subjects SET position = ? WHERE id = ?');
    ids.forEach((id, index) => update.run(index, id));
  });
  return listSubjects(db);
}

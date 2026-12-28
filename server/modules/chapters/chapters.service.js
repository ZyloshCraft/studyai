import { HttpError } from '../../lib/http-error.js';
import { cleanLabel, parseId, parseIdList, rejectUnknownKeys, requireAtLeastOneField, requireObjectBody } from '../../lib/validators.js';
import { transaction } from '../../db/index.js';
import { mapChapter } from './chapter-mapper.js';
import { listResourcesForChapter } from '../resources/resources.service.js';
import { softDeleteRow } from '../trash/trash.service.js';

export const MAX_CHAPTER_TITLE_CHARS = 160;

function subjectExists(db, subjectId) {
  return Boolean(db.prepare('SELECT id FROM subjects WHERE id = ? AND deleted_at IS NULL').get(subjectId));
}

function assertSubjectExists(db, subjectId) {
  if (!subjectExists(db, subjectId)) throw HttpError.notFound('Matière introuvable.');
}

function assertTitleAvailable(db, subjectId, title, excludeId = null) {
  const existing = db
    .prepare('SELECT id FROM chapters WHERE subject_id = ? AND title = ? AND deleted_at IS NULL')
    .get(subjectId, title);
  if (existing && existing.id !== excludeId) {
    throw HttpError.conflict('DUPLICATE', 'Un chapitre portant ce titre existe déjà dans cette matière.');
  }
}

/** Liste les chapitres (d'un sujet ou de toute la bibliothèque), avec leur nombre de ressources. */
export function listChapters(db, rawSubjectId = undefined) {
  let subjectId;
  if (rawSubjectId !== undefined) {
    subjectId = parseId(rawSubjectId, 'Identifiant de matière');
    assertSubjectExists(db, subjectId);
  }

  const select = `
    SELECT c.id, c.subject_id, c.title, c.position, c.created_at, c.updated_at,
           (SELECT COUNT(*) FROM resources r WHERE r.chapter_id = c.id AND r.deleted_at IS NULL) AS resource_count
    FROM chapters c
  `;
  const rows =
    subjectId === undefined
      ? db
          .prepare(
            `${select} JOIN subjects s ON s.id = c.subject_id
             WHERE c.deleted_at IS NULL AND s.deleted_at IS NULL
             ORDER BY s.position, s.id, c.position, c.id`,
          )
          .all()
      : db
          .prepare(`${select} WHERE c.subject_id = ? AND c.deleted_at IS NULL ORDER BY c.position, c.id`)
          .all(subjectId);

  return rows.map((row) => ({ ...mapChapter(row), resourceCount: row.resource_count }));
}

/** Détail d'un chapitre : matière parente + ressources (sans contenu). */
export function getChapter(db, rawId) {
  const id = parseId(rawId);
  const row = db
    .prepare(
      `SELECT c.id, c.subject_id, c.title, c.position, c.created_at, c.updated_at, s.name AS subject_name
       FROM chapters c JOIN subjects s ON s.id = c.subject_id
       WHERE c.id = ? AND c.deleted_at IS NULL AND s.deleted_at IS NULL`,
    )
    .get(id);
  if (!row) throw HttpError.notFound('Chapitre introuvable.');
  return {
    ...mapChapter(row),
    subject: { id: row.subject_id, name: row.subject_name },
    resources: listResourcesForChapter(db, id),
  };
}

export function createChapter(db, rawBody) {
  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['subjectId', 'title']);
  const subjectId = parseId(body.subjectId, 'Identifiant de matière');
  const title = cleanLabel(body.title, { field: 'Le titre', max: MAX_CHAPTER_TITLE_CHARS });
  assertSubjectExists(db, subjectId);
  assertTitleAvailable(db, subjectId, title);

  const id = transaction(db, () => {
    const position = db
      .prepare(
        'SELECT COALESCE(MAX(position), -1) + 1 AS next FROM chapters WHERE subject_id = ? AND deleted_at IS NULL',
      )
      .get(subjectId).next;
    return db.prepare('INSERT INTO chapters (subject_id, title, position) VALUES (?, ?, ?) RETURNING id').get(
      subjectId,
      title,
      position,
    ).id;
  });
  return getChapter(db, id);
}

/** Renomme un chapitre et/ou le déplace vers une autre matière (placé en fin de matière cible). */
export function updateChapter(db, rawId, rawBody) {
  const id = parseId(rawId);
  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['title', 'subjectId']);
  requireAtLeastOneField(body, ['title', 'subjectId']);

  const current = db
    .prepare('SELECT id, subject_id, title, position FROM chapters WHERE id = ? AND deleted_at IS NULL')
    .get(id);
  if (!current) throw HttpError.notFound('Chapitre introuvable.');

  const nextTitle = body.title !== undefined ? cleanLabel(body.title, { field: 'Le titre', max: MAX_CHAPTER_TITLE_CHARS }) : current.title;
  const nextSubjectId = body.subjectId !== undefined ? parseId(body.subjectId, 'Identifiant de matière') : current.subject_id;

  if (nextSubjectId !== current.subject_id) assertSubjectExists(db, nextSubjectId);
  if (nextTitle !== current.title || nextSubjectId !== current.subject_id) {
    assertTitleAvailable(db, nextSubjectId, nextTitle, id);
  }

  transaction(db, () => {
    if (nextSubjectId !== current.subject_id) {
      const position = db
        .prepare(
          'SELECT COALESCE(MAX(position), -1) + 1 AS next FROM chapters WHERE subject_id = ? AND deleted_at IS NULL',
        )
        .get(nextSubjectId).next;
      db.prepare('UPDATE chapters SET title = ?, subject_id = ?, position = ? WHERE id = ?').run(
        nextTitle,
        nextSubjectId,
        position,
        id,
      );
    } else {
      db.prepare('UPDATE chapters SET title = ? WHERE id = ?').run(nextTitle, id);
    }
  });
  return getChapter(db, id);
}

/** Déplace un chapitre (et ses ressources) dans la corbeille pour 30 jours. */
export function deleteChapter(db, uploadsDir, rawId) {
  const id = parseId(rawId);
  const current = db
    .prepare(
      `SELECT c.id FROM chapters c JOIN subjects s ON s.id = c.subject_id
       WHERE c.id = ? AND c.deleted_at IS NULL AND s.deleted_at IS NULL`,
    )
    .get(id);
  if (!current) throw HttpError.notFound('Chapitre introuvable.');
  softDeleteRow(db, 'chapter', id);
}

/** Réordonne les chapitres d'une matière ; `ids` doit contenir exactement tous ses chapitres. */
export function reorderChapters(db, rawBody) {
  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['subjectId', 'ids']);
  const subjectId = parseId(body.subjectId, 'Identifiant de matière');
  assertSubjectExists(db, subjectId);
  const ids = parseIdList(body.ids, 'ids');

  const existingIds = db
    .prepare('SELECT id FROM chapters WHERE subject_id = ? AND deleted_at IS NULL ORDER BY position, id')
    .all(subjectId)
    .map((row) => row.id);
  const sameSet = existingIds.length === ids.length && existingIds.every((id) => ids.includes(id));
  if (!sameSet) {
    throw HttpError.conflict(
      'ORDER_CONFLICT',
      'La liste des chapitres a changé. Rechargez la matière puis réessayez.',
    );
  }

  transaction(db, () => {
    const update = db.prepare('UPDATE chapters SET position = ? WHERE id = ? AND subject_id = ?');
    ids.forEach((id, index) => update.run(index, id, subjectId));
  });
  return listChapters(db, subjectId);
}

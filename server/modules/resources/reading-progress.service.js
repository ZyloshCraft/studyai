import { HttpError } from '../../lib/http-error.js';
import { parseId, rejectUnknownKeys, requireObjectBody } from '../../lib/validators.js';

function assertLiveResource(db, id) {
  const row = db
    .prepare(
      `SELECT r.id FROM resources r
       JOIN chapters c ON c.id = r.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
       WHERE r.id = ? AND r.deleted_at IS NULL`,
    )
    .get(id);
  if (!row) throw HttpError.notFound('Ressource introuvable.');
}

function mapProgress(row) {
  return {
    resourceId: row.resource_id,
    progress: Number(row.progress) || 0,
    completed: Number(row.completed) === 1,
    updatedAt: row.updated_at,
  };
}

export function getReadingProgress(db, rawId) {
  const id = parseId(rawId);
  assertLiveResource(db, id);
  const row = db.prepare('SELECT * FROM reading_progress WHERE resource_id = ?').get(id);
  if (!row) return { resourceId: id, progress: 0, completed: false, updatedAt: null };
  return mapProgress(row);
}

/**
 * Enregistre la progression de lecture (0 à 1) d'une ressource.
 * `completed` est optionnel : omis, l'état terminé est conservé.
 */
export function saveReadingProgress(db, rawId, rawBody) {
  const id = parseId(rawId);
  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['progress', 'completed']);

  const progress = body.progress;
  if (typeof progress !== 'number' || !Number.isFinite(progress) || progress < 0 || progress > 1) {
    throw HttpError.badRequest('Le champ « progress » doit être un nombre compris entre 0 et 1.');
  }
  if (body.completed !== undefined && typeof body.completed !== 'boolean') {
    throw HttpError.badRequest('Le champ « completed » doit être un booléen.');
  }

  assertLiveResource(db, id);

  const existing = db.prepare('SELECT * FROM reading_progress WHERE resource_id = ?').get(id);
  const rounded = Math.round(progress * 10000) / 10000;
  const completed =
    body.completed === undefined ? Number(existing?.completed ?? 0) === 1 : Boolean(body.completed);

  db.prepare(
    `INSERT INTO reading_progress (resource_id, progress, completed, updated_at)
     VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     ON CONFLICT (resource_id) DO UPDATE SET
       progress = excluded.progress,
       completed = excluded.completed,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(id, rounded, completed ? 1 : 0);

  return mapProgress(db.prepare('SELECT * FROM reading_progress WHERE resource_id = ?').get(id));
}

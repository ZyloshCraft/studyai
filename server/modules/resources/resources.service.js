import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { HttpError } from '../../lib/http-error.js';
import {
  cleanContent,
  cleanLabel,
  parseEnum,
  parseId,
  parseIdList,
  rejectUnknownKeys,
  requireAtLeastOneField,
  requireObjectBody,
} from '../../lib/validators.js';
import { transaction } from '../../db/index.js';
import { RESOURCE_SUMMARY_COLUMNS, mapResourceDetail, mapResourceSummary } from './resource-mapper.js';
import { replaceResourceChunks } from './resource-chunks.js';
import { resolveStoredPath } from './stored-files.js';
import { neutralizeResourceJobs, softDeleteRow } from '../trash/trash.service.js';
import { autoStartFormatting, invalidateFormatting } from './ai-format.js';
import { autoStartTranscription, invalidateTranscription } from './ai-transcribe.js';
import {
  MAX_CONTENT_CHARS,
  MAX_EXTRACTED_CHARS,
  decodeTextBuffer,
  detectFileKind,
  extractPdfText,
  sanitizeOriginalFilename,
} from './text-extraction.js';

export const RESOURCE_TYPES = ['course', 'exercises', 'method_sheet', 'exam'];
export const MAX_TITLE_CHARS = 200;

function truncateTitle(text, max = MAX_TITLE_CHARS) {
  const value = text.length > max ? text.slice(0, max).trimEnd() : text;
  return value || 'Sans titre';
}

function deriveTitle({ explicitTitle, originalFilename, content }) {
  if (explicitTitle !== undefined && explicitTitle !== null) {
    if (typeof explicitTitle !== 'string') throw HttpError.badRequest('Le titre doit être un texte.');
    if (explicitTitle.trim() !== '') {
      return cleanLabel(explicitTitle, { field: 'Le titre', max: MAX_TITLE_CHARS });
    }
  }
  if (originalFilename) {
    const base = path.basename(originalFilename, path.extname(originalFilename)).replace(/[_]+/g, ' ').trim();
    if (base) {
      const cleaned = base.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
      if (cleaned) return truncateTitle(cleaned);
    }
  }
  if (content) {
    const heading = content.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/m);
    if (heading?.[1]) {
      const cleaned = heading[1].normalize('NFC').replace(/\s+/g, ' ').trim();
      if (cleaned) return truncateTitle(cleaned);
    }
  }
  return 'Sans titre';
}

/** Un chapitre n'est actif que si lui-même et sa matière sont hors corbeille. */
export function chapterExists(db, chapterId) {
  return Boolean(
    db
      .prepare(
        `SELECT c.id FROM chapters c JOIN subjects s ON s.id = c.subject_id
         WHERE c.id = ? AND c.deleted_at IS NULL AND s.deleted_at IS NULL`,
      )
      .get(chapterId),
  );
}

function assertChapterExists(db, chapterId) {
  if (!chapterExists(db, chapterId)) throw HttpError.notFound('Chapitre introuvable.');
}

function assertTitleAvailable(db, chapterId, title, excludeResourceId = null) {
  const row = db
    .prepare('SELECT id FROM resources WHERE chapter_id = ? AND title = ? AND deleted_at IS NULL')
    .get(chapterId, title);
  if (row && row.id !== excludeResourceId) {
    throw HttpError.conflict('DUPLICATE', 'Une ressource portant ce titre existe déjà dans ce chapitre.');
  }
}

export function listResourcesForChapter(db, chapterId) {
  return db
    .prepare(
      `SELECT ${RESOURCE_SUMMARY_COLUMNS} FROM resources r
       WHERE r.chapter_id = ? AND r.deleted_at IS NULL ORDER BY r.position, r.id`,
    )
    .all(chapterId)
    .map(mapResourceSummary);
}

/** Détail complet d'une ressource (contenu Markdown/texte inclus). */
export function getResource(db, rawId) {
  const id = parseId(rawId);
  const row = db
    .prepare(
      `SELECT ${RESOURCE_SUMMARY_COLUMNS}, r.content, r.formatted_content
       FROM resources r
       JOIN chapters c ON c.id = r.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
       WHERE r.id = ? AND r.deleted_at IS NULL`,
    )
    .get(id);
  if (!row) throw HttpError.notFound('Ressource introuvable.');
  return mapResourceDetail(row);
}

/**
 * Crée une ressource dans un chapitre :
 *   - fichier PDF / Markdown / TXT / image (champ multipart `file`) ;
 *   - ou contenu collé (champ `content`, JSON ou multipart).
 * Le type (`course`, `exercises`, `method_sheet`, `exam`) est toujours obligatoire.
 * Si `options.autoFormat` n'est pas faux et qu'un provider IA est prêt, la mise en forme
 * IA démarre en arrière-plan dès la création (sans bloquer ni faire échouer l'import).
 */
export async function createResource(db, uploadsDir, rawChapterId, rawBody, file = null, options = {}) {
  const chapterId = parseId(rawChapterId, 'Identifiant de chapitre');
  assertChapterExists(db, chapterId);

  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['title', 'type', 'content']);
  const type = parseEnum(body.type, RESOURCE_TYPES, { field: 'Le type de ressource' });

  const hasFile = Boolean(file);
  if (hasFile && typeof body.content === 'string' && body.content.trim() !== '') {
    throw HttpError.badRequest('Envoyez soit un fichier, soit un texte collé, pas les deux.');
  }
  if (!hasFile && body.content === undefined) {
    throw HttpError.badRequest('Indiquez un fichier (champ « file ») ou un contenu à coller (champ « content »).');
  }

  let prepared;
  if (!hasFile) {
    const content = cleanContent(body.content, { field: 'Le contenu', max: MAX_CONTENT_CHARS });
    prepared = {
      sourceKind: 'paste',
      originalFilename: null,
      storedFilename: null,
      mimeType: 'text/markdown',
      fileSize: Buffer.byteLength(content, 'utf8'),
      content,
      extractionStatus: 'ready',
      extractionError: null,
      title: deriveTitle({ explicitTitle: body.title, content }),
      fileBuffer: null,
    };
  } else {
    const originalFilename = sanitizeOriginalFilename(file.originalname);
    const detected = detectFileKind(originalFilename, file.buffer);
    let content = '';
    let extractionStatus = 'ready';
    let extractionError = null;

    if (detected.kind === 'pdf') {
      content = await extractPdfText(file.buffer);
      if (!content) {
        extractionStatus = 'error';
        extractionError =
          "Aucun texte n'a pu être extrait de ce PDF (document scanné, protégé ou composé uniquement d'images).";
      } else if (content.length > MAX_EXTRACTED_CHARS) {
        throw new HttpError(
          422,
          'EXTRACTED_TEXT_TOO_LARGE',
          `Le texte extrait du PDF est trop volumineux (${content.length.toLocaleString('fr-FR')} caractères, maximum ${MAX_EXTRACTED_CHARS.toLocaleString('fr-FR')}).`,
        );
      }
    } else if (detected.kind === 'markdown' || detected.kind === 'text') {
      content = decodeTextBuffer(file.buffer, { label: `Le fichier « ${originalFilename} »` });
      if (content.length > MAX_CONTENT_CHARS) {
        throw HttpError.badRequest(
          `Le fichier est trop volumineux (${content.length.toLocaleString('fr-FR')} caractères, maximum ${MAX_CONTENT_CHARS.toLocaleString('fr-FR')}).`,
        );
      }
    }

    prepared = {
      sourceKind: 'file',
      originalFilename,
      storedFilename: `${randomUUID()}${detected.extension}`,
      mimeType: detected.mimeType,
      fileSize: file.buffer.length,
      content,
      extractionStatus,
      extractionError,
      title: deriveTitle({ explicitTitle: body.title, originalFilename, content }),
      fileBuffer: file.buffer,
    };
  }

  assertTitleAvailable(db, chapterId, prepared.title);

  let writtenPath = null;
  try {
    if (prepared.fileBuffer) {
      fs.mkdirSync(uploadsDir, { recursive: true });
      writtenPath = resolveStoredPath(uploadsDir, prepared.storedFilename);
      fs.writeFileSync(writtenPath, prepared.fileBuffer, { flag: 'wx' });
    }

    const resourceId = transaction(db, () => {
      const position = db
        .prepare(
          'SELECT COALESCE(MAX(position), -1) + 1 AS next FROM resources WHERE chapter_id = ? AND deleted_at IS NULL',
        )
        .get(chapterId).next;
      const inserted = db
        .prepare(
          `INSERT INTO resources (
             chapter_id, title, type, source_kind, original_filename, stored_filename,
             mime_type, file_size, content, extraction_status, extraction_error, position
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           RETURNING id`,
        )
        .get(
          chapterId,
          prepared.title,
          type,
          prepared.sourceKind,
          prepared.originalFilename,
          prepared.storedFilename,
          prepared.mimeType,
          prepared.fileSize,
          prepared.content,
          prepared.extractionStatus,
          prepared.extractionError,
          position,
        );
      if (prepared.content) replaceResourceChunks(db, inserted.id, prepared.content);
      return inserted.id;
    });

    if (options.autoFormat !== false) {
      if (prepared.content) autoStartFormatting(db, resourceId);
      else autoStartTranscription(db, uploadsDir, resourceId);
    }

    return getResource(db, resourceId);
  } catch (error) {
    if (writtenPath) {
      try {
        fs.rmSync(writtenPath, { force: true });
      } catch {
        // Le fichier orphelin sera ignoré ; l'erreur d'origine reste prioritaire.
      }
    }
    throw error;
  }
}

/** Modifie le titre, le type et/ou le contenu (texte extrait ou collé) d'une ressource. */
export function updateResource(db, rawId, rawBody) {
  const id = parseId(rawId);
  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['title', 'type', 'content']);
  requireAtLeastOneField(body, ['title', 'type', 'content']);

  const current = db
    .prepare(
      `SELECT r.id, r.chapter_id, r.title, r.type, r.content FROM resources r
       JOIN chapters c ON c.id = r.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
       WHERE r.id = ? AND r.deleted_at IS NULL`,
    )
    .get(id);
  if (!current) throw HttpError.notFound('Ressource introuvable.');

  const nextTitle = body.title !== undefined ? cleanLabel(body.title, { field: 'Le titre', max: MAX_TITLE_CHARS }) : current.title;
  const nextType = body.type !== undefined ? parseEnum(body.type, RESOURCE_TYPES, { field: 'Le type de ressource' }) : current.type;
  const contentProvided = body.content !== undefined;
  const nextContent = contentProvided
    ? cleanContent(body.content, { field: 'Le contenu', max: MAX_CONTENT_CHARS })
    : current.content;

  if (nextTitle !== current.title) {
    assertTitleAvailable(db, current.chapter_id, nextTitle, id);
  }

  if (contentProvided) {
    invalidateFormatting(db, id);
    invalidateTranscription(db, id);
  }

  transaction(db, () => {
    if (contentProvided) {
      db.prepare(
        `UPDATE resources
         SET title = ?, type = ?, content = ?, extraction_status = 'ready', extraction_error = NULL,
             formatted_content = NULL, format_status = 'none', format_error = NULL, format_progress = 0,
             format_provider = NULL, format_model = NULL, formatted_at = NULL,
             transcription_status = 'none', transcription_error = NULL,
             transcription_provider = NULL, transcription_model = NULL, transcribed_at = NULL
         WHERE id = ?`,
      ).run(nextTitle, nextType, nextContent, id);
      replaceResourceChunks(db, id, nextContent);
    } else {
      db.prepare('UPDATE resources SET title = ?, type = ? WHERE id = ?').run(nextTitle, nextType, id);
    }
  });

  return getResource(db, id);
}

/**
 * Déplace une ressource dans la corbeille pour 30 jours (contenu, question, fichiers
 * conservés). Les traitements IA en cours sont abandonnés.
 */
export function deleteResource(db, uploadsDir, rawId) {
  const id = parseId(rawId);
  const row = db
    .prepare(
      `SELECT r.id FROM resources r
       JOIN chapters c ON c.id = r.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
       WHERE r.id = ? AND r.deleted_at IS NULL`,
    )
    .get(id);
  if (!row) throw HttpError.notFound('Ressource introuvable.');

  invalidateFormatting(db, id);
  invalidateTranscription(db, id);
  transaction(db, () => {
    softDeleteRow(db, 'resource', id);
    neutralizeResourceJobs(db, id);
  });
}

/** Renumérote les ressources d'un chapitre ; la liste fournie doit correspondre exactement au chapitre. */
export function reorderResources(db, rawBody) {
  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['chapterId', 'ids']);
  const chapterId = parseId(body.chapterId, 'Identifiant de chapitre');
  assertChapterExists(db, chapterId);
  const ids = parseIdList(body.ids, 'ids');

  const existingIds = db
    .prepare('SELECT id FROM resources WHERE chapter_id = ? AND deleted_at IS NULL ORDER BY position, id')
    .all(chapterId)
    .map((row) => row.id);
  const sameSet =
    existingIds.length === ids.length && existingIds.every((id) => ids.includes(id));
  if (!sameSet) {
    throw HttpError.conflict(
      'ORDER_CONFLICT',
      'La liste des ressources a changé. Rechargez le chapitre puis réessayez.',
    );
  }

  transaction(db, () => {
    const update = db.prepare('UPDATE resources SET position = ? WHERE id = ? AND chapter_id = ?');
    ids.forEach((id, index) => update.run(index, id, chapterId));
  });

  return listResourcesForChapter(db, chapterId);
}

/** Informations nécessaires pour servir le fichier d'origine d'une ressource. */
export function getResourceFileInfo(db, uploadsDir, rawId) {
  const id = parseId(rawId);
  const row = db
    .prepare(
      `SELECT r.id, r.original_filename, r.stored_filename, r.mime_type FROM resources r
       JOIN chapters c ON c.id = r.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
       WHERE r.id = ? AND r.deleted_at IS NULL`,
    )
    .get(id);
  if (!row) throw HttpError.notFound('Ressource introuvable.');
  if (!row.stored_filename) {
    throw HttpError.notFound("Cette ressource n'a pas de fichier d'origine (texte collé).");
  }
  const absolutePath = resolveStoredPath(uploadsDir, row.stored_filename);
  let stat;
  try {
    stat = fs.statSync(absolutePath);
  } catch {
    throw HttpError.notFound("Le fichier d'origine est introuvable sur le disque.");
  }
  return {
    absolutePath,
    size: stat.size,
    mimeType: row.mime_type || 'application/octet-stream',
    originalFilename: row.original_filename || path.basename(row.stored_filename),
  };
}

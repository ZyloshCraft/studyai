import multer from 'multer';
import { HttpError } from '../lib/http-error.js';

function sqliteMessage(error) {
  return typeof error?.message === 'string' ? error.message : '';
}

/** Convertit les erreurs connues (HTTP, Multer, JSON, SQLite) en réponses JSON cohérentes. */
export function errorHandler(error, req, res, _next) {
  if (res.headersSent) {
    res.end();
    return;
  }

  // Erreurs métier explicites.
  if (error instanceof HttpError) {
    const payload = { error: { code: error.code, message: error.message } };
    if (error.details !== undefined) payload.error.details = error.details;
    res.status(error.status).json(payload);
    return;
  }

  // Corps JSON mal formé (body-parser / express.json).
  if (error?.type === 'entity.parse.failed' || (error instanceof SyntaxError && error?.status === 400 && 'body' in error)) {
    res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Le corps JSON est mal formé.' } });
    return;
  }
  if (error?.type === 'entity.too.large') {
    res.status(413).json({
      error: { code: 'PAYLOAD_TOO_LARGE', message: 'Le corps de la requête est trop volumineux (maximum 2 Mo).' },
    });
    return;
  }

  // Erreurs d'upload Multer.
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({
        error: {
          code: 'FILE_TOO_LARGE',
          message: 'Le fichier dépasse la taille maximale autorisée (25 Mo).',
        },
      });
      return;
    }
    if (error.code === 'LIMIT_UNEXPECTED_FILE' || error.code === 'LIMIT_FILE_COUNT') {
      res.status(400).json({
        error: {
          code: 'UPLOAD_FIELD_INVALID',
          message:
            'Un seul fichier est accepté : champ « file » pour une ressource, champ « image » pour une photo de brouillon.',
        },
      });
      return;
    }
    res.status(400).json({
      error: { code: 'UPLOAD_REJECTED', message: `Upload refusé (${error.code}).` },
    });
    return;
  }

  // Contraintes SQLite (filet de sécurité : les services vérifient déjà les cas courants).
  if (error?.code === 'ERR_SQLITE_ERROR') {
    const message = sqliteMessage(error);
    if (message.includes('UNIQUE constraint failed')) {
      let userMessage = 'Cette entrée existe déjà.';
      if (message.includes('subjects.name')) userMessage = 'Une matière portant ce nom existe déjà.';
      else if (message.includes('chapters.subject_id') || message.includes('chapters.title')) {
        userMessage = 'Un chapitre portant ce titre existe déjà dans cette matière.';
      } else if (message.includes('resources.chapter_id') || message.includes('resources.title')) {
        userMessage = 'Une ressource portant ce titre existe déjà dans ce chapitre.';
      }
      res.status(409).json({ error: { code: 'DUPLICATE', message: userMessage } });
      return;
    }
    if (message.includes('FOREIGN KEY constraint failed')) {
      res.status(409).json({
        error: { code: 'INVALID_REFERENCE', message: 'Référence invalide : l’élément parent n’existe pas ou plus.' },
      });
      return;
    }
    if (message.includes('CHECK constraint failed')) {
      res.status(400).json({ error: { code: 'INVALID_DATA', message: 'Les données envoyées ne respectent pas les contraintes.' } });
      return;
    }
  }

  console.error('[Erreur interne]', error);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Erreur interne du serveur.' } });
}

export function notFoundHandler(req, res) {
  res.status(404).json({
    error: { code: 'ROUTE_NOT_FOUND', message: `Route introuvable : ${req.method} ${req.originalUrl}.` },
  });
}

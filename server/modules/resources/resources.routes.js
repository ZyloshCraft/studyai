import fs from 'node:fs';
import { Router } from 'express';
import multer from 'multer';
import { MAX_UPLOAD_BYTES } from './text-extraction.js';
import { requestResourceFormat } from './ai-format.js';
import { requestResourceTranscription } from './ai-transcribe.js';
import { getReadingProgress, saveReadingProgress } from './reading-progress.service.js';
import {
  createResource,
  deleteResource,
  getResource,
  getResourceFileInfo,
  reorderResources,
  updateResource,
} from './resources.service.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
    fields: 10,
    // Le contenu collé peut atteindre 400 000 caractères (UTF-8, jusqu'à 4 octets par caractère).
    fieldSize: 2 * 1024 * 1024,
    parts: 12,
  },
});
const uploadSingleFile = upload.single('file');

/** N'active Multer que pour un upload multipart ; le JSON est déjà parsé par express.json. */
function acceptFileOrJson(req, res, next) {
  if (req.is('multipart/form-data')) {
    uploadSingleFile(req, res, (error) => {
      if (error) next(error);
      else next();
    });
    return;
  }
  next();
}

export function createResourcesRouter(db, uploadsDir, options = {}) {
  const router = Router();
  const autoFormat = options.autoFormat !== false;

  // Création : POST /api/chapters/:chapterId/resources (multipart avec `file`, ou JSON avec `content`).
  router.post('/chapters/:chapterId/resources', acceptFileOrJson, async (req, res) => {
    const resource = await createResource(db, uploadsDir, req.params.chapterId, req.body, req.file ?? null, {
      autoFormat,
    });
    res.status(201).json(resource);
  });

  // Relance manuelle de la mise en forme IA : 202, le statut est suivi via GET /resources/:id.
  router.post('/resources/:id/format', (req, res) => {
    const id = requestResourceFormat(db, req.params.id);
    res.status(202).json(getResource(db, id));
  });

  // Transcription IA d'une photo : 202, le statut est suivi via GET /resources/:id.
  router.post('/resources/:id/transcribe', (req, res) => {
    const id = requestResourceTranscription(db, uploadsDir, req.params.id);
    res.status(202).json(getResource(db, id));
  });

  // Réordonnancement : doit être déclaré avant /resources/:id.
  router.put('/resources/reorder', (req, res) => {
    res.json(reorderResources(db, req.body));
  });

  // Progression de lecture (0 à 1) : GET pour relire, PUT pour enregistrer.
  router.get('/resources/:id/progress', (req, res) => {
    res.json(getReadingProgress(db, req.params.id));
  });

  router.put('/resources/:id/progress', (req, res) => {
    res.json(saveReadingProgress(db, req.params.id, req.body));
  });

  // Fichier d'origine (PDF, image) servi en ligne pour le lecteur.
  router.get('/resources/:id/file', (req, res, next) => {
    let info;
    try {
      info = getResourceFileInfo(db, uploadsDir, req.params.id);
    } catch (error) {
      next(error);
      return;
    }

    res.status(200);
    const contentType =
      /^text\//i.test(info.mimeType) && !/charset=/i.test(info.mimeType)
        ? `${info.mimeType}; charset=utf-8`
        : info.mimeType;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(info.size));
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(info.originalFilename)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');

    const stream = fs.createReadStream(info.absolutePath);
    stream.on('error', (error) => {
      if (!res.headersSent) next(error);
      else res.destroy(error);
    });
    stream.pipe(res);
  });

  router.get('/resources/:id', (req, res) => {
    res.json(getResource(db, req.params.id));
  });

  router.patch('/resources/:id', (req, res) => {
    res.json(updateResource(db, req.params.id, req.body));
  });

  router.delete('/resources/:id', (req, res) => {
    deleteResource(db, uploadsDir, req.params.id);
    res.status(204).end();
  });

  return router;
}

import fs from 'node:fs';
import { Router } from 'express';
import multer from 'multer';
import { MAX_UPLOAD_BYTES } from '../resources/text-extraction.js';
import {
  createExercise,
  createSimilarExercise,
  deleteExercise,
  getExercise,
  getSubmissionImageInfo,
  listExercises,
  submitExercise,
} from './exercises.service.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
    fields: 4,
    // answerText : 12 000 caractères maximum, large marge UTF-8.
    fieldSize: 256 * 1024,
    parts: 6,
  },
});
const uploadSingleImage = upload.single('image');

/** N'active Multer que pour la photo multipart ; le JSON est déjà parsé par express.json. */
function acceptImageOrJson(req, res, next) {
  if (req.is('multipart/form-data')) {
    uploadSingleImage(req, res, (error) => {
      if (error) next(error);
      else next();
    });
    return;
  }
  next();
}

export function createExercisesRouter(db, uploadsDir) {
  const router = Router();

  router.post('/chapters/:chapterId/exercises', async (req, res) => {
    res.status(201).json(await createExercise(db, req.params.chapterId, req.body));
  });

  router.get('/chapters/:chapterId/exercises', (req, res) => {
    res.json(listExercises(db, req.params.chapterId));
  });

  router.get('/exercises/:id', (req, res) => {
    res.json(getExercise(db, req.params.id));
  });

  router.delete('/exercises/:id', (req, res) => {
    deleteExercise(db, uploadsDir, req.params.id);
    res.status(204).end();
  });

  router.post('/exercises/:id/similar', async (req, res) => {
    res.status(201).json(await createSimilarExercise(db, req.params.id, req.body));
  });

  router.post('/exercises/:id/submissions', acceptImageOrJson, async (req, res) => {
    res
      .status(201)
      .json(await submitExercise(db, uploadsDir, req.params.id, req.body, req.file ?? null));
  });

  // Photo de brouillon d'une copie, servie en ligne pour le récapitulatif.
  router.get('/exercise-submissions/:id/image', (req, res, next) => {
    let info;
    try {
      info = getSubmissionImageInfo(db, uploadsDir, req.params.id);
    } catch (error) {
      next(error);
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', info.mimeType);
    res.setHeader('Content-Length', String(info.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');

    const stream = fs.createReadStream(info.absolutePath);
    stream.on('error', (error) => {
      if (!res.headersSent) next(error);
      else res.destroy(error);
    });
    stream.pipe(res);
  });

  return router;
}

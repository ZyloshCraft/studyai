import express from 'express';
import { UPLOADS_DIR } from './config.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { createSubjectsRouter } from './modules/subjects/subjects.routes.js';
import { createChaptersRouter } from './modules/chapters/chapters.routes.js';
import { createResourcesRouter } from './modules/resources/resources.routes.js';
import { resetStaleFormattingJobs } from './modules/resources/ai-format.js';
import { createSettingsRouter } from './modules/settings/settings.routes.js';
import { createGamificationRouter } from './modules/gamification/gamification.routes.js';
import { createQuizRouter } from './modules/quiz/quiz.routes.js';
import { createExercisesRouter } from './modules/exercises/exercises.routes.js';
import { createChatRouter } from './modules/chat/chat.routes.js';

/**
 * Construit l'application Express avec ses dépendances injectées.
 * Les tests créent leur propre base en mémoire et leur dossier uploads temporaire.
 */
export function createApp({ db, uploadsDir = UPLOADS_DIR, autoFormat = true }) {
  if (!db) throw new Error('createApp nécessite une base SQLite ouverte.');

  // Une mise en forme interrompue par un redémarrage ne doit pas rester « en cours » pour toujours.
  resetStaleFormattingJobs(db);

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (req, res) => {
    try {
      db.prepare('SELECT 1 AS ok').get();
      res.json({ ok: true, service: 'studyai', database: 'ok', timestamp: new Date().toISOString() });
    } catch {
      res.status(503).json({ ok: false, service: 'studyai', database: 'error' });
    }
  });

  app.use('/api/subjects', createSubjectsRouter(db, uploadsDir));
  app.use('/api/chapters', createChaptersRouter(db, uploadsDir));
  app.use('/api/settings', createSettingsRouter(db));
  app.use('/api', createResourcesRouter(db, uploadsDir, { autoFormat }));
  app.use('/api', createGamificationRouter(db));
  app.use('/api', createQuizRouter(db));
  app.use('/api', createExercisesRouter(db, uploadsDir));
  app.use('/api', createChatRouter(db));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

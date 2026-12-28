import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { DIST_DIR, UPLOADS_DIR } from './config.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { HttpError } from './lib/http-error.js';
import { createAuth, resolveAuthConfig } from './modules/auth/auth.js';
import { createSubjectsRouter } from './modules/subjects/subjects.routes.js';
import { createChaptersRouter } from './modules/chapters/chapters.routes.js';
import { createResourcesRouter } from './modules/resources/resources.routes.js';
import { resetStaleFormattingJobs } from './modules/resources/ai-format.js';
import { resetStaleTranscriptionJobs } from './modules/resources/ai-transcribe.js';
import { createSettingsRouter } from './modules/settings/settings.routes.js';
import { createGamificationRouter } from './modules/gamification/gamification.routes.js';
import { createQuizRouter } from './modules/quiz/quiz.routes.js';
import { createReviewRouter } from './modules/review/review.routes.js';
import { createExercisesRouter } from './modules/exercises/exercises.routes.js';
import { createChatRouter } from './modules/chat/chat.routes.js';
import { createSearchRouter } from './modules/search/search.routes.js';
import { createTrashRouter } from './modules/trash/trash.routes.js';
import { purgeExpiredTrash } from './modules/trash/trash.service.js';
import { createStatsRouter } from './modules/stats/stats.routes.js';

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

/**
 * Construit l'application Express avec ses dépendances injectées.
 * Les tests créent leur propre base en mémoire et leur dossier uploads temporaire.
 * `auth: false` désactive explicitement la protection (tests) ; sinon la config vient de l'environnement.
 */
export function createApp({
  db,
  uploadsDir = UPLOADS_DIR,
  autoFormat = true,
  distDir = DIST_DIR,
  serveFrontend = true,
  auth: authOverrides = null,
}) {
  if (!db) throw new Error('createApp nécessite une base SQLite ouverte.');

  // Une mise en forme ou une transcription interrompue par un redémarrage ne doit pas rester « en cours » pour toujours.
  resetStaleFormattingJobs(db);
  resetStaleTranscriptionJobs(db);
  // Corbeille : purge définitive des éléments supprimés depuis plus de 30 jours.
  try {
    purgeExpiredTrash(db, uploadsDir);
  } catch {
    // Ne bloque jamais le démarrage ; la purge est retentée à chaque listing de la corbeille.
  }

  const authConfig =
    authOverrides === false
      ? resolveAuthConfig({ accessCodeHash: '', sessionSecret: '' })
      : resolveAuthConfig(authOverrides);
  const auth = createAuth(authConfig);

  const app = express();
  app.disable('x-powered-by');
  // Le tunnel playit arrive par la boucle locale : on fait confiance aux en-têtes de proxy locaux.
  app.set('trust proxy', 'loopback');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (req, res) => {
    try {
      db.prepare('SELECT 1 AS ok').get();
      res.json({ ok: true, service: 'studyai', database: 'ok', timestamp: new Date().toISOString() });
    } catch {
      res.status(503).json({ ok: false, service: 'studyai', database: 'error' });
    }
  });

  // Authentification par code d'accès (désactivée si ACCESS_CODE_HASH est vide).
  app.use('/api/auth', auth.router);
  app.use('/api', auth.requireAuth);

  app.use('/api/subjects', createSubjectsRouter(db, uploadsDir));
  app.use('/api/chapters', createChaptersRouter(db, uploadsDir));
  app.use('/api/settings', createSettingsRouter(db));
  app.use('/api', createResourcesRouter(db, uploadsDir, { autoFormat }));
  app.use('/api', createGamificationRouter(db));
  app.use('/api', createQuizRouter(db));
  app.use('/api', createReviewRouter(db));
  app.use('/api', createExercisesRouter(db, uploadsDir));
  app.use('/api', createChatRouter(db));
  app.use('/api/search', createSearchRouter(db));
  app.use('/api/trash', createTrashRouter(db, uploadsDir));
  app.use('/api/stats', createStatsRouter(db));

  // Toute route /api inconnue reste une 404 JSON (jamais le index.html de la SPA).
  app.use('/api', notFoundHandler);

  const indexPath = path.join(distDir, 'index.html');
  const hasFrontend = serveFrontend && Boolean(distDir) && fs.existsSync(indexPath);
  if (hasFrontend) {
    app.use(
      express.static(distDir, {
        index: false,
        etag: true,
        setHeaders(res, filePath) {
          const normalized = filePath.split(path.sep).join('/');
          if (normalized.includes('/assets/')) {
            // Fichiers au nom haché par Vite : cache long immuable.
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (normalized.endsWith('/sw.js') || normalized.endsWith('.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=3600');
          }
        },
      }),
    );

    const sendIndex = (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
      res.sendFile(indexPath);
    };

    // Repli SPA : toute navigation (sans extension de fichier) rend l'application.
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      if (path.extname(req.path)) {
        next();
        return;
      }
      sendIndex(req, res);
    });
  }

  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      next(HttpError.notFound(`Route introuvable : ${req.method} ${req.originalUrl}.`));
      return;
    }
    notFoundHandler(req, res);
  });
  app.use(errorHandler);

  app.locals.authRequired = authConfig.required;
  return app;
}

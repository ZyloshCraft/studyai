import { createApp } from './app.js';
import { DB_PATH, DEFAULT_PORT, UPLOADS_DIR, env, envNumber } from './config.js';
import { ensureDataDirs, openDatabase } from './db/index.js';
import { getAiConfig } from './modules/ai/config.js';

function main() {
  // SONDE TEMPORAIRE : panne simulée au démarrage en production pour valider le rollback (retirée aussitôt).
  if (process.env.NODE_ENV === 'production') {
    console.error('Simulation de panne au démarrage (test de rollback).');
    process.exit(1);
  }
  ensureDataDirs();
  const db = openDatabase();

  let aiConfig;
  try {
    aiConfig = getAiConfig(db);
  } catch (error) {
    db.close();
    console.error(`Configuration IA invalide : ${error.message}`);
    process.exit(1);
  }

  const host = env('HOST', '127.0.0.1');
  const port = envNumber('PORT', DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    db.close();
    console.error(`PORT invalide : ${port} (attendu un entier entre 1 et 65535).`);
    process.exit(1);
  }

  const app = createApp({ db });
  const server = app.listen(port, host, () => {
    const ready = aiConfig.providerOrder
      .map((id) => aiConfig.providers[id])
      .filter((provider) => provider.ready)
      .map((provider) => `${provider.label} (${provider.model})`);
    console.log(`StudyAI prête sur http://${host}:${port}`);
    console.log(`Accès protégé par code : ${app.locals.authRequired ? 'oui' : 'non (développement local)'}`);
    console.log(`Base SQLite : ${DB_PATH}`);
    console.log(`Fichiers importés : ${UPLOADS_DIR}`);
    console.log(
      ready.length > 0
        ? `Providers IA prêts : ${ready.join(' → ')}`
        : "Aucun provider IA prêt : ajoutez une clé API dans les paramètres IA (les imports et la bibliothèque restent disponibles).",
    );
  });

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Le port ${port} est déjà utilisé. Arrêtez l'autre processus ou changez PORT dans .env.`);
    } else {
      console.error(`Erreur du serveur : ${error.message}`);
    }
    db.close();
    process.exit(1);
  });

  let stopping = false;
  const shutdown = (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`\nArrêt du serveur (${signal})…`);
    const forceExit = setTimeout(() => process.exit(1), 5000);
    forceExit.unref();
    server.close(() => {
      clearTimeout(forceExit);
      try {
        db.close();
      } catch {
        // ignore
      }
      process.exit(0);
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

try {
  main();
} catch (error) {
  console.error(`Démarrage impossible : ${error.message}`);
  process.exit(1);
}

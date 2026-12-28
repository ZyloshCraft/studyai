import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DB_PATH, SCHEMA_PATH, UPLOADS_DIR } from '../config.js';

const SCHEMA_SQL = fs.readFileSync(SCHEMA_PATH, 'utf8');

/** Colonnes ajoutées après la première version du schéma (migration douce des bases existantes). */
const COLUMN_MIGRATIONS = {
  subjects: [
    ['deleted_at', 'TEXT'],
    ['deleted_name', 'TEXT'],
  ],
  chapters: [
    ['deleted_at', 'TEXT'],
    ['deleted_name', 'TEXT'],
  ],
  resources: [
    ['formatted_content', 'TEXT'],
    ['format_status', "TEXT NOT NULL DEFAULT 'none' CHECK (format_status IN ('none', 'pending', 'ready', 'error'))"],
    ['format_error', 'TEXT'],
    ['format_progress', 'INTEGER NOT NULL DEFAULT 0 CHECK (format_progress >= 0 AND format_progress <= 100)'],
    ['format_provider', 'TEXT'],
    ['format_model', 'TEXT'],
    ['formatted_at', 'TEXT'],
    [
      'transcription_status',
      "TEXT NOT NULL DEFAULT 'none' CHECK (transcription_status IN ('none', 'pending', 'ready', 'error'))",
    ],
    ['transcription_error', 'TEXT'],
    ['transcription_provider', 'TEXT'],
    ['transcription_model', 'TEXT'],
    ['transcribed_at', 'TEXT'],
    ['deleted_at', 'TEXT'],
    ['deleted_name', 'TEXT'],
  ],
};

function applyMigrations(db) {
  for (const [table, columns] of Object.entries(COLUMN_MIGRATIONS)) {
    if (!tableExists(db, table)) continue;
    const existing = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name));
    for (const [name, definition] of columns) {
      if (existing.has(name)) continue;
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
    }
  }
}

function tableExists(db, name) {
  return Boolean(db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

/**
 * Synchronise l'index FTS5 avec la table `resources`.
 * - Base antérieure à la recherche plein texte (table absente avant le schéma) : reconstruction.
 * - Index désynchronisé (nombre de documents indexés différent du nombre de ressources, ex.
 *   sauvegarde restaurée partiellement ou table recréée) : reconstruction.
 * `INSERT INTO resources_fts(resources_fts) VALUES('rebuild')` relit la table de contenu.
 */
function syncResourceSearchIndex(db, { created }) {
  let indexed = 0;
  try {
    if (tableExists(db, 'resources_fts_docsize')) {
      indexed = db.prepare('SELECT COUNT(*) AS n FROM resources_fts_docsize').get().n;
    }
  } catch {
    indexed = -1;
  }
  const total = db.prepare('SELECT COUNT(*) AS n FROM resources').get().n;
  if (created || indexed !== total) {
    db.exec("INSERT INTO resources_fts(resources_fts) VALUES('rebuild');");
  }
}

/** Crée les dossiers de données (data/ et data/uploads/). */
export function ensureDataDirs() {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

/**
 * Ouvre une base SQLite et applique le schéma (idempotent).
 * @param {string} [file] Chemin du fichier, ou ':memory:' pour les tests.
 */
export function openDatabase(file = DB_PATH) {
  const inMemory = file === ':memory:';
  if (!inMemory) fs.mkdirSync(path.dirname(file), { recursive: true });

  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec('PRAGMA busy_timeout = 5000;');
    if (!inMemory) {
      db.exec('PRAGMA journal_mode = WAL;');
      db.exec('PRAGMA synchronous = NORMAL;');
    }
    // Ancienne base : compléter les colonnes manquantes (dont celles de `resources`)
    // avant le schéma, car les index et triggers référencent ces colonnes.
    applyMigrations(db);
    const hadSearchIndex = tableExists(db, 'resources_fts');
    db.exec(SCHEMA_SQL);
    applyMigrations(db);
    syncResourceSearchIndex(db, { created: !hadSearchIndex });
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

/** Supprime le fichier SQLite et ses annexes WAL/SHM. */
export function removeDatabaseFiles(file = DB_PATH) {
  for (const suffix of ['', '-wal', '-shm']) {
    const target = `${file}${suffix}`;
    if (fs.existsSync(target)) fs.rmSync(target, { force: true });
  }
}

/**
 * Exécute `fn` dans une transaction IMMEDIATE.
 * Rollback automatique si `fn` lève une erreur.
 */
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // La transaction a déjà été annulée par SQLite : on remonte l'erreur d'origine.
    }
    throw error;
  }
}

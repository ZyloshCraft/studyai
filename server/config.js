import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Racine du projet, ancrée sur ce fichier (indépendante du cwd). */
export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ENV_FILE = path.join(ROOT_DIR, '.env');
if (fs.existsSync(ENV_FILE)) {
  try {
    process.loadEnvFile(ENV_FILE);
  } catch (error) {
    throw new Error(`Fichier .env illisible ou invalide (${ENV_FILE}) : ${error.message}`);
  }
}

/**
 * Lit une variable d'environnement texte.
 * Une valeur absente ou vide retombe sur `fallback`.
 */
export function env(name, fallback = '') {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = raw.trim();
  return value === '' ? fallback : value;
}

/** Convertit une variable "true/false" en booléen, avec valeur par défaut. */
export function envBool(name, fallback) {
  const raw = env(name, '');
  if (raw === '') return fallback;
  if (['true', '1', 'yes', 'on'].includes(raw.toLowerCase())) return true;
  if (['false', '0', 'no', 'off'].includes(raw.toLowerCase())) return false;
  throw new Error(`Variable ${name} invalide : "${raw}" (attendu true ou false).`);
}

/** Convertit une variable numérique en nombre fini, avec valeur par défaut. */
export function envNumber(name, fallback) {
  const raw = env(name, '');
  if (raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`Variable ${name} invalide : "${raw}" (attendu un nombre).`);
  }
  return value;
}

/** Port d'écoute HTTP par défaut (8790 pour ne pas entrer en conflit avec le serveur DANEW sur 8787). */
export const DEFAULT_PORT = 8790;

export const DATA_DIR = path.resolve(ROOT_DIR, env('DATA_DIR', 'data'));
export const DB_PATH = path.join(DATA_DIR, 'app.db');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const SCHEMA_PATH = path.join(ROOT_DIR, 'server', 'db', 'schema.sql');
export const DIST_DIR = path.join(ROOT_DIR, 'dist');

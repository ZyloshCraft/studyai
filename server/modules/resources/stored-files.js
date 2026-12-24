import fs from 'node:fs';
import path from 'node:path';

/** Résout un nom de fichier stocké en chemin absolu confiné dans uploads/. */
export function resolveStoredPath(uploadsDir, storedFilename) {
  if (typeof storedFilename !== 'string' || storedFilename.length === 0) {
    throw new Error('Nom de fichier stocké invalide.');
  }
  const base = path.resolve(uploadsDir);
  const target = path.resolve(base, storedFilename);
  if (target === base || !target.startsWith(base + path.sep)) {
    throw new Error('Chemin de fichier stocké hors du dossier uploads.');
  }
  return target;
}

/**
 * Colonnes autorisées à référencer un fichier de uploads/ (liste blanche : les noms
 * de table et de colonne ne viennent jamais de l'extérieur).
 */
const REFERENCE_COLUMNS = [
  { table: 'resources', column: 'stored_filename' },
  { table: 'exercise_submissions', column: 'answer_image' },
];

function buildReferenceStatements(db, options) {
  const targets =
    options && (options.table !== undefined || options.column !== undefined)
      ? [{ table: options.table, column: options.column }]
      : REFERENCE_COLUMNS;
  return targets.map((target) => {
    const allowed = REFERENCE_COLUMNS.find((item) => item.table === target.table && item.column === target.column);
    if (!allowed) {
      throw new Error(`Référence de fichier non autorisée : ${target.table}.${target.column}`);
    }
    return db.prepare(`SELECT COUNT(*) AS n FROM ${allowed.table} WHERE ${allowed.column} = ?`);
  });
}

/**
 * Supprime les fichiers stockés qui ne sont plus référencés par aucune ressource
 * ni aucune copie d'exercice (photo de brouillon).
 * Appelé après la suppression en base d'un chapitre, d'une matière ou d'un exercice.
 *
 * @param {object} [options] Restreint le test de référence à `{ table, column }` (liste blanche).
 */
export function removeStoredFilesIfUnused(db, uploadsDir, storedFilenames, options = undefined) {
  const statements = buildReferenceStatements(db, options);
  for (const storedFilename of new Set(storedFilenames)) {
    if (!storedFilename) continue;
    try {
      if (statements.some((statement) => Number(statement.get(storedFilename).n) > 0)) continue;
      fs.rmSync(resolveStoredPath(uploadsDir, storedFilename), { force: true });
    } catch (error) {
      console.warn(`[Fichiers] Suppression impossible (${storedFilename}) : ${error.message}`);
    }
  }
}

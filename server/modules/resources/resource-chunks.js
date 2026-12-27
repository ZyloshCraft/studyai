import { buildChunkRows } from './chunking.js';

/**
 * Reconstruit les extraits indexés (`resource_chunks`) d'une ressource :
 * supprime les anciens morceaux puis insère le découpage du contenu fourni.
 * À appeler dans une transaction pour que contenu et extraits restent cohérents.
 *
 * @returns {number} nombre de morceaux créés
 */
export function replaceResourceChunks(db, resourceId, content) {
  db.prepare('DELETE FROM resource_chunks WHERE resource_id = ?').run(resourceId);
  const insert = db.prepare(
    'INSERT INTO resource_chunks (resource_id, chunk_index, content, token_estimate) VALUES (?, ?, ?, ?)',
  );
  const rows = buildChunkRows(content);
  for (const row of rows) {
    insert.run(resourceId, row.chunkIndex, row.content, row.tokenEstimate);
  }
  return rows.length;
}

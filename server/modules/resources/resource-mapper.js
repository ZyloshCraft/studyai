/** Colonnes SQL communes aux listes de ressources (sans le contenu complet). */
export const RESOURCE_SUMMARY_COLUMNS = `
  r.id, r.chapter_id, r.title, r.type, r.source_kind, r.original_filename,
  r.stored_filename, r.mime_type, r.file_size, r.extraction_status, r.extraction_error,
  r.position, r.created_at, r.updated_at,
  length(r.content) AS char_count,
  (SELECT COUNT(*) FROM resource_chunks rc WHERE rc.resource_id = r.id) AS chunk_count
`;

/** Résumé d'une ressource (sans le contenu) pour les listes et l'arborescence. */
export function mapResourceSummary(row) {
  const hasFile = Boolean(row.stored_filename);
  return {
    id: row.id,
    chapterId: row.chapter_id,
    title: row.title,
    type: row.type,
    sourceKind: row.source_kind,
    originalFilename: row.original_filename ?? null,
    mimeType: row.mime_type ?? null,
    fileSize: row.file_size ?? 0,
    extractionStatus: row.extraction_status,
    extractionError: row.extraction_error ?? null,
    position: row.position,
    charCount: row.char_count ?? 0,
    chunkCount: row.chunk_count ?? 0,
    hasFile,
    fileUrl: hasFile ? `/api/resources/${row.id}/file` : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Ressource complète (lecteur) : résumé + contenu Markdown/texte. */
export function mapResourceDetail(row) {
  return {
    ...mapResourceSummary(row),
    content: row.content ?? '',
  };
}

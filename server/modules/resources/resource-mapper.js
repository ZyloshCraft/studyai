/** Colonnes SQL communes aux listes de ressources (sans le contenu complet). */
export const RESOURCE_SUMMARY_COLUMNS = `
  r.id, r.chapter_id, r.title, r.type, r.source_kind, r.original_filename,
  r.stored_filename, r.mime_type, r.file_size, r.extraction_status, r.extraction_error,
  r.format_status, r.format_error, r.format_progress, r.format_provider, r.format_model, r.formatted_at,
  r.transcription_status, r.transcription_error, r.transcription_provider, r.transcription_model, r.transcribed_at,
  r.position, r.created_at, r.updated_at,
  length(r.content) AS char_count,
  length(r.formatted_content) AS formatted_char_count,
  (SELECT COUNT(*) FROM resource_chunks rc WHERE rc.resource_id = r.id) AS chunk_count,
  (SELECT rp.progress FROM reading_progress rp WHERE rp.resource_id = r.id) AS reading_progress,
  (SELECT rp.completed FROM reading_progress rp WHERE rp.resource_id = r.id) AS reading_completed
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
    formatStatus: row.format_status ?? 'none',
    formatError: row.format_error ?? null,
    formatProgress: row.format_progress ?? 0,
    formatProvider: row.format_provider ?? null,
    formatModel: row.format_model ?? null,
    formattedAt: row.formatted_at ?? null,
    formattedCharCount: row.formatted_char_count ?? 0,
    transcriptionStatus: row.transcription_status ?? 'none',
    transcriptionError: row.transcription_error ?? null,
    transcriptionProvider: row.transcription_provider ?? null,
    transcriptionModel: row.transcription_model ?? null,
    transcribedAt: row.transcribed_at ?? null,
    position: row.position,
    charCount: row.char_count ?? 0,
    chunkCount: row.chunk_count ?? 0,
    readingProgress: Number.isFinite(Number(row.reading_progress)) ? Number(row.reading_progress) : 0,
    readingCompleted: Number(row.reading_completed ?? 0) === 1,
    hasFile,
    fileUrl: hasFile ? `/api/resources/${row.id}/file` : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Ressource complète (lecteur) : résumé + contenu brut et contenu mis en forme par l'IA. */
export function mapResourceDetail(row) {
  return {
    ...mapResourceSummary(row),
    content: row.content ?? '',
    formattedContent: row.formatted_content ?? null,
  };
}

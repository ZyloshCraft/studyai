/** Transforme une ligne SQL de la table chapters en objet d'API (camelCase). */
export function mapChapter(row) {
  return {
    id: row.id,
    subjectId: row.subject_id,
    title: row.title,
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

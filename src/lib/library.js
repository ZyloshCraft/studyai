/** Parcourt l'arborescence et renvoie toutes les entrées aplaties. */
export function flattenLibrary(subjects = []) {
  const chapters = [];
  const resources = [];
  for (const subject of subjects) {
    for (const chapter of subject.chapters ?? []) {
      chapters.push({ ...chapter, subject });
      for (const resource of chapter.resources ?? []) {
        resources.push({ ...resource, subject, chapter });
      }
    }
  }
  return { chapters, resources };
}

export function libraryStats(subjects = []) {
  const { chapters, resources } = flattenLibrary(subjects);
  return {
    subjects: subjects.length,
    chapters: chapters.length,
    resources: resources.length,
    chunks: resources.reduce((total, resource) => total + (resource.chunkCount ?? 0), 0),
  };
}

export function findSubject(subjects, id) {
  return subjects.find((subject) => subject.id === id) ?? null;
}

export function findChapter(subjects, id) {
  for (const subject of subjects) {
    const chapter = (subject.chapters ?? []).find((item) => item.id === id);
    if (chapter) return { subject, chapter };
  }
  return null;
}

export function findResource(subjects, id) {
  for (const subject of subjects) {
    for (const chapter of subject.chapters ?? []) {
      const resource = (chapter.resources ?? []).find((item) => item.id === id);
      if (resource) return { subject, chapter, resource };
    }
  }
  return null;
}

/**
 * Renvoie une copie du tableau où l'élément `index` est déplacé de `delta`.
 * Renvoie `null` si le déplacement dépasse les bornes.
 */
export function moveItem(list, index, delta) {
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return null;
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return next;
}

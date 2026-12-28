import { useCallback, useState } from 'react';
import { api } from '../lib/api.js';
import { pluralize } from '../lib/format.js';
import { findChapter, findResource, moveItem } from '../lib/library.js';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useRouter } from '../lib/router.jsx';

const TRASH_RETENTION_HINT =
  'Restauration possible pendant 30 jours dans Réglages › Corbeille.';

function trashAction(navigate) {
  return {
    label: 'Voir la corbeille',
    onClick: () => navigate('/settings?tab=trash'),
  };
}

/**
 * Actions partagées sur la bibliothèque : suppressions (déplacement dans la
 * corbeille avec confirmation, redirection si la page courante disparaît) et
 * réordonnancement.
 */
export function useLibraryActions() {
  const { subjects, refresh } = useLibrary();
  const toast = useToast();
  const ui = useUi();
  const { route, navigate } = useRouter();
  const [reordering, setReordering] = useState(null);

  const routeInsideSubject = useCallback(
    (subjectId) => {
      if (route.name === 'subject') return route.id === subjectId;
      if (route.name === 'chapter') return findChapter(subjects, route.id)?.subject.id === subjectId;
      if (route.name === 'resource') return findResource(subjects, route.id)?.subject.id === subjectId;
      return false;
    },
    [route, subjects],
  );

  const refreshQuietly = useCallback(async () => {
    try {
      await refresh({ silent: true });
    } catch {
      // La mutation a réussi ; l'arborescence sera resynchronisée au prochain chargement.
    }
  }, [refresh]);

  const confirmDeleteSubject = useCallback(
    (subject) => {
      const chapters = subject.chapters?.length ?? 0;
      const resources = (subject.chapters ?? []).reduce(
        (total, chapter) => total + (chapter.resources?.length ?? 0),
        0,
      );
      ui.openConfirm({
        title: 'Supprimer la matière',
        message: `Déplacer « ${subject.name} » dans la corbeille ?`,
        details: `${pluralize(chapters, 'chapitre')} et ${pluralize(resources, 'ressource')} seront retirés de la bibliothèque, avec les exercices, séries de quiz, révisions et fichiers associés. ${TRASH_RETENTION_HINT}`,
        confirmLabel: 'Mettre à la corbeille',
        onConfirm: async () => {
          await api.deleteSubject(subject.id);
          const leave = routeInsideSubject(subject.id);
          await refreshQuietly();
          toast.success(
            'Matière déplacée dans la corbeille',
            `« ${subject.name} » et son contenu peuvent être restaurés pendant 30 jours.`,
            { action: trashAction(navigate) },
          );
          if (leave) navigate('/');
        },
      });
    },
    [ui, refreshQuietly, routeInsideSubject, toast, navigate],
  );

  const confirmDeleteChapter = useCallback(
    (chapter) => {
      const resources = chapter.resources?.length ?? 0;
      const onChapter = route.name === 'chapter' && route.id === chapter.id;
      const onResource = route.name === 'resource' && findResource(subjects, route.id)?.chapter.id === chapter.id;
      ui.openConfirm({
        title: 'Supprimer le chapitre',
        message: `Déplacer le chapitre « ${chapter.title} » dans la corbeille ?`,
        details: `${pluralize(resources, 'ressource')} ${resources > 1 ? 'seront retirées' : 'sera retirée'} de la bibliothèque, avec les exercices, séries de quiz, révisions et fichiers associés. ${TRASH_RETENTION_HINT}`,
        confirmLabel: 'Mettre à la corbeille',
        onConfirm: async () => {
          await api.deleteChapter(chapter.id);
          await refreshQuietly();
          toast.success(
            'Chapitre déplacé dans la corbeille',
            `« ${chapter.title} » et ses ressources peuvent être restaurés pendant 30 jours.`,
            { action: trashAction(navigate) },
          );
          if (onChapter || onResource) navigate(`/subjects/${chapter.subjectId}`);
        },
      });
    },
    [ui, toast, refreshQuietly, route, subjects, navigate],
  );

  const confirmDeleteResource = useCallback(
    (resource) => {
      const onResource = route.name === 'resource' && route.id === resource.id;
      ui.openConfirm({
        title: 'Supprimer la ressource',
        message: `Déplacer « ${resource.title} » dans la corbeille ?`,
        details: resource.hasFile
          ? `Le contenu indexé sera retiré de la bibliothèque ; le fichier importé reste conservé jusqu’à la suppression définitive. ${TRASH_RETENTION_HINT}`
          : `Le contenu et ses extraits indexés seront retirés de la bibliothèque. ${TRASH_RETENTION_HINT}`,
        confirmLabel: 'Mettre à la corbeille',
        onConfirm: async () => {
          await api.deleteResource(resource.id);
          await refreshQuietly();
          toast.success(
            'Ressource déplacée dans la corbeille',
            `« ${resource.title} » peut être restaurée pendant 30 jours.`,
            { action: trashAction(navigate) },
          );
          if (onResource) navigate(`/chapters/${resource.chapterId}`);
        },
      });
    },
    [ui, toast, refreshQuietly, route, navigate],
  );

  const runReorder = useCallback(
    async (key, request) => {
      if (reordering) return;
      setReordering(key);
      try {
        await request();
        await refreshQuietly();
      } catch (error) {
        toast.error('Réordonnancement impossible', error?.message || 'Une erreur est survenue.');
        await refreshQuietly();
      } finally {
        setReordering(null);
      }
    },
    [reordering, refreshQuietly, toast],
  );

  const reorderSubjects = useCallback(
    (index, delta) => {
      const next = moveItem(subjects, index, delta);
      if (!next) return;
      runReorder('subjects', () => api.reorderSubjects(next.map((subject) => subject.id)));
    },
    [subjects, runReorder],
  );

  const reorderChapters = useCallback(
    (subject, index, delta) => {
      const chapters = subject.chapters ?? [];
      const next = moveItem(chapters, index, delta);
      if (!next) return;
      runReorder(`chapters:${subject.id}`, () =>
        api.reorderChapters(subject.id, next.map((chapter) => chapter.id)),
      );
    },
    [runReorder],
  );

  const reorderResources = useCallback(
    (chapter, index, delta) => {
      const resources = chapter.resources ?? [];
      const next = moveItem(resources, index, delta);
      if (!next) return;
      runReorder(`resources:${chapter.id}`, () =>
        api.reorderResources(chapter.id, next.map((resource) => resource.id)),
      );
    },
    [runReorder],
  );

  return {
    reordering,
    confirmDeleteSubject,
    confirmDeleteChapter,
    confirmDeleteResource,
    reorderSubjects,
    reorderChapters,
    reorderResources,
  };
}

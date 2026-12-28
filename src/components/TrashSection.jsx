import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  FileText,
  Folder,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { ConnectionErrorState, EmptyState, ErrorState, LoadingState } from './States.jsx';
import { resourceTypeMeta } from '../lib/constants.js';
import { formatDate, pluralize } from '../lib/format.js';

const GROUPS = [
  { type: 'subject', label: 'Matières', icon: Folder },
  { type: 'chapter', label: 'Chapitres', icon: BookOpen },
  { type: 'resource', label: 'Ressources', icon: FileText },
];

const RESTORE_DONE = {
  subject: 'Matière restaurée',
  chapter: 'Chapitre restauré',
  resource: 'Ressource restaurée',
};

function itemKey(item) {
  return `${item.type}:${item.id}`;
}

function parentPath(item) {
  if (!item.parent) return null;
  if (item.type === 'chapter') return item.parent.subject ? `Matière : ${item.parent.subject}` : null;
  const parts = [];
  if (item.parent.subject) parts.push(item.parent.subject);
  if (item.parent.chapter) parts.push(item.parent.chapter);
  return parts.length > 0 ? parts.join(' › ') : null;
}

function countsLabel(item) {
  if (item.type === 'subject') {
    return `${pluralize(item.counts?.chapters ?? 0, 'chapitre')} · ${pluralize(item.counts?.resources ?? 0, 'ressource')}`;
  }
  if (item.type === 'chapter') {
    return pluralize(item.counts?.resources ?? 0, 'ressource');
  }
  return resourceTypeMeta(item.resourceType).label;
}

/**
 * Onglet Corbeille des réglages : liste les éléments supprimés (matières,
 * chapitres, ressources), permet de les restaurer ou de les effacer
 * définitivement avant la purge automatique à 30 jours.
 */
export function TrashSection() {
  const { refresh } = useLibrary();
  const toast = useToast();
  const ui = useUi();
  const [state, setState] = useState({ items: [], retentionDays: 30, status: 'loading', error: null });
  const [busyKey, setBusyKey] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    requestId.current += 1;
    const id = requestId.current;
    if (!silent) {
      setState((previous) => ({ ...previous, status: 'loading', error: null }));
    }
    try {
      const data = await api.listTrash();
      if (id !== requestId.current) return;
      setState({
        items: Array.isArray(data?.items) ? data.items : [],
        retentionDays:
          Number.isFinite(Number(data?.retentionDays)) && Number(data.retentionDays) > 0
            ? Number(data.retentionDays)
            : 30,
        status: 'ready',
        error: null,
      });
    } catch (error) {
      if (id !== requestId.current) return;
      if (silent) {
        // Rechargement discret : on garde la liste affichée et on signale l'échec.
        toast.error('Corbeille indisponible', error?.message || 'Impossible d’actualiser la corbeille.');
        return;
      }
      setState((previous) => ({ ...previous, status: 'error', error }));
    }
  }, [toast]);

  useEffect(() => {
    load().catch(() => {});
    return () => {
      requestId.current += 1;
    };
  }, [load]);

  const syncLibrary = useCallback(async () => {
    try {
      await refresh({ silent: true });
    } catch {
      // La liste de la corbeille reste à jour ; la bibliothèque se resynchronisera à la prochaine navigation.
    }
  }, [refresh]);

  const handleRefresh = async () => {
    if (refreshing || busyKey) return;
    setRefreshing(true);
    try {
      await load({ silent: true });
    } finally {
      setRefreshing(false);
    }
  };

  const handleRestore = async (item) => {
    const key = itemKey(item);
    if (busyKey) return;
    setBusyKey(key);
    try {
      await api.restoreTrashItem(item.type, item.id);
      await Promise.all([load({ silent: true }), syncLibrary()]);
      toast.success(
        RESTORE_DONE[item.type] ?? 'Élément restauré',
        `« ${item.title} » est de retour dans la bibliothèque.`,
      );
    } catch (error) {
      if (error?.status === 404) {
        await load({ silent: true });
      }
      toast.error('Restauration impossible', error?.message || 'Réessayez dans un instant.');
    } finally {
      setBusyKey(null);
    }
  };

  const confirmPurge = (item) => {
    ui.openConfirm({
      title: `Supprimer définitivement ${item.type === 'subject' ? 'la matière' : item.type === 'chapter' ? 'le chapitre' : 'la ressource'}`,
      message: `Effacer définitivement « ${item.title} » ?`,
      details:
        item.type === 'resource'
          ? 'Le contenu, ses extraits indexés, ses questions et son fichier importé seront effacés. Action irréversible.'
          : 'Tout son contenu (chapitres, ressources, exercices, séries de quiz, révisions et fichiers importés) sera effacé. Action irréversible.',
      confirmLabel: 'Supprimer définitivement',
      danger: true,
      onConfirm: async () => {
        setBusyKey(itemKey(item));
        try {
          await api.purgeTrashItem(item.type, item.id);
          await Promise.all([load({ silent: true }), syncLibrary()]);
          toast.success(
            'Élément supprimé définitivement',
            `« ${item.title} » a été effacé${item.type === 'resource' ? 'e' : ''} de la corbeille.`,
          );
        } finally {
          setBusyKey(null);
        }
      },
    });
  };

  const confirmEmpty = () => {
    ui.openConfirm({
      title: 'Vider la corbeille',
      message: `Supprimer définitivement ${pluralize(items.length, 'élément')} de la corbeille ?`,
      details:
        'Tout leur contenu (chapitres, ressources, exercices, séries de quiz, révisions et fichiers importés) sera effacé. Action irréversible.',
      confirmLabel: 'Vider la corbeille',
      danger: true,
      onConfirm: async () => {
        setBusyKey('all');
        try {
          await api.emptyTrash();
          await Promise.all([load({ silent: true }), syncLibrary()]);
          toast.success('Corbeille vidée', 'Tous les éléments de la corbeille ont été supprimés définitivement.');
        } finally {
          setBusyKey(null);
        }
      },
    });
  };

  const items = state.items;
  const grouped = useMemo(
    () =>
      GROUPS.map((group) => ({
        ...group,
        items: items.filter((item) => item.type === group.type),
      })),
    [items],
  );

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="section-title">Corbeille</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Les matières, chapitres et ressources supprimés restent {state.retentionDays} jours ici avant d’être
          effacés définitivement. Restaurez un élément pour le retrouver dans la bibliothèque.
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          className="btn btn-sm"
          onClick={handleRefresh}
          disabled={refreshing || Boolean(busyKey) || state.status === 'loading'}
          title="Actualiser la corbeille"
        >
          <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
          Actualiser
        </button>
        {items.length > 0 ? (
          <button
            type="button"
            className="btn btn-sm text-danger"
            onClick={confirmEmpty}
            disabled={Boolean(busyKey)}
          >
            {busyKey === 'all' ? (
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            ) : (
              <Trash2 size={16} aria-hidden="true" />
            )}
            Vider la corbeille
          </button>
        ) : null}
      </div>
    </div>
  );

  if (state.status === 'loading') {
    return (
      <section aria-label="Corbeille">
        {header}
        <LoadingState label="Chargement de la corbeille…" compact />
      </section>
    );
  }

  if (state.status === 'error') {
    return (
      <section aria-label="Corbeille">
        {header}
        <div className="mt-5">
          {state.error?.code === 'NETWORK_ERROR' ? (
            <ConnectionErrorState
              message={state.error.message}
              onRetry={() => {
                load().catch(() => {});
              }}
            />
          ) : (
            <ErrorState
              title="Corbeille indisponible"
              message={state.error?.message}
              onRetry={() => {
                load().catch(() => {});
              }}
            />
          )}
        </div>
      </section>
    );
  }

  if (items.length === 0) {
    return (
      <section aria-label="Corbeille">
        {header}
        <div className="mt-5">
          <EmptyState
            icon={Trash2}
            title="La corbeille est vide"
            description="Les matières, chapitres et ressources déplacés à la corbeille apparaîtront ici pendant 30 jours."
          />
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Corbeille">
      {header}

      <div className="mt-6 space-y-7">
        {grouped.map((group) => {
          if (group.items.length === 0) return null;
          const GroupIcon = group.icon;
          return (
            <div key={group.type}>
              <h3 className="mb-2 flex items-center gap-2 text-sm font-medium text-muted">
                <GroupIcon size={16} className="shrink-0 text-dim" aria-hidden="true" />
                {group.label}
                <span className="text-dim tabular-nums">· {group.items.length}</span>
              </h3>
              <ul className="divide-y divide-line border-y border-line">
                {group.items.map((item) => {
                  const key = itemKey(item);
                  const busy = busyKey === key;
                  const path = parentPath(item);
                  const locked = Boolean(busyKey);
                  return (
                    <li key={key} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 sm:flex-nowrap">
                      <div className="min-w-0 flex-1 basis-56">
                        <p className="text-sm leading-snug font-medium break-words text-fg">{item.title}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-dim">
                          <span>{countsLabel(item)}</span>
                          {path ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="min-w-0 break-words">{path}</span>
                            </>
                          ) : null}
                        </p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-dim">
                          <span>Supprimé le {formatDate(item.deletedAt)}</span>
                          {item.parentInTrash ? (
                            <span
                              className="chip chip-warn"
                              title={
                                item.type === 'chapter'
                                  ? 'La matière parente est aussi dans la corbeille : restaurez-la d’abord.'
                                  : 'Le parent est aussi dans la corbeille : restaurez-le d’abord.'
                              }
                            >
                              Parent dans la corbeille
                            </span>
                          ) : null}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleRestore(item)}
                          disabled={locked}
                          aria-label={`Restaurer ${item.title}`}
                          title="Restaurer dans la bibliothèque"
                        >
                          {busy ? (
                            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                          ) : (
                            <RotateCcw size={16} aria-hidden="true" />
                          )}
                          Restaurer
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm text-danger"
                          onClick={() => confirmPurge(item)}
                          disabled={locked}
                          aria-label={`Supprimer définitivement ${item.title}`}
                          title="Supprimer définitivement"
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}

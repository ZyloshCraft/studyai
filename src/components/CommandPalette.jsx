import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookOpen,
  CornerDownLeft,
  FilePlus2,
  Folder,
  FolderPlus,
  LayoutDashboard,
  Moon,
  Search,
  Settings,
  Sun,
  Upload,
} from 'lucide-react';
import { useRouter } from '../lib/router.jsx';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { findChapter, findResource } from '../lib/library.js';
import { normalizeSearch } from '../lib/format.js';
import { resourceTypeIcon } from './ResourceTypeBadge.jsx';
import { resourceTypeMeta } from '../lib/constants.js';

/**
 * Palette de commandes (Ctrl/Cmd+K) : actions rapides et navigation dans
 * l'arborescence. Navigation clavier complète (flèches, Entrée, Échap).
 */
export function CommandPalette() {
  const { route, navigate } = useRouter();
  const { subjects } = useLibrary();
  const { isDark, toggleTheme } = useTheme();
  const ui = useUi();
  const { paletteOpen, closePalette, togglePalette } = ui;

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const itemRefs = useRef(new Map());

  useEffect(() => {
    const handler = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'k') return;
      if (!paletteOpen && (ui.modal || ui.confirm)) return;
      event.preventDefault();
      togglePalette();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [paletteOpen, togglePalette, ui.modal, ui.confirm]);

  useEffect(() => {
    if (!paletteOpen) return undefined;
    setQuery('');
    setActiveIndex(0);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [paletteOpen]);

  const items = useMemo(() => {
    let subjectId = null;
    let chapterId = null;
    if (route.name === 'subject') {
      subjectId = route.id;
    } else if (route.name === 'chapter') {
      chapterId = route.id;
      subjectId = findChapter(subjects, route.id)?.subject.id ?? null;
    } else if (route.name === 'resource') {
      const found = findResource(subjects, route.id);
      subjectId = found?.subject.id ?? null;
      chapterId = found?.chapter.id ?? null;
    }

    const list = [
      {
        id: 'action-subject',
        group: 'Actions',
        label: 'Nouvelle matière',
        hint: 'Ajouter une matière à la bibliothèque',
        keywords: 'creer ajouter matiere',
        icon: FolderPlus,
        run: () => ui.openSubjectModal(),
      },
      {
        id: 'action-chapter',
        group: 'Actions',
        label: 'Nouveau chapitre',
        hint: subjectId ? 'Dans la matière affichée' : 'Choisir la matière de destination',
        keywords: 'creer ajouter chapitre',
        icon: FilePlus2,
        run: () => ui.openChapterModal({ subjectId }),
      },
      {
        id: 'action-import',
        group: 'Actions',
        label: 'Importer une ressource',
        hint: 'Fichier PDF, Markdown, image, TXT ou texte collé',
        keywords: 'ajouter fichier pdf texte coller image ressource',
        icon: Upload,
        run: () => ui.openImportModal({ chapterId }),
      },
      {
        id: 'action-theme',
        group: 'Actions',
        label: isDark ? 'Passer en thème clair' : 'Passer en thème sombre',
        hint: 'Basculer l’affichage clair / sombre',
        keywords: 'theme sombre clair mode nuit apparence',
        icon: isDark ? Sun : Moon,
        run: () => toggleTheme(),
      },
      {
        id: 'action-dashboard',
        group: 'Navigation',
        label: 'Tableau de bord',
        hint: 'Vue d’ensemble de la bibliothèque',
        keywords: 'accueil maison dashboard',
        icon: LayoutDashboard,
        run: () => navigate('/'),
      },
      {
        id: 'action-settings',
        group: 'Navigation',
        label: 'Paramètres IA',
        hint: 'Providers, ordre de bascule, modèles, température',
        keywords: 'reglages configuration ia provider openrouter mistral github ollama',
        icon: Settings,
        run: () => navigate('/settings'),
      },
    ];

    for (const subject of subjects) {
      list.push({
        id: `subject-${subject.id}`,
        group: 'Navigation',
        label: subject.name,
        hint: `Matière · ${subject.chapters.length} chapitre${subject.chapters.length > 1 ? 's' : ''}`,
        keywords: 'matiere',
        icon: Folder,
        run: () => navigate(`/subjects/${subject.id}`),
      });
      for (const chapter of subject.chapters ?? []) {
        list.push({
          id: `chapter-${chapter.id}`,
          group: 'Navigation',
          label: chapter.title,
          hint: `Chapitre · ${subject.name}`,
          keywords: 'chapitre',
          icon: BookOpen,
          run: () => navigate(`/chapters/${chapter.id}`),
        });
        for (const resource of chapter.resources ?? []) {
          list.push({
            id: `resource-${resource.id}`,
            group: 'Navigation',
            label: resource.title,
            hint: `Ressource · ${subject.name} · ${chapter.title}`,
            keywords: `ressource ${resourceTypeMeta(resource.type).label}`,
            icon: resourceTypeIcon(resource.type),
            run: () => navigate(`/resources/${resource.id}`),
          });
        }
      }
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subjects, route, navigate, ui.openSubjectModal, ui.openChapterModal, ui.openImportModal, isDark, toggleTheme]);

  const results = useMemo(() => {
    const tokens = normalizeSearch(query).split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return items.slice(0, 80);
    const matches = items.filter((item) => {
      const haystack = normalizeSearch(`${item.label} ${item.hint ?? ''} ${item.keywords ?? ''}`);
      return tokens.every((token) => haystack.includes(token));
    });
    return matches.slice(0, 80);
  }, [items, query]);

  const safeIndex = results.length === 0 ? -1 : Math.min(activeIndex, results.length - 1);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!paletteOpen || safeIndex < 0) return;
    const item = results[safeIndex];
    if (!item) return;
    itemRefs.current.get(item.id)?.scrollIntoView({ block: 'nearest' });
  }, [paletteOpen, safeIndex, results]);

  if (!paletteOpen) return null;

  const groups = [];
  results.forEach((item, index) => {
    const last = groups[groups.length - 1];
    if (last && last.name === item.group) last.entries.push({ item, index });
    else groups.push({ name: item.group, entries: [{ item, index }] });
  });

  const runItem = (item) => {
    if (!item) return;
    closePalette();
    item.run();
  };

  const handleKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (results.length === 0) return;
      setActiveIndex((safeIndex + 1) % results.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (results.length === 0) return;
      setActiveIndex((safeIndex - 1 + results.length) % results.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      runItem(results[safeIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closePalette();
    }
  };

  return createPortal(
    <div
      className="anim-fade fixed inset-0 z-[70] flex items-start justify-center bg-slate-900/40 px-3 pt-[10vh] backdrop-blur-[2px] sm:px-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closePalette();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Palette de commandes"
        onKeyDown={handleKeyDown}
        className="anim-rise flex max-h-[min(34rem,80vh)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-line-strong bg-panel shadow-2xl shadow-slate-900/20"
      >
        <div className="flex shrink-0 items-center gap-3 border-b border-line px-4">
          <Search size={16} className="shrink-0 text-accent" aria-hidden="true" />
          <input
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-autocomplete="list"
            aria-activedescendant={safeIndex >= 0 ? `palette-opt-${safeIndex}` : undefined}
            aria-label="Rechercher un élément ou une action"
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Rechercher une matière, un chapitre, une ressource, une action…"
            className="h-12 min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-dim"
            spellCheck="false"
            autoComplete="off"
          />
          <kbd className="hidden shrink-0 border border-line bg-surface px-1.5 py-0.5 font-mono text-[9px] text-dim sm:inline">
            Échap
          </kbd>
        </div>

        <div id="palette-results" role="listbox" aria-label="Résultats" className="min-h-0 flex-1 overflow-y-auto p-2">
          {results.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-10 text-center">
              <p className="text-sm text-muted">Aucun résultat pour « {query.trim()} ».</p>
              <p className="font-mono text-[10px] tracking-[0.08em] text-dim uppercase">
                Essayez un titre, une matière ou « importer »
              </p>
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.name} className="mb-1 last:mb-0">
                <p className="px-3 pt-2 pb-1 font-mono text-[9.5px] font-semibold tracking-[0.16em] text-dim uppercase">
                  {group.name}
                </p>
                {group.entries.map(({ item, index }) => {
                  const Icon = item.icon;
                  const active = index === safeIndex;
                  return (
                    <button
                      key={item.id}
                      id={`palette-opt-${index}`}
                      type="button"
                      role="option"
                      aria-selected={active}
                      ref={(node) => {
                        if (node) itemRefs.current.set(item.id, node);
                        else itemRefs.current.delete(item.id);
                      }}
                      onMouseMove={() => {
                        if (activeIndex !== index) setActiveIndex(index);
                      }}
                      onClick={() => runItem(item)}
                      className={`flex w-full items-center gap-3 border-l-2 px-3 py-2 text-left transition-colors ${
                        active
                          ? 'border-accent bg-accent/[0.1]'
                          : 'border-transparent hover:bg-surface/70'
                      }`}
                    >
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center border ${
                          active
                            ? 'border-accent/50 bg-accent/10 text-accent'
                            : 'border-line bg-surface text-muted'
                        }`}
                      >
                        <Icon size={14} aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-fg">{item.label}</span>
                        {item.hint ? (
                          <span className="block truncate font-mono text-[10px] text-dim">{item.hint}</span>
                        ) : null}
                      </span>
                      {active ? (
                        <CornerDownLeft size={13} className="shrink-0 text-accent" aria-hidden="true" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <footer className="flex shrink-0 items-center gap-4 border-t border-line bg-canvas/50 px-4 py-2 font-mono text-[10px] text-dim">
          <span>↑↓ Naviguer</span>
          <span>↵ Ouvrir</span>
          <span className="hidden sm:inline">Échap Fermer</span>
          <span className="ml-auto">
            {results.length} résultat{results.length > 1 ? 's' : ''}
          </span>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Code2,
  Columns2,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Info,
  List,
  Loader2,
  Pencil,
  Pilcrow,
  RefreshCw,
  ScanText,
  Search,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { Link, useRouter } from '../lib/router.jsx';
import { api } from '../lib/api.js';
import { hasReadyVisionProvider } from '../lib/ai.js';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useReading } from '../context/ReadingContext.jsx';
import { useSettings } from '../context/SettingsContext.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useLibraryActions } from '../hooks/useLibraryActions.js';
import { useIsDesktop } from '../hooks/useMediaQuery.js';
import { PageContainer } from '../components/Page.jsx';
import { ActionMenu } from '../components/ActionMenu.jsx';
import { BackButton, PushedBar } from '../components/PageHeader.jsx';
import { Modal } from '../components/Modal.jsx';
import {
  ConnectionErrorState,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../components/States.jsx';
import { MarkdownView } from '../components/MarkdownView.jsx';
import { findResource } from '../lib/library.js';
import { resourceTypeMeta, sourceKindLabel } from '../lib/constants.js';
import { formatBytes, formatDateTime, formatNumber, pluralize } from '../lib/format.js';
import { recordRecent } from '../lib/recents.js';

function MetaItem({ label, children, danger = false }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-dim">{label}</dt>
      <dd className={`mt-0.5 text-xs leading-relaxed break-words ${danger ? 'text-danger' : 'text-fg'}`}>
        {children}
      </dd>
    </div>
  );
}

function describeFormatStatus(resource) {
  if (resource.formatStatus === 'pending') {
    return `En cours${resource.formatProgress > 0 ? ` (${resource.formatProgress} %)` : ''}…`;
  }
  if (resource.formatStatus === 'ready') {
    const by = resource.formatProvider
      ? ` par ${resource.formatProvider}${resource.formatModel ? ` (${resource.formatModel})` : ''}`
      : '';
    return `Terminée${by}`;
  }
  if (resource.formatStatus === 'error') {
    return `Échec${resource.formatError ? ` — ${resource.formatError}` : ''}`;
  }
  return 'Non lancée';
}

function describeTranscriptionStatus(resource) {
  if (resource.transcriptionStatus === 'pending') {
    return 'En cours…';
  }
  if (resource.transcriptionStatus === 'ready') {
    const by = resource.transcriptionProvider
      ? ` par ${resource.transcriptionProvider}${resource.transcriptionModel ? ` (${resource.transcriptionModel})` : ''}`
      : '';
    const when = resource.transcribedAt ? ` le ${formatDateTime(resource.transcribedAt)}` : '';
    return `Terminée${by}${when}`;
  }
  if (resource.transcriptionStatus === 'error') {
    return `Échec${resource.transcriptionError ? ` — ${resource.transcriptionError}` : ''}`;
  }
  return 'Non lancée';
}

function ResourceDetailsContent({ resource, isImage }) {
  const extractionLabel = !resource.hasFile
    ? 'Texte collé (aucune extraction)'
    : resource.extractionStatus === 'ready'
      ? isImage
        ? 'Non applicable (image)'
        : 'Texte extrait avec succès'
      : 'Échec de l’extraction';

  return (
    <>
      <dl className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2">
        <MetaItem label="Origine">{sourceKindLabel(resource.sourceKind)}</MetaItem>
        <MetaItem label="Type">{resourceTypeMeta(resource.type).label}</MetaItem>
        <MetaItem label="Fichier d’origine">
          {resource.hasFile
            ? `${resource.originalFilename || 'Fichier'} · ${resource.mimeType || 'type inconnu'} · ${formatBytes(resource.fileSize)}`
            : 'Aucun fichier (texte collé)'}
        </MetaItem>
        <MetaItem label="Texte">{formatNumber(resource.charCount)} caractères</MetaItem>
        <MetaItem label="Extraction" danger={resource.extractionStatus === 'error'}>
          {extractionLabel}
          {resource.extractionError ? ` — ${resource.extractionError}` : ''}
        </MetaItem>
        {isImage ? (
          <MetaItem label="Transcription IA" danger={resource.transcriptionStatus === 'error'}>
            {describeTranscriptionStatus(resource)}
          </MetaItem>
        ) : (
          <MetaItem label="Mise en forme IA" danger={resource.formatStatus === 'error'}>
            {describeFormatStatus(resource)}
          </MetaItem>
        )}
        <MetaItem label="Extraits indexés">{pluralize(resource.chunkCount, 'extrait')}</MetaItem>
        <MetaItem label="Créée le">{formatDateTime(resource.createdAt)}</MetaItem>
        <MetaItem label="Modifiée le">{formatDateTime(resource.updatedAt)}</MetaItem>
        <MetaItem label="Identifiant">
          <span className="font-mono">#{resource.id}</span>
        </MetaItem>
      </dl>
      {resource.hasFile ? (
        <a
          href={resource.fileUrl}
          target="_blank"
          rel="noreferrer"
          className="btn btn-sm mt-4"
        >
          <ExternalLink size={16} aria-hidden="true" />
          Ouvrir le fichier d’origine
        </a>
      ) : null}
    </>
  );
}

const SAVE_PROGRESS_DELAY = 700;
const SEARCH_DEBOUNCE_DELAY = 250;

/** Ratio de lecture (0..1) d'un conteneur défilant, ou `null` s'il ne défile pas. */
function computeScrollRatio(scroller) {
  const max = scroller.scrollHeight - scroller.clientHeight;
  if (!(max > 1)) return null;
  return Math.min(1, Math.max(0, scroller.scrollTop / max));
}

export function ResourcePage() {
  const { route, navigate, search } = useRouter();
  const resourceId = route.id;
  // Passage ciblé depuis une erreur d'entraînement : `/resources/:id?passage=<sectionId>&extrait=<mot-clé>`.
  const passage = useMemo(() => {
    const params = new URLSearchParams(search || '');
    const sectionId = (params.get('passage') || '').trim();
    const highlight = (params.get('extrait') || '').trim();
    if (!sectionId && !highlight) return null;
    return { sectionId, highlight };
  }, [search]);
  const { subjects, version, refresh: refreshLibrary, setResourceProgress } = useLibrary();
  const { ai } = useSettings();
  const { reading } = useReading();
  const { reduceMotion } = useTheme();
  const visionReady = hasReadyVisionProvider(ai);
  const ui = useUi();
  const toast = useToast();
  const actions = useLibraryActions();
  const isDesktop = useIsDesktop();

  // Mode d’ouverture préféré (Réglages › Lecture) ; le côte à côte est réservé au desktop.
  const preferredMode = reading.mode === 'split' && !isDesktop ? 'rendered' : reading.mode;
  const [data, setData] = useState({ id: null, resource: null, status: 'loading', error: null });
  const [reloadTick, setReloadTick] = useState(0);
  const [mode, setMode] = useState(preferredMode);
  const [copied, setCopied] = useState(false);
  const [formatBusy, setFormatBusy] = useState(false);
  const [transcribeBusy, setTranscribeBusy] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const copyTimer = useRef(null);

  useEffect(() => {
    let cancelled = false;
    setData((previous) =>
      previous.id === resourceId && previous.resource
        ? { ...previous, error: null }
        : { id: resourceId, resource: null, status: 'loading', error: null },
    );
    api
      .getResource(resourceId)
      .then((resource) => {
        if (cancelled) return;
        setData({ id: resourceId, resource, status: 'ready', error: null });
      })
      .catch((error) => {
        if (cancelled) return;
        setData((previous) =>
          previous.id === resourceId && previous.resource
            ? { ...previous, error }
            : { id: resourceId, resource: null, status: 'error', error },
        );
      });
    return () => {
      cancelled = true;
    };
  }, [resourceId, version, reloadTick]);

  // Mise en forme ou transcription IA en arrière-plan : on interroge la ressource jusqu'à la fin du traitement.
  const formatStatus = data.id === resourceId ? data.resource?.formatStatus : null;
  const transcriptionStatus = data.id === resourceId ? data.resource?.transcriptionStatus : null;
  useEffect(() => {
    if (formatStatus !== 'pending' && transcriptionStatus !== 'pending') return undefined;
    let cancelled = false;
    let timer = null;
    let failures = 0;
    const tick = async () => {
      try {
        const updated = await api.getResource(resourceId);
        if (cancelled) return;
        failures = 0;
        setData({ id: resourceId, resource: updated, status: 'ready', error: null });
        if (updated.formatStatus === 'pending' || updated.transcriptionStatus === 'pending') {
          timer = setTimeout(tick, 1500);
        } else {
          // La bibliothèque (nombre de caractères/extraits) reflète le résultat une fois le traitement fini.
          refreshLibrary({ silent: true }).catch(() => {});
        }
      } catch {
        if (cancelled) return;
        failures += 1;
        if (failures < 5) timer = setTimeout(tick, 2500);
      }
    };
    timer = setTimeout(tick, 1200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [resourceId, formatStatus, transcriptionStatus, refreshLibrary]);

  useEffect(
    () => () => {
      clearTimeout(copyTimer.current);
    },
    [],
  );

  // À chaque ressource, on repart du mode d’ouverture préféré dans les réglages.
  useEffect(() => {
    setMode(preferredMode);
    setDetailsOpen(false);
  }, [resourceId, preferredMode]);

  const current =
    data.id === resourceId
      ? data
      : { id: resourceId, resource: null, status: 'loading', error: null };
  const resource = current.resource;
  const context = findResource(subjects, resourceId);

  // Mémorise la ressource dans les récents (localStorage) dès qu'elle est chargée.
  const loadedId = resource?.id ?? null;
  const loadedTitle = resource?.title ?? '';
  const loadedChapterId = resource?.chapterId ?? context?.chapter?.id ?? null;
  const contextChapterTitle = context?.chapter?.title ?? '';
  const contextSubjectName = context?.subject?.name ?? '';
  useEffect(() => {
    if (!loadedId || !loadedTitle) return;
    recordRecent({
      resourceId: loadedId,
      chapterId: loadedChapterId,
      title: loadedTitle,
      chapterTitle: contextChapterTitle,
      subjectName: contextSubjectName,
    });
  }, [loadedId, loadedTitle, loadedChapterId, contextChapterTitle, contextSubjectName]);

  // ── Contenu et mode effectif (dérivés avant les retours anticipés,
  //    car les hooks de progression et de recherche en dépendent) ──
  const rawContent = resource?.content ?? '';
  const rawHasContent = rawContent.trim().length > 0;
  const formattedContent = resource?.formattedContent ?? '';
  const hasFormatted = formattedContent.trim().length > 0;
  const content = hasFormatted ? formattedContent : rawContent;
  const hasContent = content.trim().length > 0;
  const effectiveMode = mode === 'split' && !isDesktop ? 'rendered' : mode;
  const showRendered = effectiveMode !== 'source';
  const trackProgress = hasContent && showRendered;

  // ── Progression de lecture ──────────────────────────────────────
  const [progressState, setProgressState] = useState({ progress: 0, completed: false, ready: false });
  const progressRef = useRef({ progress: 0, completed: false, loaded: false, resourceId: null });
  const dirtyProgressRef = useRef(false);
  const saveTimerRef = useRef(null);
  const ignoreScrollRef = useRef(false);
  const restoredForRef = useRef(null);
  const scrollRafRef = useRef(0);
  const scrollRef = useRef(null);
  const contentRef = useRef(null);
  const canTrackRef = useRef(false);
  canTrackRef.current = trackProgress;

  // Charge la progression enregistrée une seule fois par ressource.
  useEffect(() => {
    let cancelled = false;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    progressRef.current = { progress: 0, completed: false, loaded: false, resourceId };
    dirtyProgressRef.current = false;
    ignoreScrollRef.current = false;
    restoredForRef.current = null;
    setProgressState({ progress: 0, completed: false, ready: false });
    api
      .getResourceProgress(resourceId)
      .then((data) => {
        if (cancelled) return;
        const raw = Number(data?.progress);
        const progress = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
        const completed = Boolean(data?.completed) || progress >= 0.95;
        progressRef.current = { progress, completed, loaded: true, resourceId };
        setProgressState({ progress, completed, ready: true });
        setResourceProgress(resourceId, { progress, completed });
      })
      .catch(() => {
        if (cancelled) return;
        // Première lecture ou hors ligne sans copie : on démarre à zéro sans bloquer le lecteur.
        progressRef.current = { progress: 0, completed: false, loaded: true, resourceId };
        setProgressState({ progress: 0, completed: false, ready: true });
      });
    return () => {
      cancelled = true;
    };
  }, [resourceId, setResourceProgress]);

  const flushProgress = useCallback(
    ({ keepalive = false } = {}) => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const snapshot = progressRef.current;
      if (!dirtyProgressRef.current || !snapshot.loaded || !canTrackRef.current) return;
      if (snapshot.resourceId === null || snapshot.resourceId === undefined) return;
      dirtyProgressRef.current = false;
      const payload = {
        progress: Math.round(Math.min(1, Math.max(0, snapshot.progress)) * 10000) / 10000,
        completed: Boolean(snapshot.completed),
      };
      api
        .saveResourceProgress(snapshot.resourceId, payload, { keepalive })
        .then(() => {
          if (progressRef.current.resourceId === snapshot.resourceId) {
            setResourceProgress(snapshot.resourceId, payload);
          }
        })
        .catch(() => {
          // Hors ligne ou serveur momentanément indisponible : la progression reste en mémoire
          // et sera retentée au prochain défilement, à la fermeture ou au retour du réseau.
          if (progressRef.current.resourceId === snapshot.resourceId) dirtyProgressRef.current = true;
        });
    },
    [setResourceProgress],
  );

  // Vidage immédiat (keepalive) quand la page est masquée, quittée ou démontée.
  useEffect(() => {
    const flush = () => flushProgress({ keepalive: true });
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      flushProgress({ keepalive: true });
    };
  }, [flushProgress]);

  // ── Sommaire et recherche intra-cours ───────────────────────────
  const [panel, setPanel] = useState(null);
  const [toc, setToc] = useState([]);
  const [activeHeadingId, setActiveHeadingId] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [currentMatch, setCurrentMatch] = useState(0);
  const searchInputRef = useRef(null);
  const passageRef = useRef(null);
  passageRef.current = passage;
  const passageAppliedRef = useRef(null);
  const highlightQuery = panel === 'search' ? searchQuery : (passage?.highlight ?? '');

  // Un passage ciblé s'affiche toujours dans la vue Cours (jamais en Source brute).
  useEffect(() => {
    if (!passage) return;
    setMode((current) => (current === 'source' ? 'rendered' : current));
  }, [passage]);

  // Recherche débouncée (~250 ms) pour ne pas retraiter le Markdown à chaque frappe.
  useEffect(() => {
    if (panel !== 'search') return undefined;
    const timer = setTimeout(() => setSearchQuery(searchInput.trim()), SEARCH_DEBOUNCE_DELAY);
    return () => clearTimeout(timer);
  }, [panel, searchInput]);

  useEffect(() => {
    if (panel === 'search') {
      const focusTimer = setTimeout(() => searchInputRef.current?.focus(), 0);
      return () => clearTimeout(focusTimer);
    }
    return undefined;
  }, [panel]);

  // Échap referme le panneau actif (sommaire ou recherche).
  useEffect(() => {
    if (!panel) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setPanel(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [panel]);

  // Le sommaire et la recherche n'ont de sens qu'avec le rendu affiché.
  useEffect(() => {
    if (!showRendered) setPanel(null);
  }, [showRendered]);

  // Sommaire : titres h2/h3 porteurs d'un identifiant généré par MarkdownView.
  useEffect(() => {
    if (!showRendered || !hasContent) {
      setToc([]);
      setActiveHeadingId('');
      return undefined;
    }
    let cancelled = false;
    const collect = () => {
      if (cancelled) return;
      const root = contentRef.current;
      if (!root) return;
      const headings = Array.from(root.querySelectorAll('h2[id], h3[id]'))
        .map((node) => ({
          id: node.id,
          text: (node.textContent || '').trim(),
          level: node.tagName === 'H2' ? 2 : 3,
        }))
        .filter((entry) => entry.id && entry.text);
      setToc(headings);
      setActiveHeadingId((current) =>
        headings.some((entry) => entry.id === current) ? current : headings[0]?.id ?? '',
      );
    };
    collect();
    const raf = requestAnimationFrame(collect);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [resourceId, content, showRendered, hasContent]);

  // Restaure la position de lecture une fois le rendu prêt (cible ±2 px, délai de grâce 450 ms).
  useEffect(() => {
    if (!progressState.ready || !showRendered || !hasContent) return undefined;
    // Un passage ciblé pilote lui-même le défilement : la position mémorisée ne doit pas l'écraser.
    if (passage) {
      restoredForRef.current = resourceId;
      return undefined;
    }
    if (restoredForRef.current === resourceId) return undefined;
    const scroller = scrollRef.current;
    if (!scroller) return undefined;
    restoredForRef.current = resourceId;
    const saved = progressRef.current.progress;
    const max = scroller.scrollHeight - scroller.clientHeight;
    if (!(max > 1) || !(saved > 0.001) || progressRef.current.completed) return undefined;
    const target = Math.min(max, Math.max(0, Math.round(saved * max)));
    if (Math.abs(scroller.scrollTop - target) <= 2) return undefined;

    ignoreScrollRef.current = true;
    let released = false;
    let timeoutId = 0;
    const release = () => {
      if (released) return;
      released = true;
      clearTimeout(timeoutId);
      scroller.removeEventListener('scroll', checkTarget);
      ignoreScrollRef.current = false;
    };
    const checkTarget = () => {
      if (Math.abs(scroller.scrollTop - target) <= 2) release();
    };
    scroller.addEventListener('scroll', checkTarget, { passive: true });
    timeoutId = setTimeout(release, 450);
    scroller.scrollTop = target;
    if (Math.abs(scroller.scrollTop - target) <= 2) release();
    return () => {
      clearTimeout(timeoutId);
      scroller.removeEventListener('scroll', checkTarget);
      if (!released) {
        released = true;
        ignoreScrollRef.current = false;
      }
    };
  }, [progressState.ready, showRendered, hasContent, resourceId, content, passage]);

  // Défilement du rendu : progression (enregistrement différé 700 ms) et titre courant du sommaire.
  const handleReaderScroll = useCallback(() => {
    if (scrollRafRef.current) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      const scroller = scrollRef.current;
      if (!scroller) return;

      const root = contentRef.current;
      if (root) {
        const headings = root.querySelectorAll('h2[id], h3[id]');
        if (headings.length > 0) {
          const threshold = scroller.getBoundingClientRect().top + 96;
          let nextActive = headings[0].id;
          for (const heading of headings) {
            if (heading.getBoundingClientRect().top <= threshold) nextActive = heading.id;
            else break;
          }
          setActiveHeadingId((current) => (current === nextActive ? current : nextActive));
        }
      }

      if (ignoreScrollRef.current || !canTrackRef.current) return;
      const ratio = computeScrollRatio(scroller);
      if (ratio === null) return;
      const currentProgress = progressRef.current;
      if (!currentProgress.loaded) return;
      const nextProgress = Math.max(currentProgress.progress, ratio);
      const nextCompleted = currentProgress.completed || nextProgress >= 0.95;
      if (
        nextProgress - currentProgress.progress <= 0.0005 &&
        nextCompleted === currentProgress.completed
      ) {
        return;
      }
      progressRef.current = {
        ...currentProgress,
        progress: nextProgress,
        completed: nextCompleted,
      };
      setProgressState((previous) =>
        previous.progress === nextProgress && previous.completed === nextCompleted
          ? previous
          : { ...previous, progress: nextProgress, completed: nextCompleted, ready: true },
      );
      dirtyProgressRef.current = true;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        flushProgress({ keepalive: false });
      }, SAVE_PROGRESS_DELAY);
    });
  }, [flushProgress]);

  useEffect(
    () => () => {
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = 0;
    },
    [],
  );

  const handleMatchCount = useCallback((count) => {
    const safe = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
    setMatchCount(safe);
    if (safe <= 0) {
      setCurrentMatch(0);
      return;
    }
    const active = passageRef.current;
    if (!active) {
      setCurrentMatch(1);
      return;
    }
    // Passage ciblé : on privilégie l'occurrence située après le titre de la section.
    const root = contentRef.current;
    const heading = active.sectionId ? document.getElementById(active.sectionId) : null;
    if (root && heading && root.contains(heading)) {
      const marks = root.querySelectorAll('mark.reader-match');
      for (let index = 0; index < marks.length; index += 1) {
        if (heading.compareDocumentPosition(marks[index]) & Node.DOCUMENT_POSITION_FOLLOWING) {
          setCurrentMatch(index + 1);
          return;
        }
      }
    }
    setCurrentMatch(0);
  }, []);

  // Met en évidence l'occurrence courante et la centre dans la zone de lecture.
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const marks = root.querySelectorAll('mark.reader-match');
    marks.forEach((mark, index) => {
      mark.classList.toggle('is-current', index === currentMatch - 1);
    });
    if (currentMatch < 1 || currentMatch > marks.length) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const active = marks[currentMatch - 1];
    const markRect = active.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    const delta = markRect.top - scrollerRect.top - (scroller.clientHeight - markRect.height) / 2;
    scroller.scrollTo({
      top: Math.max(0, scroller.scrollTop + delta),
      behavior: reduceMotion ? 'auto' : 'smooth',
    });
  }, [currentMatch, matchCount, highlightQuery, content, effectiveMode, reduceMotion]);

  // Passage ciblé : positionne sur la première occurrence après le titre visé,
  // sinon sur le titre lui-même, sinon en haut du cours.
  useEffect(() => {
    if (!passage || !showRendered || !hasContent) return;
    const root = contentRef.current;
    const scroller = scrollRef.current;
    if (!root || !scroller) return;
    const key = `${resourceId}|${passage.sectionId}|${passage.highlight}|${effectiveMode}|${content.length}`;
    const applied = passageAppliedRef.current;
    if (applied && applied.key === key && applied.content === content) return;

    const heading = passage.sectionId ? document.getElementById(passage.sectionId) : null;
    const validHeading = heading && root.contains(heading) ? heading : null;
    passageAppliedRef.current = { key, content };
    if (validHeading) {
      const marks = root.querySelectorAll('mark.reader-match');
      for (let index = 0; index < marks.length; index += 1) {
        if (validHeading.compareDocumentPosition(marks[index]) & Node.DOCUMENT_POSITION_FOLLOWING) {
          // L'occurrence courante est déjà choisie par `handleMatchCount` : l'effet de centrage s'en charge.
          return;
        }
      }
    }
    const scrollerRect = scroller.getBoundingClientRect();
    const top = validHeading
      ? Math.max(0, scroller.scrollTop + validHeading.getBoundingClientRect().top - scrollerRect.top - 12)
      : 0;
    scroller.scrollTo({ top, behavior: reduceMotion ? 'auto' : 'smooth' });
    if (validHeading) setActiveHeadingId(validHeading.id);
  }, [passage, showRendered, hasContent, content, resourceId, effectiveMode, reduceMotion]);

  const goNextMatch = useCallback(() => {
    setCurrentMatch((current) => {
      if (matchCount <= 0) return 0;
      return current >= matchCount ? 1 : Math.max(0, current) + 1;
    });
  }, [matchCount]);

  const goPrevMatch = useCallback(() => {
    setCurrentMatch((current) => {
      if (matchCount <= 0) return 0;
      return current <= 1 ? matchCount : current - 1;
    });
  }, [matchCount]);

  const jumpToHeading = useCallback(
    (id) => {
      const scroller = scrollRef.current;
      const root = contentRef.current;
      if (!scroller || !root) return;
      const target = document.getElementById(id);
      if (!target || !root.contains(target)) return;
      const delta = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      scroller.scrollTo({
        top: Math.max(0, scroller.scrollTop + delta - 12),
        behavior: reduceMotion ? 'auto' : 'smooth',
      });
      setActiveHeadingId(id);
      if (!isDesktop) setPanel(null);
    },
    [reduceMotion, isDesktop],
  );

  if (!resource && current.status === 'error') {
    const error = current.error;
    if (error?.code === 'NOT_FOUND' || error?.status === 404) {
      return (
        <PageContainer variant="pushed" innerClassName="max-w-3xl">
          <PushedBar fallback="/" title="Ressource" />
          <EmptyState
            icon={FileText}
            kicker="Ressource introuvable"
            title="Cette ressource n’existe pas ou a été supprimée"
            description="Elle a peut-être été déplacée dans la corbeille : restaurez-la depuis Réglages › Corbeille, ou retrouvez vos cours depuis l’accueil."
          >
            <Link to="/" className="btn btn-primary">
              Retour à l’accueil
            </Link>
            <Link to="/settings?tab=trash" className="btn">
              Ouvrir la corbeille
            </Link>
          </EmptyState>
        </PageContainer>
      );
    }
    return (
      <PageContainer variant="pushed" innerClassName="max-w-3xl">
        <PushedBar fallback="/" title="Ressource" />
        {error?.code === 'NETWORK_ERROR' ? (
          <ConnectionErrorState message={error.message} onRetry={() => setReloadTick((tick) => tick + 1)} />
        ) : (
          <ErrorState
            title="Ressource indisponible"
            message={error?.message}
            onRetry={() => setReloadTick((tick) => tick + 1)}
          />
        )}
      </PageContainer>
    );
  }

  if (!resource) {
    return (
      <PageContainer variant="pushed" innerClassName="max-w-3xl">
        <PushedBar fallback="/" title="Ressource" />
        <LoadingState label="Chargement de la ressource…" />
      </PageContainer>
    );
  }

  const formatPending = resource.formatStatus === 'pending';
  const formatProgress =
    Number.isFinite(resource.formatProgress) && resource.formatProgress > 0 && resource.formatProgress <= 100
      ? Math.round(resource.formatProgress)
      : 0;
  const formatError =
    resource.formatStatus === 'error'
      ? resource.formatError || 'La mise en forme IA a échoué.'
      : null;
  const fileName = resource.originalFilename || '';
  const isPdf = resource.mimeType === 'application/pdf' || /\.pdf$/i.test(fileName);
  const isImage = /^image\//i.test(resource.mimeType || '') || /\.(png|jpe?g|webp)$/i.test(fileName);
  const hasFile = Boolean(resource.fileUrl);
  const imageSource = hasFile && isImage;
  const transcriptionPending = resource.transcriptionStatus === 'pending';
  const transcriptionError =
    resource.transcriptionStatus === 'error'
      ? resource.transcriptionError || 'La transcription IA a échoué.'
      : null;
  const showSource = effectiveMode !== 'rendered';
  const isSplit = effectiveMode === 'split';

  // Navigation précédent / suivant dans le chapitre.
  const chapterResources = context?.chapter?.resources ?? [];
  const resourceIndex = chapterResources.findIndex((item) => item.id === resourceId);
  const previousResource = resourceIndex > 0 ? chapterResources[resourceIndex - 1] : null;
  const nextResource =
    resourceIndex >= 0 && resourceIndex < chapterResources.length - 1
      ? chapterResources[resourceIndex + 1]
      : null;

  const viewOptions = [
    { value: 'rendered', label: 'Cours', icon: Eye },
    { value: 'source', label: 'Source', icon: Code2 },
    ...(isDesktop ? [{ value: 'split', label: 'Côte à côte', icon: Columns2 }] : []),
  ];
  const readingWidthClass = reading.width === 'wide' ? 'max-w-[68rem]' : 'max-w-[46rem]';

  const handleCopy = async () => {
    if (!hasContent) return;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Presse-papiers indisponible dans ce navigateur.');
      }
      await navigator.clipboard.writeText(content);
      setCopied(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1800);
      toast.success(
        hasFormatted ? 'Markdown mis en forme copié' : isImage ? 'Texte transcrit copié' : 'Source copiée',
        hasFormatted
          ? 'Le Markdown produit par l’IA a été copié dans le presse-papiers.'
          : isImage
            ? 'Le texte transcrit a été copié dans le presse-papiers.'
            : 'Le Markdown brut a été copié dans le presse-papiers.',
      );
    } catch (error) {
      const name = error?.name;
      let message = 'Autorisez l’accès au presse-papiers puis réessayez.';
      if (name === 'NotAllowedError' || /not focused|denied|permission/i.test(error?.message || '')) {
        message = 'Le navigateur a refusé l’accès au presse-papiers (fenêtre non active ou permission refusée). Cliquez dans la page puis réessayez.';
      } else if (!navigator.clipboard?.writeText) {
        message = 'Presse-papiers indisponible dans ce navigateur. Sélectionnez le texte source et copiez-le manuellement.';
      }
      toast.error('Copie impossible', message);
    }
  };

  const handleFormat = async () => {
    if (formatBusy || formatPending || !rawHasContent) return;
    setFormatBusy(true);
    try {
      const updated = await api.formatResource(resource.id);
      setData({ id: resourceId, resource: updated, status: 'ready', error: null });
      toast.info(
        'Mise en forme IA lancée',
        'Le rendu se mettra à jour automatiquement dès que la mise en forme sera terminée.',
      );
    } catch (error) {
      toast.error('Mise en forme impossible', error?.message || 'Réessayez dans un instant.');
    } finally {
      setFormatBusy(false);
    }
  };

  const runTranscription = async () => {
    setTranscribeBusy(true);
    try {
      const updated = await api.transcribeResource(resource.id);
      setData({ id: resourceId, resource: updated, status: 'ready', error: null });
      toast.info(
        rawHasContent ? 'Nouvelle transcription IA lancée' : 'Transcription IA lancée',
        rawHasContent
          ? 'La transcription actuelle reste affichée jusqu’à la fin de la nouvelle transcription.'
          : 'Le texte transcrit s’affichera automatiquement dès que l’IA aura terminé.',
      );
    } finally {
      setTranscribeBusy(false);
    }
  };

  const handleTranscribe = async () => {
    if (transcribeBusy || transcriptionPending) return;
    if (rawHasContent) {
      ui.openConfirm({
        title: 'Relancer la transcription',
        message: 'Remplacer le texte actuel par une nouvelle transcription de la photo ?',
        details:
          'Le contenu actuel et sa mise en forme IA éventuelle seront remplacés dès que la nouvelle transcription sera prête. L’image d’origine n’est pas modifiée.',
        confirmLabel: 'Relancer la transcription',
        danger: false,
        onConfirm: runTranscription,
      });
      return;
    }
    try {
      await runTranscription();
    } catch (error) {
      toast.error('Transcription impossible', error?.message || 'Réessayez dans un instant.');
    }
  };

  const transcriptionIcon = transcribeBusy ? (
    <Loader2 size={16} className="animate-spin" aria-hidden="true" />
  ) : rawHasContent ? (
    <RefreshCw size={16} aria-hidden="true" />
  ) : (
    <ScanText size={16} aria-hidden="true" />
  );

  const transcriptionAction = visionReady ? (
    <button
      type="button"
      className="btn btn-sm shrink-0"
      onClick={handleTranscribe}
      disabled={transcribeBusy || transcriptionPending}
    >
      {transcriptionIcon}
      {rawHasContent ? 'Relancer la transcription' : 'Transcrire la photo avec l’IA'}
    </button>
  ) : (
    <Link to="/settings" className="btn btn-sm shrink-0">
      <Sparkles size={16} aria-hidden="true" />
      Configurer un modèle vision
    </Link>
  );

  const transcriptionPendingBanner = transcriptionPending ? (
    <div
      role="status"
      aria-live="polite"
      className="mb-5 flex items-start gap-3 rounded-lg border border-accent/25 bg-accent/[0.05] px-3.5 py-3"
    >
      <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-accent" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-fg">
          {rawHasContent ? 'Nouvelle transcription IA en cours…' : 'Transcription IA de la photo en cours…'}
        </p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">
          {rawHasContent
            ? 'La transcription actuelle reste affichée jusqu’à la fin de la nouvelle transcription.'
            : 'Le texte transcrit s’affichera ici automatiquement dès que l’IA aura terminé. La photo reste consultable en attendant.'}
        </p>
      </div>
    </div>
  ) : null;

  const transcriptionErrorBanner =
    !transcriptionPending && transcriptionError ? (
      <div
        role="alert"
        className="mb-5 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-warn/50 bg-warn/[0.07] px-3.5 py-3"
      >
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">
          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-medium text-fg">
              {rawHasContent ? 'La nouvelle transcription IA a échoué' : 'La transcription IA n’a pas abouti'}
            </p>
            <p className="mt-1 text-xs leading-relaxed break-words text-muted">{transcriptionError}</p>
            <p className="mt-1 text-xs leading-relaxed text-dim">
              {rawHasContent
                ? 'La transcription précédente reste affichée. Vous pouvez relancer la transcription ou corriger le texte via « Modifier ».'
                : visionReady
                  ? 'La photo d’origine reste conservée : vous pouvez réessayer la transcription.'
                  : 'La photo d’origine reste conservée. Ajoutez un modèle vision dans Réglages › IA pour transcrire cette photo.'}
            </p>
          </div>
        </div>
        {transcriptionAction}
      </div>
    ) : null;

  const transcriptionCta =
    imageSource && !rawHasContent && !transcriptionPending && !transcriptionError ? (
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-line bg-surface/60 px-3.5 py-3">
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-canvas text-accent">
            <ScanText size={16} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-fg">Transcripteur IA de photos</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              {visionReady
                ? 'L’IA vision lit la photo et rédige le cours en Markdown (titres, listes, formules LaTeX, tableaux). La photo d’origine est conservée.'
                : 'Aucun modèle vision n’est configuré : ajoutez-en un dans Réglages › IA pour transcrire cette photo. La photo d’origine est conservée.'}
            </p>
          </div>
        </div>
        {transcriptionAction}
      </div>
    ) : null;

  // ── Contenu rendu ────────────────────────────────────────────────
  let renderedBody;
  if (hasContent) {
    renderedBody = (
      <>
        {imageSource ? transcriptionPendingBanner : null}
        {imageSource ? transcriptionErrorBanner : null}
        {!imageSource && formatPending ? (
          <div
            role="status"
            aria-live="polite"
            className="mb-5 flex items-start gap-3 rounded-lg border border-accent/25 bg-accent/[0.05] px-3.5 py-3"
          >
            <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-accent" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-fg">
                Mise en forme par l’IA en cours{formatProgress > 0 ? ` (${formatProgress} %)` : '…'}
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                {hasFormatted
                  ? 'La version actuelle reste affichée jusqu’à la fin de la nouvelle mise en forme.'
                  : 'Le texte brut est affiché en attendant ; le rendu se mettra à jour tout seul.'}
              </p>
              {formatProgress > 0 ? (
                <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-line" aria-hidden="true">
                  <div
                    className="h-full origin-left rounded-full bg-accent transition-transform duration-500 ease-paper"
                    style={{ transform: `scaleX(${formatProgress / 100})` }}
                  />
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
        {!imageSource && !formatPending && formatError ? (
          <div
            role="alert"
            className="mb-5 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-warn/50 bg-warn/[0.07] px-3.5 py-3"
          >
            <div className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-xs font-medium text-fg">
                  {hasFormatted
                    ? 'La nouvelle mise en forme IA a échoué'
                    : 'La mise en forme IA n’a pas abouti'}
                </p>
                <p className="mt-1 text-xs leading-relaxed break-words text-muted">{formatError}</p>
                <p className="mt-1 text-xs leading-relaxed text-dim">
                  {hasFormatted
                    ? 'La version précédemment mise en forme reste affichée.'
                    : 'Le texte brut reste disponible et lisible via le bouton « Source ».'}
                </p>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm shrink-0"
              onClick={handleFormat}
              disabled={formatBusy}
            >
              {formatBusy ? (
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              ) : (
                <Pilcrow size={16} aria-hidden="true" />
              )}
              {hasFormatted ? 'Réessayer' : 'Mettre en forme avec l’IA'}
            </button>
          </div>
        ) : null}
        <MarkdownView
          content={content}
          className="margin-rule"
          searchQuery={highlightQuery}
          onMatchCount={handleMatchCount}
        />
      </>
    );
  } else if (imageSource) {
    renderedBody = (
      <>
        {transcriptionPendingBanner}
        {transcriptionErrorBanner}
        {transcriptionCta}
        <figure className="flex min-h-[50vh] flex-col items-center justify-center gap-3">
          <img
            src={resource.fileUrl}
            alt={resource.title}
            className="max-h-[68vh] w-auto max-w-full rounded-lg border border-line bg-canvas object-contain"
          />
          <figcaption className="text-xs text-dim">
            {fileName || 'Image importée'} · {formatBytes(resource.fileSize)}
          </figcaption>
        </figure>
      </>
    );
  } else if (resource.extractionStatus === 'error') {
    renderedBody = (
      <div className="max-w-lg rounded-lg border border-warn/40 bg-warn/[0.06] p-4">
        <div className="flex items-start gap-2.5">
          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-fg">Aucun texte n’a pu être extrait</p>
            <p className="mt-1 text-dense leading-relaxed text-muted">
              {resource.extractionError ||
                'Le document est probablement scanné, protégé ou composé uniquement d’images.'}
            </p>
            <p className="mt-2 text-xs leading-relaxed text-dim">
              Le fichier d’origine est conservé : ouvrez-le via le bouton « Source ». Vous pourrez aussi
              ajouter un texte collé ou corriger le contenu via « Modifier ».
            </p>
          </div>
        </div>
      </div>
    );
  } else if (hasFile && isPdf) {
    renderedBody = (
      <div className="max-w-lg rounded-lg border border-line bg-surface/60 p-4">
        <div className="flex items-start gap-2.5">
          <FileText size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-fg">PDF sans texte extrait</p>
            <p className="mt-1 text-dense leading-relaxed text-muted">
              Aucun texte exploitable n’a été trouvé dans ce document. Ouvrez-le via le bouton « Source » pour
              le consulter.
            </p>
          </div>
        </div>
      </div>
    );
  } else {
    renderedBody = (
      <div className="max-w-lg rounded-lg border border-line bg-surface/60 p-4">
        <p className="text-sm font-medium text-fg">Aucun contenu texte</p>
        <p className="mt-1 text-dense leading-relaxed text-muted">
          Cette ressource ne contient pas de texte à afficher.
        </p>
      </div>
    );
  }

  // ── Panneau Source ───────────────────────────────────────────────
  let sourceSubtitle = hasFormatted ? 'Markdown mis en forme par IA' : 'Texte brut (non mis en forme)';
  if (hasFile && isPdf) sourceSubtitle = fileName || 'Document PDF';
  else if (imageSource) {
    sourceSubtitle = fileName
      ? `${fileName} · photo${hasContent ? ' et transcription' : ''}`
      : `Photo${hasContent ? ' et transcription' : ''}`;
  } else if (hasFile && fileName) {
    sourceSubtitle = `${fileName} · ${hasFormatted ? 'Markdown mis en forme par IA' : 'texte extrait brut'}`;
  }

  let sourceBody;
  if (hasFile && isPdf) {
    sourceBody = (
      <iframe
        src={resource.fileUrl}
        title={`Document PDF — ${resource.title}`}
        className="h-full min-h-[60vh] w-full border-0 bg-white"
      />
    );
  } else if (imageSource) {
    sourceBody = (
      <div className="px-4 py-5 sm:px-6">
        <figure className="flex flex-col items-center gap-2">
          <img
            src={resource.fileUrl}
            alt={resource.title}
            className="max-h-72 w-auto max-w-full rounded-lg border border-line bg-canvas object-contain"
          />
          <figcaption className="text-xs text-dim">Photo d’origine (conservée telle quelle)</figcaption>
        </figure>
        {hasContent ? (
          <>
            <p className="mt-5 mb-2 text-xs font-medium text-muted">
              {hasFormatted ? 'Markdown mis en forme par IA' : 'Texte transcrit (Markdown brut)'}
            </p>
            <pre
              tabIndex={0}
              className="rounded-lg border border-line bg-surface/40 p-4 font-mono text-dense leading-relaxed break-words whitespace-pre-wrap select-text"
            >
              {content}
            </pre>
          </>
        ) : null}
      </div>
    );
  } else if (hasContent) {
    sourceBody = (
      <pre
        tabIndex={0}
        className="min-h-full p-4 font-mono text-dense leading-relaxed break-words whitespace-pre-wrap select-text sm:p-5"
      >
        {content}
      </pre>
    );
  } else {
    sourceBody = (
      <p className="px-4 py-5 text-sm text-muted sm:px-6">Aucun texte source à afficher pour cette ressource.</p>
    );
  }

  const sourcePanel = (
    <section aria-label="Source du document" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-line bg-surface/60 px-3 py-1.5 sm:px-4">
        <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted">
          <Code2 size={16} className="text-dim" aria-hidden="true" />
          Source
        </span>
        <span className="hidden min-w-0 flex-1 truncate text-xs text-dim sm:inline" title={sourceSubtitle}>
          {sourceSubtitle}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {hasFile ? (
            <a
              href={resource.fileUrl}
              target="_blank"
              rel="noreferrer"
              className="btn btn-ghost btn-sm min-w-11"
              title="Ouvrir le fichier d’origine dans un nouvel onglet"
            >
              <ExternalLink size={16} aria-hidden="true" />
              <span className="hidden sm:inline">Ouvrir</span>
            </a>
          ) : null}
          {hasContent ? (
            <button
              type="button"
              onClick={handleCopy}
              className="btn btn-ghost btn-sm"
              title={
                hasFormatted
                  ? 'Copier le Markdown mis en forme'
                  : imageSource
                    ? 'Copier le texte transcrit'
                    : 'Copier le texte source'
              }
            >
              {copied ? (
                <Check size={16} className="text-ok" aria-hidden="true" />
              ) : (
                <Copy size={16} aria-hidden="true" />
              )}
              {copied ? 'Copié' : 'Copier'}
            </button>
          ) : null}
        </div>
      </div>
      <div className={`min-h-0 flex-1 ${hasFile && isPdf ? 'flex flex-col' : 'overflow-y-auto'}`}>{sourceBody}</div>
    </section>
  );

  const menuItems = [
    {
      id: 'edit',
      label: 'Modifier',
      icon: Pencil,
      onSelect: () => ui.openResourceEditModal(resource.id),
    },
    ...(!imageSource
      ? [
          {
            id: 'format',
            label: formatPending
              ? 'Mise en forme en cours…'
              : hasFormatted
                ? 'Reformater'
                : 'Mettre en forme avec l’IA',
            icon: Pilcrow,
            disabled: formatBusy || formatPending || !rawHasContent,
            onSelect: handleFormat,
          },
        ]
      : []),
    ...(imageSource
      ? [
          visionReady
            ? {
                id: 'transcribe',
                label: transcriptionPending
                  ? 'Transcription en cours…'
                  : rawHasContent
                    ? 'Relancer la transcription'
                    : 'Transcrire la photo',
                icon: ScanText,
                disabled: transcribeBusy || transcriptionPending,
                onSelect: handleTranscribe,
              }
            : {
                id: 'vision',
                label: 'Configurer un modèle vision',
                icon: Sparkles,
                onSelect: () => navigate('/settings'),
              },
        ]
      : []),
    {
      id: 'details',
      label: 'Détails de la ressource',
      icon: Info,
      onSelect: () => setDetailsOpen(true),
    },
    {
      id: 'delete',
      label: 'Supprimer',
      icon: Trash2,
      danger: true,
      onSelect: () => actions.confirmDeleteResource(resource),
    },
  ];

  const clearPassage = () => navigate(`/resources/${resourceId}`, { replace: true });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="relative z-20 shrink-0 border-b border-line bg-canvas/95 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex min-h-[3.25rem] w-full max-w-[90rem] items-center gap-1 px-2 sm:px-4">
          <BackButton
            fallback={`/chapters/${resource.chapterId}`}
            label="Retour au chapitre"
          />
          <h1
            className="min-w-0 flex-1 truncate px-1 font-display text-base leading-tight font-medium text-fg sm:text-lg"
            title={resource.title}
          >
            {resource.title}
          </h1>
          <button
            type="button"
            className="btn btn-primary btn-sm shrink-0"
            onClick={() =>
              ui.openPractice({ chapterId: resource.chapterId, resourceId: resource.id })
            }
            title="S’entraîner sur cette ressource"
          >
            <Zap size={16} aria-hidden="true" />
            S’entraîner
          </button>
          <ActionMenu label={`Actions pour ${resource.title}`} items={menuItems} />
        </div>
      </header>

      <div className="flex shrink-0 items-center gap-2 border-b border-line bg-canvas/95 px-2 py-1.5 sm:px-4">
        <div
          role="group"
          aria-label="Affichage du cours"
          className="segmented min-w-0 flex-1 sm:max-w-md"
        >
          {viewOptions.map((option) => {
            const Icon = option.icon;
            const active = effectiveMode === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => setMode(option.value)}
                className={`segmented-item ${active ? 'is-active' : ''}`}
              >
                <Icon size={16} className="mr-1.5 hidden sm:block" aria-hidden="true" />
                {option.label}
              </button>
            );
          })}
        </div>

        {resourceIndex >= 0 ? (
          <div className="ml-auto flex shrink-0 items-center gap-0.5">
            <span className="hidden px-1 text-xs text-dim tabular-nums md:inline">
              {resourceIndex + 1}/{chapterResources.length}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              onClick={() => previousResource && navigate(`/resources/${previousResource.id}`, { replace: true })}
              disabled={!previousResource}
              aria-label={
                previousResource ? `Cours précédent : ${previousResource.title}` : 'Aucun cours précédent'
              }
              title={previousResource ? `Précédent : ${previousResource.title}` : 'Aucun cours précédent'}
            >
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              onClick={() => nextResource && navigate(`/resources/${nextResource.id}`, { replace: true })}
              disabled={!nextResource}
              aria-label={nextResource ? `Cours suivant : ${nextResource.title}` : 'Aucun cours suivant'}
              title={nextResource ? `Suivant : ${nextResource.title}` : 'Aucun cours suivant'}
            >
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>

      {hasContent ? (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-line bg-canvas/95 px-2 py-1 sm:px-4">
          <button
            type="button"
            className={`btn btn-ghost btn-sm ${panel === 'toc' ? 'text-accent' : ''}`}
            aria-expanded={panel === 'toc'}
            aria-controls="reader-panel-toc"
            onClick={() => setPanel((current) => (current === 'toc' ? null : 'toc'))}
            disabled={!showRendered}
            title={
              showRendered
                ? 'Afficher le sommaire du cours'
                : 'Le sommaire est disponible dans la vue Cours'
            }
          >
            <List size={16} aria-hidden="true" />
            Sommaire
            {toc.length > 0 ? <span className="text-dim tabular-nums">· {toc.length}</span> : null}
          </button>
          <button
            type="button"
            className={`btn btn-ghost btn-sm ${panel === 'search' ? 'text-accent' : ''}`}
            aria-expanded={panel === 'search'}
            aria-controls="reader-panel-search"
            onClick={() => setPanel((current) => (current === 'search' ? null : 'search'))}
            disabled={!showRendered}
            title={
              showRendered
                ? 'Rechercher un mot dans ce cours'
                : 'La recherche est disponible dans la vue Cours'
            }
          >
            <Search size={16} aria-hidden="true" />
            Rechercher
          </button>
        </div>
      ) : null}

      {panel === 'toc' ? (
        <div
          id="reader-panel-toc"
          role="region"
          aria-label="Sommaire du cours"
          className="shrink-0 border-b border-line bg-panel/95 px-3 py-1.5 sm:px-4"
        >
          {toc.length === 0 ? (
            <p className="py-2 text-sm text-muted">Ce cours ne contient aucun titre de section.</p>
          ) : (
            <nav aria-label="Sommaire du cours" className="max-h-64 overflow-y-auto overscroll-contain">
              <ol className="py-1">
                {toc.map((entry) => {
                  const active = activeHeadingId === entry.id;
                  return (
                    <li key={entry.id} className={entry.level === 3 ? 'pl-5' : ''}>
                      <button
                        type="button"
                        onClick={() => jumpToHeading(entry.id)}
                        aria-current={active ? 'location' : undefined}
                        className={`flex min-h-11 w-full items-center rounded-lg px-2.5 py-2 text-left text-sm leading-snug transition-colors ${
                          active
                            ? 'bg-accent-soft font-medium text-accent-strong'
                            : 'text-fg hover:bg-surface'
                        }`}
                      >
                        {entry.text}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </nav>
          )}
        </div>
      ) : null}

      {panel === 'search' ? (
        <div
          id="reader-panel-search"
          role="region"
          aria-label="Recherche dans le cours"
          className="shrink-0 border-b border-line bg-panel/95 px-3 py-2.5 sm:px-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1 basis-48">
              <Search
                size={16}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-dim"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="text"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                autoCorrect="off"
                spellCheck="false"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    if (event.shiftKey) goPrevMatch();
                    else goNextMatch();
                  }
                }}
                placeholder="Rechercher dans ce cours…"
                aria-label="Rechercher dans ce cours"
                className="field h-11 w-full pr-3 pl-9 text-sm"
              />
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <span
                role="status"
                aria-live="polite"
                className="min-w-14 px-1 text-right text-xs text-muted tabular-nums"
              >
                {searchQuery
                  ? matchCount > 0
                    ? `${currentMatch} / ${matchCount}`
                    : 'Aucun résultat'
                  : ''}
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                onClick={goPrevMatch}
                disabled={matchCount === 0}
                aria-label="Occurrence précédente"
                title="Occurrence précédente (Maj+Entrée)"
              >
                <ChevronUp size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                onClick={goNextMatch}
                disabled={matchCount === 0}
                aria-label="Occurrence suivante"
                title="Occurrence suivante (Entrée)"
              >
                <ChevronDown size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                onClick={() => setPanel(null)}
                aria-label="Fermer la recherche"
                title="Fermer (Échap)"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {trackProgress && progressState.ready ? (
        <div
          role="progressbar"
          aria-label="Progression de lecture"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progressState.progress * 100)}
          aria-valuetext={
            progressState.completed
              ? `Terminé — ${Math.round(progressState.progress * 100)} % lu`
              : `${Math.round(progressState.progress * 100)} % lu`
          }
          title={
            progressState.completed
              ? 'Lecture terminée'
              : `Progression de lecture : ${Math.round(progressState.progress * 100)} %`
          }
          className="h-0.5 w-full shrink-0 overflow-hidden bg-transparent"
        >
          <div
            className="h-full bg-accent"
            style={{ width: `${Math.round(progressState.progress * 100)}%` }}
          />
        </div>
      ) : null}

      {showRendered && hasContent && passage ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-line bg-accent/[0.04] px-3 sm:px-4">
          <BookOpen size={16} className="shrink-0 text-accent" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-xs text-muted">
            Passage ciblé depuis une erreur
          </span>
          <button type="button" className="btn btn-ghost btn-sm shrink-0" onClick={clearPassage}>
            Tout le cours
          </button>
        </div>
      ) : null}

      {isSplit ? (
        <div className="grid min-h-0 flex-1 lg:grid-cols-2">
          <div
            ref={scrollRef}
            onScroll={handleReaderScroll}
            className="min-w-0 overflow-y-auto border-r border-line"
          >
            <div
              ref={contentRef}
              className={`reading-surface reading-size-${reading.size} mx-auto w-full ${readingWidthClass} px-5 py-6 sm:px-8 sm:py-10`}
            >
              {renderedBody}
            </div>
          </div>
          {sourcePanel}
        </div>
      ) : showRendered ? (
        <div
          ref={scrollRef}
          onScroll={handleReaderScroll}
          className="min-h-0 flex-1 overflow-y-auto"
        >
          <div
            ref={contentRef}
            className={`reading-surface reading-size-${reading.size} mx-auto w-full ${readingWidthClass} px-5 py-6 sm:px-8 sm:py-10`}
          >
            {renderedBody}
          </div>
        </div>
      ) : showSource ? (
        <div className="flex min-h-0 flex-1 flex-col">{sourcePanel}</div>
      ) : null}

      {detailsOpen ? (
        <Modal title="Détails de la ressource" onClose={() => setDetailsOpen(false)} size="md">
          <ResourceDetailsContent resource={resource} isImage={isImage} />
        </Modal>
      ) : null}
    </div>
  );
}

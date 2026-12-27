import { useEffect, useMemo, useState } from 'react';
import { Search, SearchX, X } from 'lucide-react';
import { Link, useRouter } from '../lib/router.jsx';
import { api } from '../lib/api.js';
import { useLibrary } from '../context/LibraryContext.jsx';
import { PageContainer } from '../components/Page.jsx';
import { RootHeader } from '../components/PageHeader.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/States.jsx';
import { HighlightedText } from '../components/HighlightedText.jsx';
import { resourceTypeIcon } from '../components/ResourceTypeBadge.jsx';
import { resourceTypeMeta } from '../lib/constants.js';
import { pluralize } from '../lib/format.js';

const MIN_QUERY_LENGTH = 2;
const RESULT_LIMIT = 30;

const TITLE_STOP_WORDS = new Set([
  'cours',
  'lecon',
  'leçon',
  'fiche',
  'fiches',
  'exercice',
  'exercices',
  'chapitre',
  'chapitres',
  'partie',
  'sujet',
  'document',
  'texte',
  'page',
  'avec',
  'pour',
  'dans',
  'les',
  'des',
  'une',
  'sur',
]);

/** Mots-clés tirés des titres de la bibliothèque, pour proposer des recherches utiles. */
function buildSuggestions(subjects) {
  const words = [];
  const seen = new Set();
  for (const subject of subjects ?? []) {
    for (const chapter of subject.chapters ?? []) {
      for (const resource of chapter.resources ?? []) {
        const cleaned = String(resource.title ?? '')
          .replace(/\.(pdf|md|markdown|txt|docx?|png|jpe?g|webp)$/i, '')
          .replace(/^\s*(?:ch(?:apitre)?\.?\s*\d+|\d+)/i, ' ');
        for (const raw of cleaned.split(/[^A-Za-zÀ-ÿ0-9]+/)) {
          const word = raw.trim();
          const key = word.toLowerCase();
          if (word.length < 4 || TITLE_STOP_WORDS.has(key) || seen.has(key)) continue;
          // Ignore les mots collés type « InequationsM » pour ne proposer que des mots nets.
          if (/[a-zà-ÿ][A-ZÀ-Þ]/.test(word)) continue;
          seen.add(key);
          words.push(word);
          if (words.length >= 4) return words;
        }
      }
    }
  }
  return words;
}

function searchPath(query) {
  const trimmed = String(query ?? '').trim();
  return trimmed ? `/search?q=${encodeURIComponent(trimmed)}` : '/search';
}

function SearchResultItem({ item }) {
  const Icon = resourceTypeIcon(item.type);
  return (
    <li>
      <Link
        to={`/resources/${item.resourceId}`}
        className="group flex items-start gap-3 px-1 py-3 transition-colors hover:bg-surface/50"
      >
        <Icon size={18} className="mt-0.5 shrink-0 text-dim transition-colors group-hover:text-accent" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.95rem] font-medium text-fg transition-colors group-hover:text-accent">
            {item.title}
          </span>
          <span className="mt-0.5 block truncate text-xs text-dim">
            {resourceTypeMeta(item.type).label} · {item.subject.name} · {item.chapter.title}
          </span>
          {item.snippet ? (
            <span className="mt-1.5 line-clamp-2 block text-sm leading-relaxed break-words text-muted">
              <HighlightedText text={item.snippet} highlights={item.highlights} />
            </span>
          ) : null}
        </span>
      </Link>
    </li>
  );
}

export function SearchPage() {
  const { search, navigate } = useRouter();
  const { subjects } = useLibrary();
  const suggestions = useMemo(() => buildSuggestions(subjects), [subjects]);
  const urlQuery = useMemo(() => new URLSearchParams(search).get('q') ?? '', [search]);
  const [input, setInput] = useState(urlQuery);
  const [state, setState] = useState({ status: 'idle', query: '', data: null, error: null });
  const [reloadTick, setReloadTick] = useState(0);

  // Le champ suit l'URL (retour navigateur, lien externe) sans écraser une saisie en cours.
  useEffect(() => {
    setInput((current) => (current.trim() === urlQuery.trim() ? current : urlQuery));
  }, [urlQuery]);

  // La saisie est reportée dans l'URL après une courte pause, sans empiler l'historique.
  useEffect(() => {
    const trimmed = input.trim();
    if (trimmed === urlQuery.trim()) return undefined;
    const timer = setTimeout(() => {
      navigate(searchPath(trimmed), { replace: true });
    }, 220);
    return () => clearTimeout(timer);
  }, [input, urlQuery, navigate]);

  useEffect(() => {
    const trimmed = urlQuery.trim();
    if (trimmed.length < MIN_QUERY_LENGTH) {
      setState({ status: 'idle', query: trimmed, data: null, error: null });
      return undefined;
    }
    const controller = new AbortController();
    setState((previous) => ({
      status: 'loading',
      query: trimmed,
      data: previous.query === trimmed ? previous.data : null,
      error: null,
    }));
    api
      .search(trimmed, { limit: RESULT_LIMIT, signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setState({ status: 'ready', query: trimmed, data, error: null });
      })
      .catch((error) => {
        if (error?.name === 'AbortError' || controller.signal.aborted) return;
        setState({ status: 'error', query: trimmed, data: null, error });
      });
    return () => controller.abort();
  }, [urlQuery, reloadTick]);

  const trimmedUrlQuery = urlQuery.trim();
  const tooShort = trimmedUrlQuery.length > 0 && trimmedUrlQuery.length < MIN_QUERY_LENGTH;

  const submit = (event) => {
    event.preventDefault();
    const trimmed = input.trim();
    if (trimmed !== urlQuery.trim()) navigate(searchPath(trimmed), { replace: true });
  };

  const clear = () => {
    setInput('');
    if (urlQuery.trim()) navigate('/search', { replace: true });
  };

  const pickSuggestion = (word) => {
    setInput(word);
    navigate(searchPath(word), { replace: true });
  };

  const results = state.data?.results ?? [];
  const showLoading = state.status === 'loading' && !state.data;

  return (
    <PageContainer innerClassName="max-w-3xl">
      <RootHeader title="Recherche" />

      <form role="search" onSubmit={submit}>
        <label htmlFor="search-page-input" className="sr-only">
          Rechercher dans les cours
        </label>
        <div className="relative">
          <Search
            size={16}
            className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-accent"
            aria-hidden="true"
          />
          <input
            id="search-page-input"
            type="search"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck="false"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && input) {
                event.preventDefault();
                clear();
              }
            }}
            placeholder="Un mot, un début de mot…"
            className="field h-12 pr-12 pl-10 text-base [&::-webkit-search-cancel-button]:hidden"
          />
          {input ? (
            <button
              type="button"
              onClick={clear}
              className="absolute top-1/2 right-1 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-dim transition-colors hover:bg-surface hover:text-fg"
              aria-label="Effacer la recherche"
              title="Effacer"
            >
              <X size={18} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </form>

      <div className="mt-5 sm:mt-6" aria-live="polite">
        {tooShort ? (
          <p className="text-sm text-muted">
            Saisissez au moins {MIN_QUERY_LENGTH} caractères pour lancer la recherche.
          </p>
        ) : null}

        {!trimmedUrlQuery && suggestions.length > 0 ? (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Suggestions de recherche">
            {suggestions.map((word) => (
              <button
                key={word}
                type="button"
                onClick={() => pickSuggestion(word)}
                className="inline-flex min-h-11 items-center rounded-full border border-line bg-canvas px-4 text-sm font-medium text-fg transition-colors hover:border-accent hover:text-accent active:scale-[0.98]"
              >
                {word}
              </button>
            ))}
          </div>
        ) : null}

        {showLoading ? <LoadingState compact label="Recherche en cours…" /> : null}

        {state.status === 'error' ? (
          <ErrorState
            title="Recherche impossible"
            message={state.error?.message || 'Le serveur n’a pas pu répondre.'}
            onRetry={() => setReloadTick((tick) => tick + 1)}
          />
        ) : null}

        {state.status === 'ready' && state.data ? (
          <>
            <p className="mb-2 text-xs text-muted">
              {pluralize(state.data.count, 'résultat')} pour «&nbsp;{trimmedUrlQuery}&nbsp;»
              {state.data.count >= RESULT_LIMIT ? ' (limite atteinte : affinez votre recherche)' : ''}
            </p>
            {results.length === 0 ? (
              <EmptyState
                icon={SearchX}
                title="Aucun résultat"
                description={`Aucune ressource ne correspond à « ${trimmedUrlQuery} ». Essayez un autre mot-clé.`}
              />
            ) : (
              <ol className="divide-y divide-line border-y border-line">
                {results.map((item) => (
                  <SearchResultItem key={item.resourceId} item={item} />
                ))}
              </ol>
            )}
          </>
        ) : null}
      </div>
    </PageContainer>
  );
}

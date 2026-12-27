import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Lightbulb, Search, SearchX, X } from 'lucide-react';
import { Link, useRouter } from '../lib/router.jsx';
import { api } from '../lib/api.js';
import { useLibrary } from '../context/LibraryContext.jsx';
import { PageContainer } from '../components/Page.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/States.jsx';
import { HighlightedText } from '../components/HighlightedText.jsx';
import { ResourceTypeBadge, resourceTypeIcon } from '../components/ResourceTypeBadge.jsx';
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
        className="panel group block p-4 transition-colors hover:border-line-strong hover:bg-surface/60"
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-accent">
            <Icon size={16} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
              <h2 className="min-w-0 font-display text-lg leading-snug font-medium text-fg transition-colors group-hover:text-accent">
                {item.title}
              </h2>
              <ResourceTypeBadge type={item.type} short />
            </div>
            <p className="mt-0.5 truncate text-xs text-dim">
              {item.subject.name} · {item.chapter.title}
            </p>
          </div>
          <ArrowRight
            size={16}
            className="mt-1.5 hidden shrink-0 text-dim transition-transform group-hover:translate-x-0.5 group-hover:text-accent sm:block"
            aria-hidden="true"
          />
        </div>
        {item.snippet ? (
          <p className="mt-3 text-sm leading-relaxed break-words text-muted">
            <HighlightedText text={item.snippet} highlights={item.highlights} />
          </p>
        ) : null}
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
    <PageContainer innerClassName="max-w-4xl">
      <header>
        <p className="kicker">
          <Search size={16} aria-hidden="true" />
          Recherche
        </p>
        <h1 className="mt-1 font-display text-2xl leading-tight font-medium text-fg sm:text-4xl">
          Rechercher dans les cours
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted">
          Un mot, un début de mot ou plusieurs mots : la recherche couvre vos cours et leurs fiches.
        </p>
      </header>

      <form role="search" onSubmit={submit} className="mt-4 sm:mt-6">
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
            autoFocus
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

        {!trimmedUrlQuery ? (
          <div className="panel px-4 py-5 sm:px-5 sm:py-6">
            <p className="text-sm leading-relaxed text-muted">
              Tapez un mot-clé pour explorer la bibliothèque. Les accents et majuscules sont ignorés, et « début de
              mot » suffit : par exemple « équa » trouve « équation ».
            </p>
            {suggestions.length > 0 ? (
              <div className="mt-4">
                <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
                  <Lightbulb size={16} className="text-accent" aria-hidden="true" />
                  Essayez une recherche
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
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
              </div>
            ) : null}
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
            <p className="mb-3 text-xs text-muted">
              {pluralize(state.data.count, 'résultat')} pour «&nbsp;{trimmedUrlQuery}&nbsp;»
              {state.data.count >= RESULT_LIMIT ? ' (limite atteinte : affinez votre recherche)' : ''}
            </p>
            {results.length === 0 ? (
              <EmptyState
                icon={SearchX}
                title="Aucun résultat"
                description={`Aucune ressource ne correspond à « ${trimmedUrlQuery} ». Vérifiez l’orthographe, essayez un mot plus court ou retirez un mot-clé.`}
              />
            ) : (
              <ol className="space-y-3">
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

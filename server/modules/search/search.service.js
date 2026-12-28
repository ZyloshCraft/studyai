import { HttpError } from '../../lib/http-error.js';

export const MAX_QUERY_CHARS = 300;
export const MAX_TOKENS = 12;
export const MAX_TOKEN_CHARS = 40;
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 50;

const SNIPPET_CHARS = 240;
const SNIPPET_BEFORE = 70;
const WORD_PATTERN = /[\p{L}\p{N}]+/gu;
const MARK_PATTERN = /\p{M}+/gu;

/** Normalise un texte pour la comparaison : minuscules, sans accent (é → e). */
export function foldText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(MARK_PATTERN, '')
    .toLowerCase();
}

/**
 * Découpe la requête en mots-clés normalisés (2 caractères minimum, 12 maximum).
 * Les caractères spéciaux FTS5 (`"`, `*`, `(`, `:`, `NEAR`, `AND`…) sont écartés :
 * seuls les lettres et les chiffres sont conservés, la requête ne peut pas être mal formée.
 */
export function extractQueryTokens(rawQuery) {
  const folded = foldText(rawQuery);
  const tokens = [];
  const seen = new Set();
  for (const match of folded.matchAll(WORD_PATTERN)) {
    const token = match[0].slice(0, MAX_TOKEN_CHARS);
    if (token.length < 2 || seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
    if (tokens.length >= MAX_TOKENS) break;
  }
  return tokens;
}

/** Normalise un texte en conservant, pour chaque caractère normalisé, sa position d'origine. */
function foldWithMap(text) {
  let folded = '';
  const starts = [];
  const ends = [];
  let offset = 0;
  for (const char of text) {
    const mapped = char.normalize('NFD').replace(MARK_PATTERN, '').toLowerCase();
    for (let index = 0; index < mapped.length; index += 1) {
      starts.push(offset);
      ends.push(offset + char.length);
    }
    folded += mapped;
    offset += char.length;
  }
  return { folded, starts, ends };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tokenMatcher(tokens) {
  // Les mots-clés les plus longs d'abord : « biodiversite » prime sur « bio ».
  const alternatives = [...tokens]
    .sort((left, right) => right.length - left.length)
    .map(escapeRegExp)
    .join('|');
  return new RegExp(`(?<![\\p{L}\\p{N}])(${alternatives})`, 'gu');
}

const WORD_CHAR_PATTERN = /[\p{L}\p{N}]/u;

/**
 * Plages [start, end) des mots-clés dans `text` (début de mot, insensible casse/accents).
 * Un mot-clé plus court que le mot trouvé (recherche par préfixe) surligne le mot entier.
 */
export function findTokenRanges(text, tokens) {
  if (typeof text !== 'string' || text.length === 0 || tokens.length === 0) return [];
  const { folded, starts, ends } = foldWithMap(text);
  const matcher = tokenMatcher(tokens);
  const ranges = [];
  let match;
  while ((match = matcher.exec(folded)) !== null) {
    if (match[0].length === 0) {
      matcher.lastIndex += 1;
      continue;
    }
    let foldedEnd = match.index + match[0].length;
    while (foldedEnd < folded.length && WORD_CHAR_PATTERN.test(folded[foldedEnd])) foldedEnd += 1;
    const start = starts[match.index];
    const end = ends[foldedEnd - 1];
    const previous = ranges[ranges.length - 1];
    if (previous && start <= previous.end) previous.end = Math.max(previous.end, end);
    else ranges.push({ start, end });
    matcher.lastIndex = Math.max(matcher.lastIndex, foldedEnd);
  }
  return ranges;
}

function collapseWhitespace(value) {
  return value.replace(/\s+/g, ' ');
}

/** Retire la syntaxe Markdown/HTML la plus courante pour un extrait lisible. */
function cleanDisplayText(raw) {
  return String(raw ?? '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/```[a-zA-Z0-9_+-]*/g, ' ')
    .replace(/<\/?[a-zA-Z][^>]*>/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!$])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Construit un extrait centré sur la première occurrence des mots-clés et calcule
 * les plages à surligner dans l'extrait final (mêmes indices que `snippet`).
 */
export function buildSnippet(source, tokens) {
  const text = typeof source === 'string' ? source : '';
  if (text.trim() === '') return { snippet: '', highlights: [] };

  const rawRanges = findTokenRanges(text, tokens);
  const firstStart = rawRanges.length > 0 ? rawRanges[0].start : null;

  let start = 0;
  if (firstStart !== null && firstStart > SNIPPET_BEFORE) {
    start = firstStart - SNIPPET_BEFORE;
    const whitespace = text.slice(start, firstStart).search(/\s/);
    if (whitespace !== -1) start += whitespace + 1;
  }

  const rawWindow = text.slice(start, start + SNIPPET_CHARS * 2);
  let cleaned = cleanDisplayText(rawWindow);
  if (cleaned === '') return { snippet: '', highlights: [] };

  let truncated = start + SNIPPET_CHARS * 2 < text.length;
  if (cleaned.length > SNIPPET_CHARS) {
    let cut = cleaned.lastIndexOf(' ', SNIPPET_CHARS);
    if (cut < SNIPPET_CHARS * 0.6) cut = SNIPPET_CHARS;
    cleaned = cleaned.slice(0, cut).trimEnd();
    truncated = true;
  }

  const prefix = start > 0 ? '… ' : '';
  const suffix = truncated ? ' …' : '';
  const highlights = findTokenRanges(cleaned, tokens);
  return {
    snippet: `${prefix}${cleaned}${suffix}`,
    highlights: highlights.map((range) => ({
      start: range.start + prefix.length,
      end: range.end + prefix.length,
    })),
  };
}

function pickSnippetSource(row, tokens) {
  const candidates = [row.formatted_content, row.content].filter(
    (value) => typeof value === 'string' && value.trim() !== '',
  );
  for (const candidate of candidates) {
    if (findTokenRanges(candidate, tokens).length > 0) return candidate;
  }
  return candidates[0] ?? '';
}

/** Valide le paramètre `q` (texte, longueur bornée) ; vide autorisé. */
export function parseSearchQuery(raw) {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') {
    throw HttpError.badRequest('Le paramètre « q » doit être un texte.');
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_QUERY_CHARS) {
    throw HttpError.badRequest(`La recherche ne doit pas dépasser ${MAX_QUERY_CHARS} caractères.`);
  }
  return trimmed;
}

/** Valide le paramètre `limit` (entier entre 1 et 50, 20 par défaut). */
export function parseSearchLimit(raw) {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_LIMIT;
  if (typeof raw !== 'string' || !/^\d{1,3}$/.test(raw.trim())) {
    throw HttpError.badRequest(`Le paramètre « limit » doit être un entier entre 1 et ${MAX_LIMIT}.`);
  }
  const value = Number(raw.trim());
  if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT) {
    throw HttpError.badRequest(`Le paramètre « limit » doit être un entier entre 1 et ${MAX_LIMIT}.`);
  }
  return value;
}

/**
 * Recherche plein texte dans les ressources (titre, texte brut, texte mis en forme).
 * Correspondance par mots entiers ou débuts de mots, insensible à la casse et aux accents,
 * tous les mots-clés devant être présents (ET logique).
 */
export function searchResources(db, { query, limit } = {}) {
  const cleanedQuery = parseSearchQuery(query);
  const maxResults = parseSearchLimit(limit);
  const tokens = extractQueryTokens(cleanedQuery);
  if (tokens.length === 0) {
    return { query: cleanedQuery, tokens: [], count: 0, results: [] };
  }

  const matchExpression = tokens.map((token) => `"${token}"*`).join(' AND ');
  const rows = db
    .prepare(
      `SELECT r.id AS id, r.title AS title, r.type AS type,
              r.content AS content, r.formatted_content AS formatted_content,
              c.id AS chapter_id, c.title AS chapter_title,
              s.id AS subject_id, s.name AS subject_name,
              bm25(resources_fts, 8.0, 2.0, 3.0) AS score
         FROM resources_fts
         JOIN resources r ON r.id = resources_fts.rowid
         JOIN chapters c ON c.id = r.chapter_id
         JOIN subjects s ON s.id = c.subject_id
        WHERE resources_fts MATCH ?
          AND r.deleted_at IS NULL AND c.deleted_at IS NULL AND s.deleted_at IS NULL
        ORDER BY score ASC, r.id ASC
        LIMIT ?`,
    )
    .all(matchExpression, maxResults);

  const results = rows.map((row) => {
    const { snippet, highlights } = buildSnippet(pickSnippetSource(row, tokens), tokens);
    return {
      resourceId: row.id,
      title: row.title,
      type: row.type,
      chapter: { id: row.chapter_id, title: row.chapter_title },
      subject: { id: row.subject_id, name: row.subject_name },
      snippet,
      highlights,
      score: Math.round(row.score * 1e6) / 1e6,
    };
  });

  return { query: cleanedQuery, tokens, count: results.length, results };
}

/** Vérifie que l'index FTS5 est cohérent avec la table `resources` (utilisé par db:verify). */
export function checkSearchIndexIntegrity(db) {
  db.exec("INSERT INTO resources_fts(resources_fts) VALUES('integrity-check');");
}
